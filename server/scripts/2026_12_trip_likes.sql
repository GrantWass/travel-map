-- Who liked which trip, so a like is remembered and counts once per person.
-- trips.like_count stays the displayed total: it includes likes from before this table.
CREATE TABLE IF NOT EXISTS trip_likes (
    user_id INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
    trip_id INTEGER NOT NULL REFERENCES trips(trip_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, trip_id)
);

CREATE INDEX IF NOT EXISTS idx_trip_likes_trip ON trip_likes (trip_id);

-- Only the server reads this; keep it off Supabase's public API.
ALTER TABLE trip_likes ENABLE ROW LEVEL SECURITY;
