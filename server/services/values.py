from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any


def as_float(value: Any) -> float | None:
    """A number from the database or a request, or None when there isn't one."""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def as_int(value: Any, *, default: int = 0) -> int:
    if value is None:
        return default
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    if isinstance(value, Decimal):
        return int(value)

    text = str(value).strip()
    if not text:
        return default

    try:
        return int(text)
    except ValueError:
        return default


def as_datetime_iso(value: Any) -> str | None:
    if isinstance(value, datetime):
        return value.isoformat()
    return None
