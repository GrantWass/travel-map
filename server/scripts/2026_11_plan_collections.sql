-- Plans become real rows so they can carry their own dates.
--
-- Until now a "plan" was virtual: the union of every collection_name across
-- saved_plan_items, plan_custom_items, plan_flights and plan_drives, plus a
-- synthetic collection_anchor row for empty plans. There was nowhere to hang a
-- start/end date, so the itinerary always opened on today.
--
-- This table is additive. Existing names keep working (the API still unions
-- names from the item tables); a row is created when a plan is created or when
-- dates are first set.

CREATE TABLE IF NOT EXISTS plan_collections (
    collection_id BIGSERIAL PRIMARY KEY,
    owner_user_id INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    start_date DATE,
    end_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_plan_collections_owner
    ON plan_collections (owner_user_id);

ALTER TABLE plan_collections
    DROP CONSTRAINT IF EXISTS plan_collections_date_order;
ALTER TABLE plan_collections
    ADD CONSTRAINT plan_collections_date_order
    CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date);

-- Give existing plans a row so they show up as editable. Names are collected
-- from every table that can hold one; each source is guarded so this stays safe
-- on databases where a feature table was never created.
DO $$
DECLARE
    source_sql TEXT;
BEGIN
    FOR source_sql IN
        SELECT format(
            'INSERT INTO plan_collections (owner_user_id, name)
             SELECT DISTINCT %1$s, collection_name FROM %2$s
             WHERE collection_name IS NOT NULL AND btrim(collection_name) <> '''' 
             ON CONFLICT (owner_user_id, name) DO NOTHING',
            owner_col, table_name)
        FROM (VALUES
            ('user_id', 'saved_plan_items'),
            ('owner_user_id', 'plan_custom_items'),
            ('owner_user_id', 'plan_flights'),
            ('owner_user_id', 'plan_drives')
        ) AS sources(owner_col, table_name)
        WHERE to_regclass(table_name) IS NOT NULL
    LOOP
        EXECUTE source_sql;
    END LOOP;
END $$;
