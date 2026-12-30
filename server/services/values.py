from __future__ import annotations

from typing import Any


def as_float(value: Any) -> float | None:
    """A number from the database or a request, or None when there isn't one."""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None
