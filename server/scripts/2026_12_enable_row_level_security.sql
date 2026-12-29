-- Supabase exposes every public table through its API to anyone holding the site's public key.
-- Only our server (the table owner, which bypasses this) should reach them: with row level
-- security on and no policies, the public roles see and change nothing.
-- New tables need this too. spatial_ref_sys belongs to PostGIS and holds no user data.
DO $$
DECLARE
    item RECORD;
BEGIN
    FOR item IN
        SELECT c.oid::regclass AS table_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND NOT c.relrowsecurity
          AND pg_get_userbyid(c.relowner) = current_user
    LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', item.table_name);
    END LOOP;
END $$;
