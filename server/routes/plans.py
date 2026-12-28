from __future__ import annotations

from functools import wraps
import re
from typing import Any
from urllib.parse import unquote

from flask import Blueprint, abort, current_app, g, jsonify, make_response, request

from db import get_cursor, use_transaction_cursor
from services.auth_service import require_authenticated_user, to_nullable_string
from services.plan_collaboration_service import (
    can_edit_item,
    leave_shared_collection,
    list_shared_collections,
    lock_shared_collection,
    manage_collaborators,
    scope_plans_response,
)
from services.plan_editor_invites_service import accept_editor_invite, manage_editor_invite
from services.plan_itinerary_service import ItineraryConflictError, list_plan_itinerary, replace_plan_itinerary
from services.plan_journeys_service import JourneyNotFoundError, add_journey, delete_journey, ensure_journeys_schema, update_journey
from services.plans_service import (
    PlanNotFoundError,
    add_custom_item,
    create_collection,
    create_plan_share,
    delete_collection,
    delete_custom_item,
    find_plan_share,
    get_shared_plan,
    get_user_plans,
    move_custom_item_to_collection,
    move_item_to_collection,
    revoke_plan_share,
    toggle_saved_activity,
    toggle_saved_lodging,
    update_custom_item,
    update_collection_dates,
)

plans_bp = Blueprint("plans", __name__)


class _RejectedPlanEdit(Exception):
    def __init__(self, response):
        self.response = response


def plan_editor(*, target="item"):
    """Use the real account for auth and the collection owner for scoped storage."""
    def decorate(handler):
        @wraps(handler)
        def edit(**args):
            scope = request.args.get("shared_collection")
            if scope is None:
                return handler(**args)

            user = require_authenticated_user()
            collection_id = request.args.get("shared_collection", type=int)
            if collection_id is None or not 0 < collection_id < 2**63:
                abort(404)

            ensure_journeys_schema()
            try:
                with get_cursor(commit=True) as cur, use_transaction_cursor(cur):
                    plan = lock_shared_collection(cur, collection_id, user["user_id"])
                    if not plan:
                        abort(404)
                    owner_id, name = plan["owner_user_id"], plan["name"]
                    body = request.get_json(silent=True)
                    if body is not None and not isinstance(body, dict):
                        abort(400)
                    if body and "collection_name" in body and body["collection_name"] != name:
                        abort(404)
                    if target == "item" and not can_edit_item(cur, handler.__name__, args, owner_id, name):
                        abort(404)
                    if target == "path" and unquote(args["name"]) != name:
                        abort(404)
                    if target == "body" and (body or {}).get("collection_name") != name:
                        abort(404)

                    g.shared_plan_owner = owner_id
                    response = make_response(handler(**args))
                    if response.status_code >= 400:
                        raise _RejectedPlanEdit(response)
                    if target == "path":
                        return response
                    return jsonify(scope_plans_response(cur, response.get_json(), name)), response.status_code
            except _RejectedPlanEdit as error:
                return error.response
        return edit
    return decorate


def _plan_actor():
    if "shared_plan_owner" in g:
        return {"user_id": g.shared_plan_owner}
    return require_authenticated_user()


def _to_optional_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None




@plans_bp.route("/users/me/plans", methods=["GET"])
@plan_editor(target="list")
def get_plans():
    user = _plan_actor()

    plans = get_user_plans(user["user_id"])
    if "shared_plan_owner" not in g:
        plans["shared_collections"] = list_shared_collections(user["user_id"])
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/activities/<int:activity_id>", methods=["POST"])
@plan_editor()
def toggle_activity(activity_id: int):
    user = _plan_actor()

    body = request.get_json(silent=True) or {}
    collection_name = body.get("collection_name") or None
    plans = toggle_saved_activity(user["user_id"], activity_id, collection_name)
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/lodgings/<int:lodge_id>", methods=["POST"])
@plan_editor()
def toggle_lodging(lodge_id: int):
    user = _plan_actor()

    body = request.get_json(silent=True) or {}
    collection_name = body.get("collection_name") or None
    plans = toggle_saved_lodging(user["user_id"], lodge_id, collection_name)
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/collections", methods=["POST"])
def add_collection():
    user = require_authenticated_user()

    body = request.get_json(silent=True) or {}
    name = (body.get("name") or "").strip()
    if not name:
        return jsonify({"error": "Collection name is required."}), 400

    plans = create_collection(user["user_id"], name)
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/collections/<string:name>", methods=["DELETE"])
def remove_collection(name: str):
    user = require_authenticated_user()

    plans = delete_collection(user["user_id"], name)
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/collection-dates", methods=["PATCH"])
@plan_editor(target="body")
def set_collection_dates():
    user = _plan_actor()

    body = request.get_json(silent=True) or {}
    name = to_nullable_string(body.get("collection_name"))
    if not name:
        return jsonify({"error": "Plan name is required."}), 400

    try:
        plans = update_collection_dates(
            user["user_id"], name, body.get("start_date"), body.get("end_date"),
        )
    except ValueError as error:
        return jsonify({"error": str(error)}), 400

    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/collections/<path:name>/itinerary", methods=["GET"])
@plan_editor(target="path")
def get_plan_itinerary(name: str):
    user = _plan_actor()
    collection_name = unquote(name)
    return jsonify(list_plan_itinerary(user["user_id"], collection_name)), 200


@plans_bp.route("/users/me/plans/collections/<path:name>/itinerary", methods=["PUT"])
@plan_editor(target="path")
def put_plan_itinerary(name: str):
    user = _plan_actor()
    collection_name = unquote(name)
    body = request.get_json(silent=True) or {}
    try:
        itinerary = replace_plan_itinerary(
            user["user_id"], collection_name, body.get("items"),
            body.get("start_date"), body.get("end_date"), body.get("revision"),
        )
    except ItineraryConflictError as error:
        return jsonify({"error": str(error)}), 409
    except LookupError as error:
        current_app.logger.warning(
            "plan itinerary save failed: user_id=%s collection=%r status=404 error=%s",
            user["user_id"], collection_name, error,
        )
        return jsonify({"error": str(error)}), 404
    except (TypeError, ValueError) as error:
        current_app.logger.warning(
            "plan itinerary save failed: user_id=%s collection=%r status=400 error=%s",
            user["user_id"], collection_name, error,
        )
        return jsonify({"error": str(error)}), 400
    return jsonify(itinerary), 200


@plans_bp.route("/users/me/plans/activities/<int:activity_id>/collection", methods=["PATCH"])
def move_activity_collection(activity_id: int):
    user = require_authenticated_user()

    body = request.get_json(silent=True) or {}
    collection_name = body.get("collection_name") or None
    plans = move_item_to_collection(user["user_id"], "activity", activity_id, collection_name)
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/lodgings/<int:lodge_id>/collection", methods=["PATCH"])
def move_lodging_collection(lodge_id: int):
    user = require_authenticated_user()

    body = request.get_json(silent=True) or {}
    collection_name = body.get("collection_name") or None
    plans = move_item_to_collection(user["user_id"], "lodging", lodge_id, collection_name)
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/custom-items", methods=["POST"])
@plan_editor(target="body")
def add_custom_plan_item():
    user = _plan_actor()

    body = request.get_json(silent=True) or {}
    title = to_nullable_string(body.get("title"))
    if not title:
        return jsonify({"error": "title is required"}), 400

    link_url = to_nullable_string(body.get("link_url"))
    if link_url and not link_url.lower().startswith(("http://", "https://")):
        return jsonify({"error": "link must start with http:// or https://"}), 400

    plans = add_custom_item(
        user["user_id"],
        title=title,
        notes=to_nullable_string(body.get("notes")),
        address=to_nullable_string(body.get("address")),
        cost=to_nullable_string(body.get("cost")),
        link_url=link_url,
        collection_name=to_nullable_string(body.get("collection_name")) or None,
        item_type=str(body.get("item_type") or "activity"),
        description=to_nullable_string(body.get("description")),
        latitude=_to_optional_float(body.get("latitude")),
        longitude=_to_optional_float(body.get("longitude")),
        thumbnail_url=to_nullable_string(body.get("thumbnail_url")),
    )
    return jsonify(plans), 201


@plans_bp.route("/users/me/plans/custom-items/<int:custom_item_id>", methods=["PUT"])
@plan_editor()
def update_custom_plan_item(custom_item_id: int):
    user = _plan_actor()

    body = request.get_json(silent=True) or {}
    if "link_url" in body:
        link_url = to_nullable_string(body.get("link_url"))
        if link_url and not link_url.lower().startswith(("http://", "https://")):
            return jsonify({"error": "link must start with http:// or https://"}), 400
    try:
        plans = update_custom_item(user["user_id"], custom_item_id, body)
    except PlanNotFoundError as error:
        return jsonify({"error": str(error)}), 404
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/custom-items/<int:custom_item_id>", methods=["DELETE"])
@plan_editor()
def delete_custom_plan_item(custom_item_id: int):
    user = _plan_actor()

    try:
        plans = delete_custom_item(user["user_id"], custom_item_id)
    except PlanNotFoundError as error:
        return jsonify({"error": str(error)}), 404
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/custom-items/<int:custom_item_id>/collection", methods=["PATCH"])
def move_custom_plan_item_collection(custom_item_id: int):
    user = require_authenticated_user()

    body = request.get_json(silent=True) or {}
    collection_name = to_nullable_string(body.get("collection_name")) or None
    try:
        plans = move_custom_item_to_collection(user["user_id"], custom_item_id, collection_name)
    except PlanNotFoundError as error:
        return jsonify({"error": str(error)}), 404
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/journeys", methods=["POST"])
@plan_editor(target="body")
def add_plan_journey():
    user = _plan_actor()
    body = request.get_json(silent=True) or {}
    try:
        journey_id = add_journey(user["user_id"], to_nullable_string(body.get("collection_name")) or None, body)
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    plans = get_user_plans(user["user_id"])
    plans["created_journey_id"] = journey_id
    return jsonify(plans), 201


@plans_bp.route("/users/me/plans/journeys/<int:journey_id>", methods=["PUT", "PATCH"])
@plan_editor()
def update_plan_journey(journey_id: int):
    """Edit a journey. Sending only collection_name moves it to another plan."""
    user = _plan_actor()
    body = request.get_json(silent=True) or {}
    if "collection_name" in body:
        body["collection_name"] = to_nullable_string(body.get("collection_name")) or None
    try:
        update_journey(user["user_id"], journey_id, body)
    except JourneyNotFoundError as error:
        return jsonify({"error": str(error)}), 404
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    return jsonify(get_user_plans(user["user_id"])), 200


@plans_bp.route("/users/me/plans/journeys/<int:journey_id>", methods=["DELETE"])
@plan_editor()
def delete_plan_journey(journey_id: int):
    user = _plan_actor()
    try:
        delete_journey(user["user_id"], journey_id)
    except JourneyNotFoundError as error:
        return jsonify({"error": str(error)}), 404
    return jsonify(get_user_plans(user["user_id"])), 200


@plans_bp.route("/users/me/plans/share", methods=["POST"])
def share_plans():
    user = require_authenticated_user()

    body = request.get_json(silent=True) or {}
    result = create_plan_share(
        user["user_id"],
        to_nullable_string(body.get("collection_name")) or None,
    )
    return jsonify(result), 201


@plans_bp.route("/users/me/plans/share", methods=["GET"])
def get_plan_share_status():
    user = require_authenticated_user()

    result = find_plan_share(
        user["user_id"],
        to_nullable_string(request.args.get("collection_name")) or None,
    )
    return jsonify(result), 200


@plans_bp.route("/users/me/plans/share", methods=["DELETE"])
def unshare_plans():
    user = require_authenticated_user()

    body = request.get_json(silent=True) or {}
    result = revoke_plan_share(
        user["user_id"],
        to_nullable_string(body.get("collection_name")) or None,
    )
    return jsonify(result), 200


@plans_bp.route("/users/me/plans/collaborators", methods=["GET", "POST", "DELETE"])
def plan_collaborators():
    user = require_authenticated_user()
    body = request.get_json(silent=True) if request.method != "GET" else request.args
    if not body or not hasattr(body, "get"):
        abort(400)
    name = to_nullable_string(body.get("collection_name"))
    if not name:
        abort(400)
    member_id = body.get("user_id")
    if request.method != "GET" and (type(member_id) is not int or not 0 < member_id < 2**31):
        abort(400)

    editors = manage_collaborators(user["user_id"], name, request.method, member_id)
    if editors is None:
        return jsonify({"error": "Plan not found."}), 404
    if request.method == "POST" and all(editor["user_id"] != member_id for editor in editors):
        return jsonify({"error": "Only accepted friends can be added as editors."}), 403
    return jsonify({"editors": editors}), 200


@plans_bp.route("/users/me/plans/shared/<int:collection_id>/membership", methods=["DELETE"])
def leave_shared_plan(collection_id: int):
    user = require_authenticated_user()
    if not 0 < collection_id < 2**63:
        abort(404)
    leave_shared_collection(user["user_id"], collection_id)
    plans = get_user_plans(user["user_id"])
    plans["shared_collections"] = list_shared_collections(user["user_id"])
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/editor-invite", methods=["GET", "POST", "DELETE"])
def plan_editor_invite():
    user = require_authenticated_user()
    body = request.args if request.method == "GET" else request.get_json(silent=True)
    name = to_nullable_string(body.get("collection_name")) if hasattr(body, "get") else None
    if not name:
        abort(400)
    token = body.get("token")
    if request.method == "POST" and not _valid_editor_invite_token(token):
        abort(400)
    previous_token = body.get("previous_token") if request.method == "POST" else None
    if previous_token is not None and not _valid_editor_invite_token(previous_token):
        abort(400)
    replace = request.method == "POST" and body.get("replace") is True
    invite = manage_editor_invite(user["user_id"], name, request.method, token, previous_token, replace)
    if invite is None:
        abort(404)
    response = jsonify(invite)
    response.headers["Cache-Control"] = "no-store"
    return response


def _valid_editor_invite_token(token: Any) -> bool:
    return isinstance(token, str) and re.fullmatch(r"[A-Za-z0-9_-]{43}", token) is not None


@plans_bp.route("/users/me/plans/editor-invite/accept", methods=["POST"])
def join_plan_from_invite():
    user = require_authenticated_user()
    body = request.get_json(silent=True)
    token = body.get("token") if isinstance(body, dict) else None
    if not _valid_editor_invite_token(token):
        abort(400)
    if not accept_editor_invite(token, user["user_id"]):
        return jsonify({"error": "This invite can’t be used. Ask the plan owner for a fresh link."}), 404
    return jsonify({"joined": True})


# Public, unauthenticated read-only view of a shared plan.
@plans_bp.route("/plans/shared/<string:share_token>", methods=["GET"])
def get_plan_share(share_token: str):
    shared = get_shared_plan(share_token)
    if not shared:
        return jsonify({"error": "share link not found"}), 404
    return jsonify(shared), 200
