-- Remove tables nothing uses anymore. This cannot be undone.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f server/scripts/2026_12_remove_old_plan_tables.sql
--
-- plan_flights and plan_drives were copied into plan_journeys (run 2026_12_plan_journeys.sql first);
-- user_planned_trips was never used. Stops without removing anything if a row was not copied.
BEGIN;

DO $$
DECLARE
    missing INTEGER := 0;
    uncopied INTEGER;
BEGIN
    IF to_regclass('plan_flights') IS NOT NULL THEN
        SELECT count(*) INTO uncopied FROM plan_flights f WHERE NOT EXISTS (
            SELECT 1 FROM plan_journeys j WHERE j.legacy_source = 'flight' AND j.legacy_id = f.flight_id);
        missing := missing + uncopied;
    END IF;
    IF to_regclass('plan_drives') IS NOT NULL THEN
        SELECT count(*) INTO uncopied FROM plan_drives d WHERE NOT EXISTS (
            SELECT 1 FROM plan_journeys j WHERE j.legacy_source = 'drive' AND j.legacy_id = d.drive_id);
        missing := missing + uncopied;
    END IF;
    IF missing > 0 THEN
        RAISE EXCEPTION '% flights or drives are not in plan_journeys; nothing was removed', missing;
    END IF;
END $$;

DROP TABLE IF EXISTS plan_flights;
DROP TABLE IF EXISTS plan_drives;
DROP TABLE IF EXISTS user_planned_trips;

COMMIT;
