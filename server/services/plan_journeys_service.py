"""Journeys: every way of getting between places in a plan (flight, drive, ferry, bus, train)."""
from __future__ import annotations

from typing import Any

from psycopg2.extras import Json

from db import get_cursor


class JourneyNotFoundError(LookupError):
    pass


MODES = ("flight", "drive", "ferry", "bus", "train")

_TEXT_FIELDS = (
    "origin_label", "origin_code", "origin_address",
    "destination_label", "destination_code", "destination_address",
    "operator", "service_number", "depart_date", "depart_time", "return_date",
    "price", "currency", "link_url", "notes",
)
_COORD_FIELDS = ("origin_latitude", "origin_longitude", "destination_latitude", "destination_longitude")
_INT_FIELDS = ("distance_meters", "duration_seconds", "price_minor")
_JSON_FIELDS = ("outbound_legs", "return_legs")
FIELDS = ("mode", *_TEXT_FIELDS, *_COORD_FIELDS, *_INT_FIELDS, *_JSON_FIELDS)

def _serialize(row: dict[str, Any]) -> dict[str, Any]:
    out = {"journey_id": int(row["journey_id"]), "collection_name": row.get("collection_name")}
    for key in FIELDS:
        value = row.get(key)
        if key in _COORD_FIELDS and value is not None:
            value = float(value)
        if key in _JSON_FIELDS:
            value = value or []
        out[key] = value
    return out


def list_journeys(cur, user_id: int, collection_name: str | None = None, *, scoped: bool = False) -> list[dict[str, Any]]:
    where = "owner_user_id = %s"
    params: list[Any] = [user_id]
    if scoped:
        where += " AND collection_name IS NOT DISTINCT FROM %s"
        params.append(collection_name)
    cur.execute(
        f"""
        SELECT journey_id, collection_name, {", ".join(FIELDS)}
        FROM plan_journeys
        WHERE {where}
        ORDER BY depart_date ASC NULLS LAST, depart_time ASC NULLS LAST, journey_id ASC
        """,
        params,
    )
    return [_serialize(row) for row in cur.fetchall()]


def validate_journey_fields(fields: dict[str, Any], *, partial: bool = False) -> dict[str, Any]:
    values: dict[str, Any] = {}
    for key in FIELDS:
        if key not in fields:
            continue
        value = fields[key]
        if key == "mode":
            value = str(value or "").strip().lower()
            if value not in MODES:
                raise ValueError(f"mode must be one of: {', '.join(MODES)}")
        elif key in _TEXT_FIELDS:
            value = (str(value).strip()[:1000] or None) if value is not None else None
        elif key in _COORD_FIELDS:
            if value in (None, ""):
                value = None
            else:
                try:
                    value = float(value)
                except (TypeError, ValueError) as error:
                    raise ValueError(f"{key} is invalid") from error
                limit = 90 if "latitude" in key else 180
                if not -limit <= value <= limit:
                    raise ValueError(f"{key} is invalid")
        elif key in _INT_FIELDS:
            try:
                value = max(0, int(value)) if value not in (None, "") else None
            except (TypeError, ValueError) as error:
                raise ValueError(f"{key} is invalid") from error
        elif key in _JSON_FIELDS:
            value = Json(value if isinstance(value, list) else [])
        values[key] = value

    link = values.get("link_url")
    if link and not link.lower().startswith(("http://", "https://")):
        raise ValueError("link must start with http:// or https://")
    if not partial:
        if "mode" not in values:
            raise ValueError("mode is required")
        has_endpoint = any(values.get(k) for k in ("origin_label", "origin_code", "destination_label", "destination_code"))
        if not has_endpoint and not values.get("notes") and not values.get("service_number"):
            raise ValueError("add where this journey starts or ends")
    return values


def add_journey(user_id: int, collection_name: str | None, fields: dict[str, Any]) -> int:
    values = validate_journey_fields(fields)
    columns = ["owner_user_id", "collection_name", *values]
    with get_cursor(commit=True) as cur:
        cur.execute(
            f"""
            INSERT INTO plan_journeys ({", ".join(columns)})
            VALUES ({", ".join(["%s"] * len(columns))})
            RETURNING journey_id
            """,
            [user_id, collection_name, *values.values()],
        )
        return int(cur.fetchone()["journey_id"])


def update_journey(user_id: int, journey_id: int, fields: dict[str, Any]) -> None:
    updates = validate_journey_fields(fields, partial=True)
    if "collection_name" in fields:
        updates["collection_name"] = fields["collection_name"] or None
    if not updates:
        return
    set_clause = ", ".join(f"{key} = %s" for key in updates)
    with get_cursor(commit=True) as cur:
        cur.execute(
            f"UPDATE plan_journeys SET {set_clause}, updated_at = NOW() WHERE owner_user_id = %s AND journey_id = %s",
            [*updates.values(), user_id, journey_id],
        )
        if cur.rowcount < 1:
            raise JourneyNotFoundError("journey not found")


def delete_journey(user_id: int, journey_id: int) -> None:
    with get_cursor(commit=True) as cur:
        cur.execute("DELETE FROM plan_journeys WHERE owner_user_id = %s AND journey_id = %s", (user_id, journey_id))
        if cur.rowcount < 1:
            raise JourneyNotFoundError("journey not found")
        cur.execute(
            "DELETE FROM plan_itinerary_items WHERE owner_user_id = %s AND source_type = 'journey' AND source_id = %s",
            (user_id, journey_id),
        )
