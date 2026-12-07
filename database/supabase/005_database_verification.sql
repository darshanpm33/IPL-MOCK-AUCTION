-- =============================================================================
-- 005_database_verification.sql
-- Comprehensive read-only verification for AUCTION X AI on Supabase PostgreSQL
-- Run AFTER 001..004 (or ALL_IN_ONE_SUPABASE_SETUP.sql) in Supabase SQL Editor
-- =============================================================================

-- 1. Verify all 13 tables exist and have Row Level Security enabled
SELECT
  tablename,
  rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'users', 'auction_rooms', 'room_participants', 'teams', 'players',
    'auction_players', 'existing_squad_players', 'bids', 'team_players',
    'auction_history', 'auction_state', 'auction_settings', 'retained_squad_templates'
  )
ORDER BY tablename;

-- 2. Verify all RLS policies exist
SELECT
  tablename,
  policyname,
  cmd
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 3. Verify all 5 SECURITY DEFINER / helper functions have fixed search_path
SELECT
  p.proname AS function_name,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'is_room_member', 'is_room_host',
    'place_bid_atomic', 'settle_player_atomic', 'reverse_purchase_atomic'
  )
ORDER BY p.proname;

-- 4. Verify RPC execution permissions (anon & authenticated must NOT execute atomic RPCs)
SELECT
  routine_name,
  grantee,
  privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public'
  AND routine_name IN ('place_bid_atomic', 'settle_player_atomic', 'reverse_purchase_atomic')
ORDER BY routine_name, grantee;

-- 5. Verify CHECK constraints on auction_settings and team_players
SELECT
  conrelid::regclass AS table_name,
  conname AS constraint_name
FROM pg_constraint
WHERE contype = 'c'
  AND connamespace = 'public'::regnamespace
  AND conrelid::regclass::text IN ('auction_settings', 'team_players', 'retained_squad_templates')
ORDER BY table_name, constraint_name;

-- 6. Verify all 184 IPL 2027 retained players & 55 overseas players
SELECT
  team_code,
  COUNT(*) AS retained_players,
  SUM(CASE WHEN is_overseas THEN 1 ELSE 0 END) AS overseas_players,
  SUM(CASE WHEN is_traded THEN 1 ELSE 0 END) AS traded_players,
  SUM(salary_lakhs) AS total_salary_lakhs
FROM public.retained_squad_templates
GROUP BY team_code
ORDER BY team_code;

SELECT
  COUNT(*) AS total_retained_players,
  SUM(CASE WHEN is_overseas THEN 1 ELSE 0 END) AS total_overseas_players
FROM public.retained_squad_templates;

-- 7. Verify all 8 tables are registered in supabase_realtime publication
SELECT tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
ORDER BY tablename;
