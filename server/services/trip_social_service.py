"""What people do on a trip: comments, likes, and the owner's unread comment counts."""
from __future__ import annotations

from typing import Any

from db import get_cursor
from services.auth_service import to_nullable_string
from services.trip_service import TripNotFoundError, TripValidationError, get_trip
from services.values import as_datetime_iso, as_int


def list_trip_comments(*, trip_id: int, viewer_user_id: int | None) -> list[dict[str, Any]]:
    trip = get_trip(trip_id=trip_id, viewer_user_id=viewer_user_id)
    if not trip:
        raise TripNotFoundError("trip not found")

    with get_cursor() as cur:
        cur.execute(
            """
            SELECT
                c.comment_id,
                c.user_id,
                c.trip_id,
                c.body,
                c.created_at,
                u.name AS user_name,
                u.profile_image_url AS user_profile_image_url
            FROM comments c
            JOIN travelers u ON u.user_id = c.user_id
            WHERE c.trip_id = %s
            ORDER BY c.created_at DESC
            """,
            (trip_id,),
        )
        rows = cur.fetchall()

    comments: list[dict[str, Any]] = []
    for row in rows:
        comments.append(
            {
                "comment_id": int(row["comment_id"]),
                "user_id": int(row["user_id"]),
                "trip_id": int(row["trip_id"]),
                "body": row.get("body") or "",
                "created_at": as_datetime_iso(row.get("created_at")),
                "user_name": row.get("user_name"),
                "user_profile_image_url": row.get("user_profile_image_url"),
            }
        )

    return comments


def create_trip_comment(*, trip_id: int, user_id: int, body: Any) -> dict[str, Any]:
    trip = get_trip(trip_id=trip_id, viewer_user_id=user_id)
    if not trip:
        raise TripNotFoundError("trip not found")

    normalized_body = to_nullable_string(body)
    if not normalized_body:
        raise TripValidationError("comment body is required")
    if len(normalized_body) > 1200:
        raise TripValidationError("comment body must be 1200 characters or fewer")

    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO comments (user_id, trip_id, body)
            VALUES (%s, %s, %s)
            RETURNING comment_id, user_id, trip_id, body, created_at
            """,
            (user_id, trip_id, normalized_body),
        )
        created_comment = cur.fetchone()

        if not created_comment:
            raise TripValidationError("failed to create comment")

        cur.execute(
            """
            SELECT name, profile_image_url
            FROM travelers
            WHERE user_id = %s
            LIMIT 1
            """,
            (user_id,),
        )
        author_row = cur.fetchone()


    return {
        "comment_id": int(created_comment["comment_id"]),
        "user_id": int(created_comment["user_id"]),
        "trip_id": int(created_comment["trip_id"]),
        "body": created_comment.get("body") or "",
        "created_at": as_datetime_iso(created_comment.get("created_at")),
        "user_name": author_row.get("name") if author_row else None,
        "user_profile_image_url": author_row.get("profile_image_url") if author_row else None,
    }


def set_trip_like(*, trip_id: int, user_id: int, liked: bool) -> int:
    """Like or unlike a trip, once per person, and return its total likes."""
    if not get_trip(trip_id=trip_id, viewer_user_id=user_id):
        raise TripNotFoundError("trip not found")

    with get_cursor(commit=True) as cur:
        if liked:
            cur.execute(
                "INSERT INTO trip_likes (user_id, trip_id) VALUES (%s, %s) ON CONFLICT DO NOTHING RETURNING trip_id",
                (user_id, trip_id),
            )
        else:
            cur.execute(
                "DELETE FROM trip_likes WHERE user_id = %s AND trip_id = %s RETURNING trip_id",
                (user_id, trip_id),
            )
        if cur.fetchone():
            cur.execute(
                """
                UPDATE trips
                SET like_count = GREATEST(COALESCE(like_count, 0) + %s, 0)
                WHERE trip_id = %s
                RETURNING like_count
                """,
                (1 if liked else -1, trip_id),
            )
        else:
            # Already in the requested state: the total stands.
            cur.execute("SELECT like_count FROM trips WHERE trip_id = %s", (trip_id,))
        row = cur.fetchone()

    if not row:
        raise TripNotFoundError("trip not found")
    return max(as_int(row.get("like_count"), default=0), 0)


def list_liked_trip_ids(*, user_id: int) -> list[int]:
    with get_cursor() as cur:
        cur.execute("SELECT trip_id FROM trip_likes WHERE user_id = %s", (user_id,))
        return [int(row["trip_id"]) for row in cur.fetchall()]


def get_unread_trip_comment_count_by_trip(*, user_id: int) -> dict[int, int]:
    with get_cursor() as cur:
        cur.execute(
            """
            SELECT c.trip_id, COUNT(*) AS unread_count
            FROM comments c
            JOIN trips t ON t.trip_id = c.trip_id
            LEFT JOIN user_comment_read_state rs ON rs.user_id = %s
            WHERE t.owner_user_id = %s
            AND c.user_id <> %s
            AND (rs.last_seen_trip_comment_at IS NULL OR c.created_at > rs.last_seen_trip_comment_at)
            GROUP BY c.trip_id
            """,
            (user_id, user_id, user_id),
        )
        rows = cur.fetchall()

    return {
        int(row["trip_id"]): int(row["unread_count"])
        for row in rows
        if row.get("trip_id") is not None and row.get("unread_count") is not None
    }


def mark_trip_comment_notifications_read(*, user_id: int) -> str | None:

    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO user_comment_read_state (user_id, last_seen_trip_comment_at)
            VALUES (%s, NOW())
            ON CONFLICT (user_id)
            DO UPDATE SET last_seen_trip_comment_at = EXCLUDED.last_seen_trip_comment_at
            RETURNING last_seen_trip_comment_at
            """,
            (user_id,),
        )
        row = cur.fetchone()

    return as_datetime_iso(row.get("last_seen_trip_comment_at")) if row else None
