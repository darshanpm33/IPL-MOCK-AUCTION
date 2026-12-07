-- =============================================================================
-- VERIFY_SUPABASE_SETUP_FIXED.sql
-- Read-only verification script for AUCTION X AI on Supabase PostgreSQL
-- Run AFTER ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql in Supabase SQL Editor
-- =============================================================================

-- 1. Verify all 13 tables exist and have Row Level Security enabled
SELECT
    tablename,
    rowsecurity AS rls_enabled
FROM pg_tables
WHERE
    schemaname = 'public'
    AND tablename IN (
        'users',
        'auction_rooms',
        'room_participants',
        'teams',
        'players',
        'auction_players',
        'existing_squad_players',
        'bids',
        'team_players',
        'auction_history',
        'auction_state',
        'auction_settings',
        'retained_squad_templates'
    )
ORDER BY tablename;

-- 2. Verify all 15 RLS policies exist with TO authenticated (no deprecated auth.role())
SELECT tablename, policyname, cmd, roles
FROM pg_policies
WHERE
    schemaname = 'public'
ORDER BY tablename, policyname;

-- 3. Verify all 5 SECURITY DEFINER functions have fixed search_path
SELECT
    p.proname AS function_name,
    pg_get_function_identity_arguments (p.oid) AS arguments,
    p.prosecdef AS is_security_definer,
    p.proconfig AS function_config
FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE
    n.nspname = 'public'
    AND p.proname IN (
        'is_room_member',
        'is_room_host',
        'place_bid_atomic',
        'settle_player_atomic',
        'reverse_purchase_atomic'
    )
ORDER BY p.proname;

-- 4. Verify RPC execution permissions (anon & authenticated must NOT execute atomic RPCs)
SELECT
    routine_name,
    grantee,
    privilege_type
FROM information_schema.routine_privileges
WHERE
    routine_schema = 'public'
    AND routine_name IN (
        'place_bid_atomic',
        'settle_player_atomic',
        'reverse_purchase_atomic'
    )
ORDER BY routine_name, grantee;

-- 5. Verify foreign keys on core tables (including deferred fk_teams_owner_participant)
SELECT
  conrelid::regclass AS table_name,
  conname AS constraint_name,
  confrelid::regclass AS referenced_table
FROM pg_constraint
WHERE contype = 'f'
  AND connamespace = 'public'::regnamespace
ORDER BY table_name, constraint_name;

-- 6. Verify CHECK constraints
SELECT
  conrelid::regclass AS table_name,
  conname AS constraint_name
FROM pg_constraint
WHERE contype = 'c'
  AND connamespace = 'public'::regnamespace
ORDER BY table_name, constraint_name;

-- 7. Verify indexes on public tables
SELECT tablename, indexname
FROM pg_indexes
WHERE
    schemaname = 'public'
ORDER BY tablename, indexname;

-- 8. Verify all 184 IPL 2027 retained players & 55 overseas players across 10 franchises
SELECT
    team_code,
    COUNT(*) AS retained_players,
    SUM(
        CASE
            WHEN is_overseas THEN 1
            ELSE 0
        END
    ) AS overseas_players,
    SUM(
        CASE
            WHEN is_traded THEN 1
            ELSE 0
        END
    ) AS traded_players,
    SUM(salary_lakhs) AS total_salary_lakhs
FROM public.retained_squad_templates
GROUP BY
    team_code
ORDER BY team_code;

SELECT
    COUNT(*) AS total_retained_players,
    SUM(
        CASE
            WHEN is_overseas THEN 1
            ELSE 0
        END
    ) AS total_overseas_players
FROM public.retained_squad_templates;

-- 9. Verify all 8 tables are registered in supabase_realtime publication
SELECT tablename
FROM pg_publication_tables
WHERE
    pubname = 'supabase_realtime'
ORDER BY tablename;