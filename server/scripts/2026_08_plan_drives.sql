-- First-class drive legs for plan collections. Route estimates come from
-- Google Routes; endpoint coordinates remain reusable by future trip support.

CREATE TABLE IF NOT EXISTS plan_drives (
    drive_id BIGSERIAL PRIMARY KEY,
    owner_user_id INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
    collection_name TEXT,
    origin_label TEXT NOT NULL,
    origin_address TEXT,
    origin_latitude DOUBLE PRECISION NOT NULL,
    origin_longitude DOUBLE PRECISION NOT NULL,
    destination_label TEXT NOT NULL,
    destination_address TEXT,
    destination_latitude DOUBLE PRECISION NOT NULL,
    destination_longitude DOUBLE PRECISION NOT NULL,
    distance_meters INTEGER,
    duration_seconds INTEGER,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plan_drives_owner
    ON plan_drives (owner_user_id);
