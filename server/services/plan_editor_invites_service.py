from hashlib import sha256

from db import get_cursor


def manage_editor_invite(
    owner_id: int, collection_name: str, method: str, token: str | None = None,
    previous_token: str | None = None, replace: bool = False,
):
    previous_hash = sha256(previous_token.encode()).hexdigest() if previous_token else None
    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            SELECT collection_id FROM plan_collections
            WHERE owner_user_id = %s AND name = %s FOR UPDATE
            """,
            (owner_id, collection_name),
        )
        plan = cur.fetchone()
        if not plan:
            return None
        collection_id = plan["collection_id"]
        created = False
        if method == "DELETE":
            cur.execute("DELETE FROM plan_editor_invites WHERE collection_id = %s", (collection_id,))
        elif method == "POST" and token is not None:
            cur.execute(
                """
                INSERT INTO plan_editor_invites (collection_id, token_hash, expires_at)
                VALUES (%s, %s, NOW() + INTERVAL '7 days')
                ON CONFLICT (collection_id) DO UPDATE
                SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, claimed_user_id = NULL
                WHERE %s OR plan_editor_invites.claimed_user_id IS NOT NULL
                   OR plan_editor_invites.expires_at <= NOW()
                RETURNING collection_id
                """,
                (collection_id, sha256(token.encode()).hexdigest(), replace),
            )
            created = cur.fetchone() is not None

        cur.execute(
            """
            SELECT token_hash FROM plan_editor_invites
            WHERE collection_id = %s AND claimed_user_id IS NULL AND expires_at > NOW()
            """,
            (collection_id,),
        )
        active_invite = cur.fetchone()
        return {
            "pending": active_invite is not None,
            "created": created,
            "reusable": active_invite is not None and active_invite["token_hash"] == previous_hash,
        }


def accept_editor_invite(token: str, user_id: int) -> bool:
    token_hash = sha256(token.encode()).hexdigest()
    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            SELECT c.collection_id, c.owner_user_id
            FROM plan_editor_invites i JOIN plan_collections c USING (collection_id)
            WHERE i.token_hash = %s FOR UPDATE OF c
            """,
            (token_hash,),
        )
        plan = cur.fetchone()
        if not plan or plan["owner_user_id"] == user_id:
            return False

        collection_id = plan["collection_id"]
        cur.execute(
            """
            UPDATE plan_editor_invites SET claimed_user_id = %s
            WHERE collection_id = %s AND token_hash = %s
              AND expires_at > NOW() AND claimed_user_id IS NULL
            RETURNING collection_id
            """,
            (user_id, collection_id, token_hash),
        )
        if cur.fetchone():
            cur.execute(
                "INSERT INTO plan_collaborators (collection_id, user_id) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                (collection_id, user_id),
            )
            return True

        # A retry after a lost response succeeds only while the editor retains access.
        cur.execute(
            """
            SELECT 1 FROM plan_editor_invites i
            JOIN plan_collaborators m ON m.collection_id = i.collection_id AND m.user_id = i.claimed_user_id
            WHERE i.collection_id = %s AND i.token_hash = %s AND i.claimed_user_id = %s
            """,
            (collection_id, token_hash, user_id),
        )
        return cur.fetchone() is not None
