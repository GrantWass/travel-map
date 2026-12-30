from __future__ import annotations

import hashlib
import secrets
from datetime import date
from typing import Any

from db import get_cursor
from services.plan_itinerary_service import load_itineraries
from services.plan_journeys_service import list_journeys
from services.saved_stops_service import load_saved_stops_by_id
from services.values import as_float


class PlanNotFoundError(LookupError):
    pass


def _parse_item_type(value: Any) -> str:
    item_type = str(value or "activity").strip().lower()
    if item_type not in ("activity", "lodging"):
        raise ValueError("item_type must be 'activity' or 'lodging'")
    return item_type


def _load_saved_items(cur, user_id: int) -> list[dict[str, Any]]:
    """Saved stops and plan anchors, newest first."""
    cur.execute(
        """
        SELECT item_type, item_id, collection_name
        FROM saved_plan_items
        WHERE user_id = %s
        ORDER BY saved_at DESC
        """,
        (user_id,),
    )
    return cur.fetchall()


def _load_custom_items(cur, user_id: int) -> list[dict[str, Any]]:
    cur.execute(
        """
        SELECT custom_item_id, title, notes, address, cost, collection_name, link_url,
               item_type, description, latitude, longitude, thumbnail_url
        FROM plan_custom_items
        WHERE owner_user_id = %s
        ORDER BY created_at DESC, custom_item_id DESC
        """,
        (user_id,),
    )
    return [dict(row) for row in cur.fetchall()]


def _build_plans_response(user_id: int) -> dict[str, Any]:
    with get_cursor() as cur:
        rows = _load_saved_items(cur, user_id)
        custom_items = _load_custom_items(cur, user_id)
        journeys = list_journeys(cur, user_id)
        collection_details = _collection_details(cur, user_id)

    real_rows = [r for r in rows if r["item_type"] != "collection_anchor"]
    anchor_rows = [r for r in rows if r["item_type"] == "collection_anchor"]

    saved_items = [
        {
            "item_type": row["item_type"],
            "item_id": row["item_id"],
            "collection_name": row["collection_name"],
        }
        for row in real_rows
    ]

    saved_activity_ids = [r["item_id"] for r in real_rows if r["item_type"] == "activity"]
    saved_lodging_ids = [r["item_id"] for r in real_rows if r["item_type"] == "lodging"]

    collection_names_from_items = {r["collection_name"] for r in real_rows if r["collection_name"]}
    collection_names_from_anchors = {r["collection_name"] for r in anchor_rows if r["collection_name"]}
    collection_names_from_custom = {r["collection_name"] for r in custom_items if r["collection_name"]}
    collection_names_from_journeys = {j["collection_name"] for j in journeys if j["collection_name"]}
    collections = sorted(
        collection_names_from_items
        | collection_names_from_anchors
        | collection_names_from_custom
        | collection_names_from_journeys
    )

    return {
        "saved_activity_ids": saved_activity_ids,
        "saved_lodging_ids": saved_lodging_ids,
        "saved_items": saved_items,
        "custom_items": custom_items,
        "journeys": journeys,
        "collections": collections,
        "collection_details": collection_details,
    }


def _collection_details(cur, user_id: int) -> list[dict[str, Any]]:
    """Plan rows with dates, for the plans that have one."""
    cur.execute(
        """
        SELECT name, start_date::text AS start_date, end_date::text AS end_date
        FROM plan_collections
        WHERE owner_user_id = %s
        ORDER BY name
        """,
        (user_id,),
    )
    return [
        {
            "name": row["name"],
            "start_date": row["start_date"],
            "end_date": row["end_date"],
        }
        for row in cur.fetchall()
    ]


def get_user_plans(user_id: int) -> dict[str, Any]:
    return _build_plans_response(user_id)


def toggle_saved_item(
    user_id: int, item_type: str, item_id: int, collection_name: str | None = None
) -> dict[str, Any]:
    with get_cursor(commit=True) as cur:
        cur.execute(
            "DELETE FROM saved_plan_items WHERE user_id = %s AND item_type = %s AND item_id = %s",
            (user_id, item_type, item_id),
        )
        if cur.rowcount == 0:
            cur.execute(
                """
                INSERT INTO saved_plan_items (user_id, item_type, item_id, collection_name)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (user_id, item_type, item_id)
                DO UPDATE SET collection_name = EXCLUDED.collection_name
                """,
                (user_id, item_type, item_id, collection_name),
            )

    return _build_plans_response(user_id)


def create_collection(user_id: int, name: str) -> dict[str, Any]:
    """
    Persist an empty collection via an anchor row so it survives having no items.
    Uses a synthetic item_type 'collection_anchor' with item_id=0.
    The UNIQUE constraint is (user_id, item_type, item_id) so each user can have
    one anchor per collection name (stored in collection_name on the anchor row,
    but we differentiate anchors from real items via item_type).
    We encode the collection name in collection_name and use a stable item_id
    derived from the name hash to satisfy the unique constraint.
    """
    name = name.strip()
    if not name:
        raise ValueError("Collection name cannot be empty.")

    # Use a stable item_id so we can ON CONFLICT safely.
    # hash() is consistent within a process but not across — use a deterministic hash.
    anchor_id = int(hashlib.md5(name.encode()).hexdigest(), 16) % (2**31)

    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO saved_plan_items (user_id, item_type, item_id, collection_name)
            VALUES (%s, 'collection_anchor', %s, %s)
            ON CONFLICT (user_id, item_type, item_id) DO NOTHING
            """,
            (user_id, anchor_id, name),
        )
        cur.execute(
            """
            INSERT INTO plan_collections (owner_user_id, name)
            VALUES (%s, %s)
            ON CONFLICT (owner_user_id, name) DO NOTHING
            """,
            (user_id, name),
        )

    return _build_plans_response(user_id)


def update_collection_dates(
    user_id: int, name: str, start_date: str | None, end_date: str | None
) -> dict[str, Any]:
    """Set (or clear) the travel window for one plan."""
    name = name.strip()
    if not name:
        raise ValueError("Plan name cannot be empty.")

    def parse_date(value: str | None, label: str) -> str | None:
        text = (value or "").strip()
        if not text:
            return None
        try:
            parsed = date.fromisoformat(text)
        except ValueError as error:
            raise ValueError(f"{label} must be a YYYY-MM-DD date") from error
        return parsed.isoformat()

    start = parse_date(start_date, "start_date")
    end = parse_date(end_date, "end_date")
    if start and end and end < start:
        raise ValueError("end_date cannot be before start_date")

    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO plan_collections (owner_user_id, name, start_date, end_date)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (owner_user_id, name)
            DO UPDATE SET start_date = EXCLUDED.start_date,
                          end_date = EXCLUDED.end_date,
                          updated_at = NOW()
            """,
            (user_id, name, start, end),
        )

    return _build_plans_response(user_id)


def delete_collection(user_id: int, name: str) -> dict[str, Any]:
    """Deletes a collection. Items become uncollected (collection_name = NULL)."""
    with get_cursor(commit=True) as cur:
        cur.execute(
            "DELETE FROM plan_collections WHERE owner_user_id = %s AND name = %s",
            (user_id, name),
        )
        cur.execute(
            """
            UPDATE saved_plan_items
            SET collection_name = NULL
            WHERE user_id = %s AND collection_name = %s AND item_type != 'collection_anchor'
            """,
            (user_id, name),
        )
        cur.execute(
            """
            DELETE FROM saved_plan_items
            WHERE user_id = %s AND item_type = 'collection_anchor' AND collection_name = %s
            """,
            (user_id, name),
        )
        cur.execute(
            """
            UPDATE plan_custom_items
            SET collection_name = NULL
            WHERE owner_user_id = %s AND collection_name = %s
            """,
            (user_id, name),
        )
        cur.execute(
            "UPDATE plan_journeys SET collection_name = NULL WHERE owner_user_id = %s AND collection_name = %s",
            (user_id, name),
        )
        cur.execute(
            "DELETE FROM plan_itinerary_items WHERE owner_user_id = %s AND collection_name = %s",
            (user_id, name),
        )
        cur.execute(
            "DELETE FROM plan_itinerary_settings WHERE owner_user_id = %s AND collection_name = %s",
            (user_id, name),
        )

    return _build_plans_response(user_id)


def move_item_to_collection(
    user_id: int, item_type: str, item_id: int, collection_name: str | None
) -> dict[str, Any]:
    """Assign a saved item to a different collection (or remove from any collection)."""
    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            UPDATE saved_plan_items
            SET collection_name = %s
            WHERE user_id = %s AND item_type = %s AND item_id = %s
            """,
            (collection_name, user_id, item_type, item_id),
        )

    return _build_plans_response(user_id)


# ── Custom (user-authored) plan items ────────────────────────────────────────

def add_custom_item(
    user_id: int,
    *,
    title: str,
    notes: str | None = None,
    address: str | None = None,
    cost: str | None = None,
    link_url: str | None = None,
    collection_name: str | None = None,
    item_type: str = "activity",
    description: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    thumbnail_url: str | None = None,
) -> dict[str, Any]:
    title = title.strip()
    if not title:
        raise ValueError("title is required")
    parsed_item_type = _parse_item_type(item_type)

    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO plan_custom_items
                (owner_user_id, title, notes, address, cost, link_url, collection_name,
                 item_type, description, latitude, longitude, thumbnail_url)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING custom_item_id
            """,
            (
                user_id,
                title,
                notes,
                address,
                cost,
                link_url,
                collection_name,
                parsed_item_type,
                description,
                latitude,
                longitude,
                thumbnail_url,
            ),
        )
        row = cur.fetchone()

    if not row:
        raise ValueError("failed to create plan item")

    response = _build_plans_response(user_id)
    # Include the new item id so clients can reference it immediately.
    response["created_custom_item_id"] = int(row["custom_item_id"])
    return response


def update_custom_item(user_id: int, custom_item_id: int, fields: dict[str, Any]) -> dict[str, Any]:
    allowed = {"title", "notes", "address", "cost", "link_url", "item_type", "description", "latitude", "longitude", "thumbnail_url"}
    updates = {key: value for key, value in fields.items() if key in allowed}
    if "title" in updates and not str(updates["title"]).strip():
        raise ValueError("title is required")
    if "item_type" in updates:
        updates["item_type"] = _parse_item_type(updates["item_type"])
    if not updates:
        return _build_plans_response(user_id)

    set_clause = ", ".join(f"{key} = %s" for key in updates)
    params = list(updates.values()) + [user_id, custom_item_id]

    with get_cursor(commit=True) as cur:
        cur.execute(
            f"""
            UPDATE plan_custom_items
            SET {set_clause}
            WHERE owner_user_id = %s AND custom_item_id = %s
            """,
            params,
        )
        if cur.rowcount < 1:
            raise PlanNotFoundError("plan item not found")

    return _build_plans_response(user_id)


def delete_custom_item(user_id: int, custom_item_id: int) -> dict[str, Any]:
    with get_cursor(commit=True) as cur:
        cur.execute(
            "DELETE FROM plan_custom_items WHERE owner_user_id = %s AND custom_item_id = %s",
            (user_id, custom_item_id),
        )
        if cur.rowcount < 1:
            raise PlanNotFoundError("plan item not found")

    return _build_plans_response(user_id)


def move_custom_item_to_collection(
    user_id: int, custom_item_id: int, collection_name: str | None
) -> dict[str, Any]:
    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            UPDATE plan_custom_items
            SET collection_name = %s
            WHERE owner_user_id = %s AND custom_item_id = %s
            """,
            (collection_name, user_id, custom_item_id),
        )
        if cur.rowcount < 1:
            raise PlanNotFoundError("plan item not found")

    return _build_plans_response(user_id)


# ── Share links ──────────────────────────────────────────────────────────────

def create_plan_share(user_id: int, collection_name: str | None) -> dict[str, Any]:
    """Return the share link for one collection (or all plans), creating it once."""
    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            SELECT share_token FROM plan_shares
            WHERE owner_user_id = %s AND collection_name IS NOT DISTINCT FROM %s
            ORDER BY created_at
            LIMIT 1
            """,
            (user_id, collection_name),
        )
        existing = cur.fetchone()
        if existing:
            return {"share_token": existing["share_token"]}

        token = secrets.token_urlsafe(16)
        cur.execute(
            """
            INSERT INTO plan_shares (share_token, owner_user_id, collection_name)
            VALUES (%s, %s, %s)
            """,
            (token, user_id, collection_name),
        )

    return {"share_token": token}


def find_plan_share(user_id: int, collection_name: str | None) -> dict[str, Any]:
    """Current share link for a scope, so the UI can offer to revoke it."""
    with get_cursor() as cur:
        cur.execute(
            """
            SELECT share_token FROM plan_shares
            WHERE owner_user_id = %s AND collection_name IS NOT DISTINCT FROM %s
            ORDER BY created_at
            LIMIT 1
            """,
            (user_id, collection_name),
        )
        existing = cur.fetchone()

    return {"share_token": existing["share_token"] if existing else None}


def revoke_plan_share(user_id: int, collection_name: str | None) -> dict[str, Any]:
    """Stop sharing a scope. Every past link for it stops working."""
    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            DELETE FROM plan_shares
            WHERE owner_user_id = %s AND collection_name IS NOT DISTINCT FROM %s
            """,
            (user_id, collection_name),
        )
        revoked = cur.rowcount

    return {"revoked": revoked}


def _shared_stop(item_type: str, item_id: int, stop: dict[str, Any], description: str | None) -> dict[str, Any]:
    """What anyone with the link may see of a stop."""
    return {
        "source_type": item_type,
        "source_id": item_id,
        "title": stop["title"],
        "address": stop["address"],
        "thumbnail_url": stop["thumbnail_url"],
        "cost": as_float(stop["cost"]),
        "link_url": stop["link_url"],
        "description": description,
        "latitude": as_float(stop["latitude"]),
        "longitude": as_float(stop["longitude"]),
    }


def get_shared_plan(token: str) -> dict[str, Any] | None:
    """Public read-only payload for a share link. No auth required."""
    with get_cursor() as cur:
        cur.execute(
            """
            SELECT s.owner_user_id, s.collection_name, t.name AS owner_name
            FROM plan_shares s LEFT JOIN travelers t ON t.user_id = s.owner_user_id
            WHERE s.share_token = %s
            """,
            (token,),
        )
        share = cur.fetchone()
        if not share:
            return None

        owner_user_id = int(share["owner_user_id"])
        scope = share["collection_name"]

        def in_scope(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
            return [row for row in rows if scope is None or row["collection_name"] == scope]

        saved_items = [
            row for row in in_scope(_load_saved_items(cur, owner_user_id)) if row["item_type"] != "collection_anchor"
        ]
        custom_items = in_scope(_load_custom_items(cur, owner_user_id))
        journeys = in_scope(list_journeys(cur, owner_user_id))
        stops = {
            item_type: load_saved_stops_by_id(
                cur, item_type, [row["item_id"] for row in saved_items if row["item_type"] == item_type]
            )
            for item_type in ("activity", "lodging")
        }
        itineraries = in_scope(load_itineraries(cur, owner_user_id))

    groups: dict[str, dict[str, Any]] = {}

    def group_of(row: dict[str, Any]) -> dict[str, Any]:
        name = row["collection_name"] or "Unsorted"
        return groups.setdefault(name, {
            "name": name,
            "activities": [],
            "lodgings": [],
            "custom_items": [],
            "journeys": [],
        })

    def add_stop(row: dict[str, Any], kind: str, stop: dict[str, Any]) -> None:
        group_of(row)["lodgings" if kind == "lodging" else "activities"].append(stop)

    for row in saved_items:
        group_of(row)  # A plan still shows when its only stop has been deleted.
        item_id = int(row["item_id"])
        stop = stops[row["item_type"]].get(item_id)
        if stop:
            add_stop(row, row["item_type"], _shared_stop(row["item_type"], item_id, stop, stop["description"]))
    for row in custom_items:
        add_stop(row, row["item_type"], _shared_stop(
            "custom", int(row["custom_item_id"]), row, row["notes"] or row["description"],
        ))
    for journey in journeys:
        group_of(journey)["journeys"].append(journey)
    for itinerary in itineraries:
        group_of(itinerary)["itinerary"] = {
            key: itinerary[key] for key in ("items", "start_date", "end_date")
        }

    return {
        "owner_name": share["owner_name"],
        "scope": scope,
        "groups": sorted(groups.values(), key=lambda g: (g["name"] == "Unsorted", g["name"])),
    }
