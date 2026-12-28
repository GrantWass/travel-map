-- Run after 2026_11_plan_collections.sql.
CREATE TABLE IF NOT EXISTS plan_collaborators (
    collection_id BIGINT NOT NULL REFERENCES plan_collections(collection_id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
    PRIMARY KEY (collection_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_plan_collaborators_user ON plan_collaborators (user_id);
