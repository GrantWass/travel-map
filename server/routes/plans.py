from __future__ import annotations

from typing import Any
from urllib.parse import unquote

from flask import Blueprint, current_app, jsonify, request

from services.auth_service import get_authenticated_user, require_authenticated_user, to_nullable_string
from services.plan_itinerary_service import list_plan_itinerary, replace_plan_itinerary
from services.plan_journeys_service import JourneyNotFoundError, add_journey, delete_journey, update_journey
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


def _to_optional_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None




@plans_bp.route("/users/me/plans", methods=["GET"])
def get_plans():
    user = require_authenticated_user()

    plans = get_user_plans(user["user_id"])
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/activities/<int:activity_id>", methods=["POST"])
def toggle_activity(activity_id: int):
    user = require_authenticated_user()

    body = request.get_json(silent=True) or {}
    collection_name = body.get("collection_name") or None
    plans = toggle_saved_activity(user["user_id"], activity_id, collection_name)
    return jsonify(plans), 200


@plans_bp.route("/users/me/plans/lodgings/<int:lodge_id>", methods=["POST"])
def toggle_lodging(lodge_id: int):
    user = require_authenticated_user()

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
def set_collection_dates():
    user = require_authenticated_user()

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
def get_plan_itinerary(name: str):
    user = require_authenticated_user()
    collection_name = unquote(name)
    return jsonify(list_plan_itinerary(user["user_id"], collection_name)), 200


@plans_bp.route("/users/me/plans/collections/<path:name>/itinerary", methods=["PUT"])
def put_plan_itinerary(name: str):
    user = require_authenticated_user()
    collection_name = unquote(name)
    body = request.get_json(silent=True) or {}
    try:
        itinerary = replace_plan_itinerary(
            user["user_id"], collection_name, body.get("items"),
            body.get("start_date"), body.get("end_date"),
        )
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
def add_custom_plan_item():
    user = require_authenticated_user()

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
def update_custom_plan_item(custom_item_id: int):
    user = require_authenticated_user()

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
def delete_custom_plan_item(custom_item_id: int):
    user = require_authenticated_user()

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
def add_plan_journey():
    user = require_authenticated_user()
    body = request.get_json(silent=True) or {}
    try:
        journey_id = add_journey(user["user_id"], to_nullable_string(body.get("collection_name")) or None, body)
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    plans = get_user_plans(user["user_id"])
    plans["created_journey_id"] = journey_id
    return jsonify(plans), 201


@plans_bp.route("/users/me/plans/journeys/<int:journey_id>", methods=["PUT", "PATCH"])
def update_plan_journey(journey_id: int):
    """Edit a journey. Sending only collection_name moves it to another plan."""
    user = require_authenticated_user()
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
def delete_plan_journey(journey_id: int):
    user = require_authenticated_user()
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


# Public, unauthenticated read-only view of a shared plan.
@plans_bp.route("/plans/shared/<string:share_token>", methods=["GET"])
def get_plan_share(share_token: str):
    shared = get_shared_plan(share_token)
    if not shared:
        return jsonify({"error": "share link not found"}), 404
    return jsonify(shared), 200
