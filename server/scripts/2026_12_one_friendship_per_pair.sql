-- Two people share one friendship row, whoever asked first.
-- The existing unique constraint only stops repeats in the same direction.
BEGIN;

-- Keep the row that says the most: accepted, then pending, then the newest.
DELETE FROM friendships
WHERE id IN (
    SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (
            PARTITION BY LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id)
            ORDER BY (status = 'accepted') DESC, (status = 'pending') DESC, id DESC
        ) AS position
        FROM friendships
    ) ranked
    WHERE position > 1
);

CREATE UNIQUE INDEX IF NOT EXISTS friendships_one_per_pair
    ON friendships (LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id));

COMMIT;
