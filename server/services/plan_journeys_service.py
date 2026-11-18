"""Journeys: every way of getting between places in a plan (flight, drive, ferry, bus, train).

Replaces the separate plan_flights / plan_drives tables. The first request after
deploy creates plan_journeys and copies legacy rows into it (re-pointing any
itinerary entries), all in one transaction under an advisory lock. The legacy
tables are left untouched, so rolling back the code is safe.
"""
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
_JSON_FIELDS = ("outbound_legs", "return_legs", "travelers")
FIELDS = ("mode", *_TEXT_FIELDS, *_COORD_FIELDS, *_INT_FIELDS, *_JSON_FIELDS)

_schema_ready = False


def _columns(cur, table: str) -> set[str]:
    cur.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_name = %s",
        (table,),
    )
    return {row["column_name"] for row in cur.fetchall()}


def _backfill(cur) -> None:
    flight_cols = _columns(cur, "plan_flights")
    if flight_cols:
        def col(name: str, fallback: str = "NULL") -> str:
            return name if name in flight_cols else fallback

        cur.execute(
            f"""
            INSERT INTO plan_journeys
                (owner_user_id, collection_name, mode, origin_label, origin_code,
                 destination_label, destination_code, operator, service_number,
                 depart_date, depart_time, return_date, outbound_legs, return_legs,
                 price, price_minor, currency, link_url, notes,
                 legacy_source, legacy_id, created_at)
            SELECT owner_user_id, collection_name, 'flight', origin_code, origin_code,
                   destination_code, destination_code, airline, flight_number,
                   COALESCE({col('outbound_date')}, departure_date), departure_time,
                   {col('return_date')},
                   COALESCE({col('outbound_legs')}, '[]'::jsonb),
                   COALESCE({col('return_legs')}, '[]'::jsonb),
                   price, {col('price_minor')}, {col('currency')}, link_url, notes,
                   'flight', flight_id, created_at
            FROM plan_flights
            """
        )
    if _columns(cur, "plan_drives"):
        cur.execute(
            """
            INSERT INTO plan_journeys
                (owner_user_id, collection_name, mode, origin_label, origin_address,
                 origin_latitude, origin_longitude, destination_label, destination_address,
                 destination_latitude, destination_longitude, distance_meters,
                 duration_seconds, notes, legacy_source, legacy_id, created_at)
            SELECT owner_user_id, collection_name, 'drive', origin_label, origin_address,
                   origin_latitude, origin_longitude, destination_label, destination_address,
                   destination_latitude, destination_longitude, distance_meters,
                   duration_seconds, notes, 'drive', drive_id, created_at
            FROM plan_drives
            """
        )
    cur.execute("SELECT to_regclass('plan_itinerary_items') AS table_name")
    if cur.fetchone().get("table_name"):
        cur.execute("ALTER TABLE plan_itinerary_items DROP CONSTRAINT IF EXISTS plan_itinerary_source_type")
        cur.execute(
            """
            UPDATE plan_itinerary_items i
            SET source_type = 'journey', source_id = j.journey_id
            FROM plan_journeys j
            WHERE i.source_type IN ('flight', 'drive')
              AND j.legacy_source = i.source_type
              AND j.legacy_id = i.source_id
              AND j.owner_user_id = i.owner_user_id
            """
        )


def ensure_journeys_schema() -> None:
    """Create plan_journeys (and migrate legacy rows) once per process."""
    global _schema_ready
    if _schema_ready:
        return
    with get_cursor(commit=True) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(hashtext('plan_journeys_migration'))")
        cur.execute("SELECT to_regclass('plan_journeys') AS table_name")
        if not cur.fetchone().get("table_name"):
            cur.execute(
                """
                CREATE TABLE plan_journeys (
                    journey_id BIGSERIAL PRIMARY KEY,
                    owner_user_id INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
                    collection_name TEXT,
                    mode TEXT NOT NULL,
                    origin_label TEXT,
                    origin_code TEXT,
                    origin_address TEXT,
                    origin_latitude DOUBLE PRECISION,
                    origin_longitude DOUBLE PRECISION,
                    destination_label TEXT,
                    destination_code TEXT,
                    destination_address TEXT,
                    destination_latitude DOUBLE PRECISION,
                    destination_longitude DOUBLE PRECISION,
                    operator TEXT,
                    service_number TEXT,
                    depart_date TEXT,
                    depart_time TEXT,
                    return_date TEXT,
                    outbound_legs JSONB NOT NULL DEFAULT '[]'::jsonb,
                    return_legs JSONB NOT NULL DEFAULT '[]'::jsonb,
                    travelers JSONB NOT NULL DEFAULT '[]'::jsonb,
                    price TEXT,
                    price_minor INTEGER,
                    currency TEXT,
                    link_url TEXT,
                    notes TEXT,
                    distance_meters INTEGER,
                    duration_seconds INTEGER,
                    legacy_source TEXT,
                    legacy_id BIGINT,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            cur.execute("CREATE INDEX idx_plan_journeys_owner ON plan_journeys (owner_user_id)")
            _backfill(cur)
        # Columns added after the table first shipped.
        cur.execute("ALTER TABLE plan_journeys ADD COLUMN IF NOT EXISTS travelers JSONB NOT NULL DEFAULT '[]'::jsonb")
    _schema_ready = True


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
        elif key == "travelers":
            # Who is on this journey; empty means everyone in the plan.
            names = value if isinstance(value, list) else []
            cleaned: list[str] = []
            for name in names:
                text = str(name).strip()[:60]
                if text and text.lower() not in {c.lower() for c in cleaned}:
                    cleaned.append(text)
            value = Json(cleaned[:20])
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
    ensure_journeys_schema()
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
    ensure_journeys_schema()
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
    ensure_journeys_schema()
    with get_cursor(commit=True) as cur:
        cur.execute("DELETE FROM plan_journeys WHERE owner_user_id = %s AND journey_id = %s", (user_id, journey_id))
        if cur.rowcount < 1:
            raise JourneyNotFoundError("journey not found")
        cur.execute("SELECT to_regclass('plan_itinerary_items') AS table_name")
        if cur.fetchone().get("table_name"):
            cur.execute(
                "DELETE FROM plan_itinerary_items WHERE owner_user_id = %s AND source_type = 'journey' AND source_id = %s",
                (user_id, journey_id),
            )
