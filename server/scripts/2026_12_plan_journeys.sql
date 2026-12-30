-- One table for every way of getting between places in a plan: flight, drive, ferry, bus, train.
--
--   psql "$DATABASE_URL" -f server/scripts/2026_12_plan_journeys.sql
--
-- Run after the plan_flights, plan_drives and plan_itinerary_items scripts. The server used to
-- do this itself on its first request, so the live database already has it; running it again
-- changes nothing. Rows are copied from plan_flights and plan_drives only when the table is
-- created, and those tables are left as they were.
BEGIN;

SELECT pg_advisory_xact_lock(hashtext('plan_journeys_migration'));

DO $$
BEGIN
    IF to_regclass('plan_journeys') IS NOT NULL THEN
        RETURN;
    END IF;

    CREATE TABLE plan_journeys (
        journey_id BIGSERIAL PRIMARY KEY,
        owner_user_id INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
        collection_name TEXT,
        mode TEXT NOT NULL,
        origin_label TEXT,
        origin_code TEXT,
        origin_address TEXT,
        origin_latitude DOUBLE PRECISION,
        origin_longitude DOUBLE PRECISION,
        destination_label TEXT,
        destination_code TEXT,
        destination_address TEXT,
        destination_latitude DOUBLE PRECISION,
        destination_longitude DOUBLE PRECISION,
        operator TEXT,
        service_number TEXT,
        -- Text, so partly known values round-trip as typed.
        depart_date TEXT,
        depart_time TEXT,
        return_date TEXT,
        outbound_legs JSONB NOT NULL DEFAULT '[]'::jsonb,
        return_legs JSONB NOT NULL DEFAULT '[]'::jsonb,
        price TEXT,
        price_minor INTEGER,
        currency TEXT,
        link_url TEXT,
        notes TEXT,
        distance_meters INTEGER,
        duration_seconds INTEGER,
        legacy_source TEXT,
        legacy_id BIGINT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO plan_journeys
        (owner_user_id, collection_name, mode, origin_label, origin_code,
         destination_label, destination_code, operator, service_number,
         depart_date, depart_time, return_date, outbound_legs, return_legs,
         price, price_minor, currency, link_url, notes,
         legacy_source, legacy_id, created_at)
    SELECT owner_user_id, collection_name, 'flight', origin_code, origin_code,
           destination_code, destination_code, airline, flight_number,
           COALESCE(outbound_date, departure_date), departure_time, return_date,
           outbound_legs, return_legs, price, price_minor, currency, link_url, notes,
           'flight', flight_id, created_at
    FROM plan_flights;

    INSERT INTO plan_journeys
        (owner_user_id, collection_name, mode, origin_label, origin_address,
         origin_latitude, origin_longitude, destination_label, destination_address,
         destination_latitude, destination_longitude, distance_meters,
         duration_seconds, notes, legacy_source, legacy_id, created_at)
    SELECT owner_user_id, collection_name, 'drive', origin_label, origin_address,
           origin_latitude, origin_longitude, destination_label, destination_address,
           destination_latitude, destination_longitude, distance_meters,
           duration_seconds, notes, 'drive', drive_id, created_at
    FROM plan_drives;

    -- Itinerary entries point at the journey now; the server checks source types itself.
    ALTER TABLE plan_itinerary_items DROP CONSTRAINT IF EXISTS plan_itinerary_source_type;
    UPDATE plan_itinerary_items i
    SET source_type = 'journey', source_id = j.journey_id
    FROM plan_journeys j
    WHERE i.source_type IN ('flight', 'drive')
      AND j.legacy_source = i.source_type
      AND j.legacy_id = i.source_id
      AND j.owner_user_id = i.owner_user_id;
END $$;

CREATE INDEX IF NOT EXISTS idx_plan_journeys_owner ON plan_journeys (owner_user_id);

-- Only the server reads this; keep it off Supabase's public API.
ALTER TABLE plan_journeys ENABLE ROW LEVEL SECURITY;

COMMIT;
