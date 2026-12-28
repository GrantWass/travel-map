-- Run after 2026_11_plan_collaborators.sql.
CREATE TABLE IF NOT EXISTS plan_editor_invites (
    collection_id BIGINT PRIMARY KEY REFERENCES plan_collections(collection_id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    claimed_user_id INTEGER REFERENCES travelers(user_id) ON DELETE CASCADE
);
