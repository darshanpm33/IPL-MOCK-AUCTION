-- =============================================================================
-- VERIFY_SUPABASE_SETUP.sql
-- Run this in Supabase SQL Editor AFTER ALL_IN_ONE_SUPABASE_SETUP.sql
-- =============================================================================

-- 1. Verify all 13 tables exist and check RLS status
SELECT tablename, rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'users', 'auction_rooms', 'room_participants', 'teams', 'players',
    'auction_players', 'existing_squad_players', 'bids', 'team_players',
    'auction_history', 'auction_state', 'auction_settings', 'retained_squad_templates'
  )
ORDER BY tablename;

-- 2. Verify all required RPC & helper functions exist
SELECT routine_name
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name IN (
    'is_room_member', 'is_room_host',
    'place_bid_atomic', 'settle_player_atomic', 'reverse_purchase_atomic'
  )
ORDER BY routine_name;

-- 3. Verify 184 retained players & 55 overseas players across all 10 franchises
SELECT
  team_code,
  COUNT(*) AS retained_players,
  SUM(CASE WHEN is_overseas THEN 1 ELSE 0 END) AS overseas_players,
  SUM(salary_lakhs) AS total_salary_lakhs
FROM public.retained_squad_templates
GROUP BY team_code
ORDER BY team_code;

SELECT
  COUNT(*) AS total_retained,
  SUM(CASE WHEN is_overseas THEN 1 ELSE 0 END) AS total_overseas
FROM public.retained_squad_templates;

-- 4. Verify Realtime publication tables
SELECT tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
ORDER BY tablename;
