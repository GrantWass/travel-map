from __future__ import annotations

from datetime import date, datetime, time
from typing import Any

from db import get_cursor
from services.plan_journeys_service import ensure_journeys_schema


SOURCE_TYPES = {"activity", "lodging", "custom", "journey"}
SCHEDULE_TYPES = {"time", "night"}


def _ensure_schema(cur) -> None:
    """Keep itinerary deploys usable when the one-time SQL has not run yet."""
    ensure_journeys_schema()
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS plan_itinerary_items (
            plan_itinerary_item_id BIGSERIAL PRIMARY KEY,
            owner_user_id INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
            collection_name TEXT NOT NULL,
            day_date DATE,
            schedule_type TEXT NOT NULL DEFAULT 'time',
            start_time TIME,
            end_time TIME,
            end_day_date DATE,
            position INTEGER NOT NULL DEFAULT 0,
            source_type TEXT,
            source_id INTEGER,
            title TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        """
    )
    cur.execute(
        "ALTER TABLE plan_itinerary_items ADD COLUMN IF NOT EXISTS schedule_type TEXT NOT NULL DEFAULT 'time'"
    )
    cur.execute("ALTER TABLE plan_itinerary_items ADD COLUMN IF NOT EXISTS start_time TIME")
    cur.execute("ALTER TABLE plan_itinerary_items ADD COLUMN IF NOT EXISTS end_time TIME")
    cur.execute("ALTER TABLE plan_itinerary_items ADD COLUMN IF NOT EXISTS end_day_date DATE")
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS plan_itinerary_settings (
            owner_user_id INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
            collection_name TEXT NOT NULL,
            start_date DATE,
            end_date DATE,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (owner_user_id, collection_name)
        )
        """
    )
    cur.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_plan_itinerary_owner_collection
        ON plan_itinerary_items (owner_user_id, collection_name)
        """
    )


def _parse_day(value: Any) -> str | None:
    if value is None or value == "":
        return None
    try:
        return date.fromisoformat(str(value)).isoformat()
    except ValueError as error:
        raise ValueError("day_date must be an ISO date (YYYY-MM-DD)") from error


def _parse_time(value: Any) -> str | None:
    if value is None or value == "":
        return None
    try:
        return time.fromisoformat(str(value)).strftime("%H:%M")
    except ValueError as error:
        raise ValueError("start_time must be a valid time") from error


def _collection_exists(cur, user_id: int, collection_name: str) -> bool:
    cur.execute("SELECT to_regclass('plan_collections') AS table_name")
    if cur.fetchone()["table_name"]:
        cur.execute(
            "SELECT 1 FROM plan_collections WHERE owner_user_id = %s AND name = %s",
            (user_id, collection_name),
        )
        if cur.fetchone():
            return True
    cur.execute(
        "SELECT 1 FROM saved_plan_items WHERE user_id = %s AND collection_name = %s LIMIT 1",
        (user_id, collection_name),
    )
    return cur.fetchone() is not None


def _source_belongs_to_collection(
    cur, user_id: int, collection_name: str, source_type: str, source_id: int
) -> bool:
    if source_type in ("activity", "lodging"):
        cur.execute(
            """
            SELECT 1 FROM saved_plan_items
            WHERE user_id = %s AND collection_name = %s
              AND item_type = %s AND item_id = %s
            """,
            (user_id, collection_name, source_type, source_id),
        )
    elif source_type == "custom":
        cur.execute(
            """
            SELECT 1 FROM plan_custom_items
            WHERE owner_user_id = %s AND collection_name = %s AND custom_item_id = %s
            """,
            (user_id, collection_name, source_id),
        )
    else:
        cur.execute(
            """
            SELECT 1 FROM plan_journeys
            WHERE owner_user_id = %s AND collection_name = %s AND journey_id = %s
            """,
            (user_id, collection_name, source_id),
        )
    return cur.fetchone() is not None


def list_plan_itinerary(user_id: int, collection_name: str) -> dict[str, Any]:
    with get_cursor(commit=True) as cur:
        _ensure_schema(cur)
        return _read_itinerary(cur, user_id, collection_name)


def _read_itinerary(cur, user_id, collection_name):
    cur.execute(
        """
        SELECT plan_itinerary_item_id, day_date::text AS day_date, position,
               schedule_type, start_time::text AS start_time, end_time::text AS end_time,
               end_day_date::text AS end_day_date,
               source_type, source_id, title
        FROM plan_itinerary_items
        WHERE owner_user_id = %s AND collection_name = %s
        ORDER BY day_date ASC NULLS LAST, position ASC, plan_itinerary_item_id ASC
        """,
        (user_id, collection_name),
    )
    items = [dict(row) for row in cur.fetchall()]
    cur.execute(
        """
        SELECT start_date::text AS start_date, end_date::text AS end_date,
               EXTRACT(EPOCH FROM updated_at)::text AS revision
        FROM plan_itinerary_settings
        WHERE owner_user_id = %s AND collection_name = %s
        """,
        (user_id, collection_name),
    )
    settings = cur.fetchone() or {}
    return {
        "items": items,
        "start_date": settings.get("start_date"),
        "end_date": settings.get("end_date"),
        "revision": settings.get("revision", ""),
    }


class ItineraryConflictError(Exception):
    pass


def replace_plan_itinerary(
    user_id: int, collection_name: str, items: Any,
    start_date: Any = None, end_date: Any = None, expected_revision: str | None = None,
) -> dict[str, Any]:
    if not isinstance(items, list):
        raise ValueError("items must be a list")

    parsed: list[dict[str, Any]] = []
    seen_sources: set[tuple[str, int] | tuple[str, int, str | None]] = set()
    for raw in items:
        if not isinstance(raw, dict):
            raise ValueError("each itinerary item must be an object")
        source_type = raw.get("source_type") or None
        source_id_raw = raw.get("source_id")
        source_id = int(source_id_raw) if source_id_raw not in (None, "") else None
        title = str(raw.get("title") or "").strip()[:300] or None
        schedule_type = str(raw.get("schedule_type") or "time")
        if schedule_type not in SCHEDULE_TYPES:
            raise ValueError("schedule_type must be 'time' or 'night'")
        if source_type is not None and source_type not in SOURCE_TYPES:
            raise ValueError("invalid source_type")
        if source_type is not None:
            if source_id is None or source_id <= 0:
                raise ValueError("source_id must be greater than zero")
            if source_type != "journey":  # round trips may schedule a journey twice
                source_key = (
                    (source_type, source_id, _parse_day(raw.get("day_date")))
                    if schedule_type == "night"
                    else (source_type, source_id)
                )
                if source_key in seen_sources:
                    raise ValueError("each timed item may appear once, and each stay once per night")
                seen_sources.add(source_key)
        elif title is None:
            raise ValueError("freeform itinerary items require a title")
        day_date = _parse_day(raw.get("day_date"))
        start_time = None if schedule_type == "night" else _parse_time(raw.get("start_time"))
        end_time = None if schedule_type == "night" else _parse_time(raw.get("end_time"))
        end_day_date = None if schedule_type == "night" else _parse_day(raw.get("end_day_date"))
        if schedule_type == "time" and day_date and start_time and end_time:
            end_day_date = end_day_date or day_date
            start_at = datetime.combine(date.fromisoformat(day_date), time.fromisoformat(start_time))
            end_at = datetime.combine(date.fromisoformat(end_day_date), time.fromisoformat(end_time))
            if end_at <= start_at:
                raise ValueError("event end must be later than its start")
        parsed.append({
            "day_date": day_date,
            "schedule_type": schedule_type,
            "start_time": start_time,
            "end_time": end_time,
            "end_day_date": end_day_date,
            "source_type": source_type,
            "source_id": source_id,
            "title": title,
        })

    parsed_start_date = _parse_day(start_date)
    parsed_end_date = _parse_day(end_date)
    if bool(parsed_start_date) != bool(parsed_end_date):
        raise ValueError("start_date and end_date must be set together")
    if parsed_start_date and parsed_end_date and parsed_end_date < parsed_start_date:
        raise ValueError("end_date must be on or after start_date")

    with get_cursor(commit=True) as cur:
        _ensure_schema(cur)
        if not _collection_exists(cur, user_id, collection_name):
            raise LookupError("plan not found")
        # The per-plan lock serializes the revision check and replacement, including first saves.
        cur.execute(
            "SELECT pg_advisory_xact_lock(%s, hashtext(%s))",
            (user_id, collection_name),
        )
        cur.execute(
            """
            SELECT EXTRACT(EPOCH FROM updated_at)::text AS revision
            FROM plan_itinerary_settings WHERE owner_user_id = %s AND collection_name = %s
            """,
            (user_id, collection_name),
        )
        current_revision = (cur.fetchone() or {}).get("revision", "")
        # A save that names no revision never saw what is stored, so it may not replace it.
        if (expected_revision or "") != current_revision:
            raise ItineraryConflictError("The itinerary changed. Reopen it to load the latest version.")
        cur.execute(
            """
            INSERT INTO plan_itinerary_settings
                (owner_user_id, collection_name, start_date, end_date, updated_at)
            VALUES (%s, %s, %s, %s, clock_timestamp())
            ON CONFLICT (owner_user_id, collection_name)
            DO UPDATE SET start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date,
                          updated_at = EXCLUDED.updated_at
            """,
            (user_id, collection_name, parsed_start_date, parsed_end_date),
        )
        for item in parsed:
            if item["source_type"] and not _source_belongs_to_collection(
                cur, user_id, collection_name, item["source_type"], item["source_id"]
            ):
                raise ValueError("one or more items do not belong to this plan")

        cur.execute(
            "DELETE FROM plan_itinerary_items WHERE owner_user_id = %s AND collection_name = %s",
            (user_id, collection_name),
        )
        positions: dict[str | None, int] = {}
        for item in parsed:
            day = item["day_date"]
            position = positions.get(day, 0)
            positions[day] = position + 1
            cur.execute(
                """
                INSERT INTO plan_itinerary_items
                    (owner_user_id, collection_name, day_date, schedule_type, start_time, end_time, end_day_date,
                     position, source_type, source_id, title)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (user_id, collection_name, day, item["schedule_type"], item["start_time"], item["end_time"], item["end_day_date"],
                 position, item["source_type"], item["source_id"], item["title"]),
            )

        return _read_itinerary(cur, user_id, collection_name)
