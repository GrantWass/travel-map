"""The activities and stays behind a plan's saved items."""
from __future__ import annotations

from typing import Any

_TABLES = {
    "activity": ("activities", "activity_id", "s.location"),
    "lodging": ("lodgings", "lodge_id", "NULL"),
}


def load_saved_stops(cur, item_type: str, ids: list[int]) -> list[dict[str, Any]]:
    """Full stop rows, with the trip each one came from."""
    if not ids:
        return []
    table, id_column, location = _TABLES[item_type]
    cur.execute(
        f"""
        SELECT {location} AS location, s.{id_column}, s.trip_id, s.title, s.description, s.address, s.thumbnail_url,
               s.cost::double precision AS cost, s.link_url,
               s.latitude, s.longitude, t.title AS trip_title,
               t.thumbnail_url AS trip_thumbnail
        FROM {table} s LEFT JOIN trips t ON t.trip_id = s.trip_id
        WHERE s.{id_column} = ANY(%s)
        """,
        (ids,),
    )
    return cur.fetchall()


def load_saved_stops_by_id(cur, item_type: str, ids: list[int]) -> dict[int, dict[str, Any]]:
    id_column = _TABLES[item_type][1]
    return {int(row[id_column]): row for row in load_saved_stops(cur, item_type, ids)}
