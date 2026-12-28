from __future__ import annotations

import hashlib
import secrets
from datetime import date
from typing import Any

from db import get_cursor
from services.plan_journeys_service import ensure_journeys_schema, list_journeys


class PlanNotFoundError(LookupError):
    pass


def _as_optional_float(value: Any) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _parse_item_type(value: Any) -> str:
    item_type = str(value or "activity").strip().lower()
    if item_type not in ("activity", "lodging"):
        raise ValueError("item_type must be 'activity' or 'lodging'")
    return item_type


def _build_plans_response(user_id: int) -> dict[str, Any]:
    ensure_journeys_schema()
    with get_cursor() as cur:
        cur.execute(
            """
            SELECT item_type, item_id, collection_name
            FROM saved_plan_items
            WHERE user_id = %s
            ORDER BY saved_at DESC
            """,
            (user_id,),
        )
        rows = cur.fetchall()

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
        custom_rows = cur.fetchall()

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

    custom_items = [
        {
            "custom_item_id": int(r["custom_item_id"]),
            "title": r.get("title"),
            "notes": r.get("notes"),
            "address": r.get("address"),
            "cost": r.get("cost"),
            "collection_name": r.get("collection_name"),
            "link_url": r.get("link_url"),
            "item_type": r.get("item_type") or "activity",
            "description": r.get("description"),
            "latitude": _as_optional_float(r.get("latitude")),
            "longitude": _as_optional_float(r.get("longitude")),
            "thumbnail_url": r.get("thumbnail_url"),
        }
        for r in custom_rows
    ]

    collection_names_from_items = {r["collection_name"] for r in real_rows if r["collection_name"]}
    collection_names_from_anchors = {r["collection_name"] for r in anchor_rows if r["collection_name"]}
    collection_names_from_custom = {r["collection_name"] for r in custom_rows if r["collection_name"]}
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
    cur.execute("SELECT to_regclass('plan_collections') AS table_name")
    if not cur.fetchone().get("table_name"):
        return []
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


def toggle_saved_activity(
    user_id: int, activity_id: int, collection_name: str | None = None
) -> dict[str, Any]:
    with get_cursor(commit=True) as cur:
        cur.execute(
            "SELECT id FROM saved_plan_items WHERE user_id = %s AND item_type = 'activity' AND item_id = %s",
            (user_id, activity_id),
        )
        existing = cur.fetchone()

        if existing:
            cur.execute(
                "DELETE FROM saved_plan_items WHERE user_id = %s AND item_type = 'activity' AND item_id = %s",
                (user_id, activity_id),
            )
        else:
            cur.execute(
                """
                INSERT INTO saved_plan_items (user_id, item_type, item_id, collection_name)
                VALUES (%s, 'activity', %s, %s)
                ON CONFLICT (user_id, item_type, item_id)
                DO UPDATE SET collection_name = EXCLUDED.collection_name
                """,
                (user_id, activity_id, collection_name),
            )

    return _build_plans_response(user_id)


def toggle_saved_lodging(
    user_id: int, lodge_id: int, collection_name: str | None = None
) -> dict[str, Any]:
    with get_cursor(commit=True) as cur:
        cur.execute(
            "SELECT id FROM saved_plan_items WHERE user_id = %s AND item_type = 'lodging' AND item_id = %s",
            (user_id, lodge_id),
        )
        existing = cur.fetchone()

        if existing:
            cur.execute(
                "DELETE FROM saved_plan_items WHERE user_id = %s AND item_type = 'lodging' AND item_id = %s",
                (user_id, lodge_id),
            )
        else:
            cur.execute(
                """
                INSERT INTO saved_plan_items (user_id, item_type, item_id, collection_name)
                VALUES (%s, 'lodging', %s, %s)
                ON CONFLICT (user_id, item_type, item_id)
                DO UPDATE SET collection_name = EXCLUDED.collection_name
                """,
                (user_id, lodge_id, collection_name),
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
    import hashlib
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
        cur.execute("SELECT to_regclass('plan_collections') AS table_name")
        if cur.fetchone().get("table_name"):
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
        cur.execute("SELECT to_regclass('plan_collections') AS table_name")
        if not cur.fetchone().get("table_name"):
            raise RuntimeError("plan_collections table is missing; run 2026_11_plan_collections.sql")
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
    ensure_journeys_schema()
    with get_cursor(commit=True) as cur:
        cur.execute("SELECT to_regclass('plan_collections') AS table_name")
        if cur.fetchone().get("table_name"):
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
        cur.execute("SELECT to_regclass('plan_itinerary_items') AS table_name")
        if cur.fetchone().get("table_name"):
            cur.execute(
                "DELETE FROM plan_itinerary_items WHERE owner_user_id = %s AND collection_name = %s",
                (user_id, name),
            )
        cur.execute("SELECT to_regclass('plan_itinerary_settings') AS table_name")
        if cur.fetchone().get("table_name"):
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



def get_shared_plan(token: str) -> dict[str, Any] | None:
    """Public read-only payload for a share link. No auth required."""
    ensure_journeys_schema()
    with get_cursor() as cur:
        cur.execute(
            "SELECT owner_user_id, collection_name FROM plan_shares WHERE share_token = %s",
            (token,),
        )
        share = cur.fetchone()
        if not share:
            return None

        owner_user_id = int(share["owner_user_id"])
        scope_collection = share["collection_name"]

        cur.execute("SELECT name FROM travelers WHERE user_id = %s", (owner_user_id,))
        owner = cur.fetchone()

        cur.execute(
            """
            SELECT spi.item_type, spi.item_id, spi.collection_name
            FROM saved_plan_items spi
            WHERE spi.user_id = %s AND spi.item_type IN ('activity', 'lodging')
            ORDER BY spi.saved_at DESC
            """,
            (owner_user_id,),
        )
        saved_rows = cur.fetchall()
        if scope_collection is not None:
            saved_rows = [r for r in saved_rows if r["collection_name"] == scope_collection]

        activity_ids = [r["item_id"] for r in saved_rows if r["item_type"] == "activity"]
        lodging_ids = [r["item_id"] for r in saved_rows if r["item_type"] == "lodging"]

        activities_by_id: dict[int, dict[str, Any]] = {}
        if activity_ids:
            cur.execute(
                """
                SELECT activity_id, title, address, thumbnail_url, cost, link_url,
                       latitude, longitude
                FROM activities
                WHERE activity_id = ANY(%s)
                """,
                (activity_ids,),
            )
            activities_by_id = {int(r["activity_id"]): dict(r) for r in cur.fetchall()}

        lodgings_by_id: dict[int, dict[str, Any]] = {}
        if lodging_ids:
            cur.execute(
                """
                SELECT lodge_id, title, address, thumbnail_url, cost, link_url,
                       latitude, longitude
                FROM lodgings
                WHERE lodge_id = ANY(%s)
                """,
                (lodging_ids,),
            )
            lodgings_by_id = {int(r["lodge_id"]): dict(r) for r in cur.fetchall()}

        cur.execute(
            """
            SELECT custom_item_id, title, notes, address, cost, collection_name, link_url,
                   item_type, description, thumbnail_url, latitude, longitude
            FROM plan_custom_items
            WHERE owner_user_id = %s
            ORDER BY created_at DESC, custom_item_id DESC
            """,
            (owner_user_id,),
        )
        custom_items = cur.fetchall()
        if scope_collection is not None:
            custom_items = [r for r in custom_items if r["collection_name"] == scope_collection]

        journeys = list_journeys(cur, owner_user_id, scope_collection, scoped=scope_collection is not None)

        itinerary_rows = []
        itinerary_settings = []
        cur.execute("SELECT to_regclass('plan_itinerary_items') AS table_name")
        if cur.fetchone().get("table_name"):
            cur.execute(
                """
                SELECT collection_name, plan_itinerary_item_id,
                       day_date::text AS day_date, position, schedule_type,
                       start_time::text AS start_time, end_time::text AS end_time,
                       end_day_date::text AS end_day_date, source_type, source_id, title
                FROM plan_itinerary_items
                WHERE owner_user_id = %s
                ORDER BY collection_name, day_date ASC NULLS LAST,
                         position ASC, plan_itinerary_item_id ASC
                """,
                (owner_user_id,),
            )
            itinerary_rows = cur.fetchall()
            if scope_collection is not None:
                itinerary_rows = [
                    row for row in itinerary_rows
                    if row["collection_name"] == scope_collection
                ]

        cur.execute("SELECT to_regclass('plan_itinerary_settings') AS table_name")
        if cur.fetchone().get("table_name"):
            cur.execute(
                """
                SELECT collection_name, start_date::text AS start_date,
                       end_date::text AS end_date
                FROM plan_itinerary_settings
                WHERE owner_user_id = %s
                """,
                (owner_user_id,),
            )
            itinerary_settings = cur.fetchall()
            if scope_collection is not None:
                itinerary_settings = [
                    row for row in itinerary_settings
                    if row["collection_name"] == scope_collection
                ]

    def _group_name(value: Any) -> str:
        return value if value else "Unsorted"

    groups: dict[str, dict[str, Any]] = {}

    def _group(name: str) -> dict[str, Any]:
        return groups.setdefault(name, {
            "name": name,
            "activities": [],
            "lodgings": [],
            "custom_items": [],
            "journeys": [],
        })

    for row in saved_rows:
        collection = _group(_group_name(row["collection_name"]))
        if row["item_type"] == "activity" and int(row["item_id"]) in activities_by_id:
            data = activities_by_id[int(row["item_id"])]
            collection["activities"].append({
                "source_type": "activity",
                "source_id": int(row["item_id"]),
                "title": data.get("title"),
                "address": data.get("address"),
                "thumbnail_url": data.get("thumbnail_url"),
                "cost": float(data["cost"]) if data.get("cost") is not None else None,
                "link_url": data.get("link_url"),
                "latitude": _as_optional_float(data.get("latitude")),
                "longitude": _as_optional_float(data.get("longitude")),
            })
        elif row["item_type"] == "lodging" and int(row["item_id"]) in lodgings_by_id:
            data = lodgings_by_id[int(row["item_id"])]
            collection["lodgings"].append({
                "source_type": "lodging",
                "source_id": int(row["item_id"]),
                "title": data.get("title"),
                "address": data.get("address"),
                "thumbnail_url": data.get("thumbnail_url"),
                "cost": float(data["cost"]) if data.get("cost") is not None else None,
                "link_url": data.get("link_url"),
                "latitude": _as_optional_float(data.get("latitude")),
                "longitude": _as_optional_float(data.get("longitude")),
            })

    for row in custom_items:
        collection = _group(_group_name(row["collection_name"]))
        item_type = (row.get("item_type") or "activity").lower()
        stop = {
            "source_type": "custom",
            "source_id": int(row["custom_item_id"]),
            "title": row.get("title"),
            "address": row.get("address"),
            "thumbnail_url": row.get("thumbnail_url"),
            "cost": _as_optional_float(row.get("cost")),
            "link_url": row.get("link_url"),
            "description": row.get("notes") or row.get("description"),
            "latitude": _as_optional_float(row.get("latitude")),
            "longitude": _as_optional_float(row.get("longitude")),
        }
        if item_type == "lodging":
            collection["lodgings"].append(stop)
        else:
            collection["activities"].append(stop)

    for journey in journeys:
        _group(_group_name(journey["collection_name"]))["journeys"].append(journey)

    for row in itinerary_settings:
        collection = _group(_group_name(row["collection_name"]))
        collection["itinerary"] = {
            "items": [],
            "start_date": row.get("start_date"),
            "end_date": row.get("end_date"),
        }

    for row in itinerary_rows:
        collection = _group(_group_name(row["collection_name"]))
        itinerary = collection.setdefault("itinerary", {
            "items": [],
            "start_date": None,
            "end_date": None,
        })
        itinerary["items"].append({
            "plan_itinerary_item_id": row["plan_itinerary_item_id"],
            "day_date": row.get("day_date"),
            "position": row.get("position", 0),
            "schedule_type": row.get("schedule_type") or "time",
            "start_time": row.get("start_time"),
            "end_time": row.get("end_time"),
            "end_day_date": row.get("end_day_date"),
            "source_type": row.get("source_type"),
            "source_id": row.get("source_id"),
            "title": row.get("title"),
        })

    ordered_groups = sorted(groups.values(), key=lambda g: (g["name"] == "Unsorted", g["name"]))

    return {
        "owner_name": owner.get("name") if owner else None,
        "scope": scope_collection,
        "groups": ordered_groups,
    }
