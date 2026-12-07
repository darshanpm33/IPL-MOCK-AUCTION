# AUCTION X AI — Supabase SQL Audit Report

**Project:** `IPL MOCK AUCTION` (`ramojovrlzbuwpgbdeqw`)  
**Audit Date:** 2026-12-07  
**Mode:** Read-only live MCP inspection + static SQL audit (no live database modifications performed)

---

## 1. Executive Summary

- **Live Database State (`ramojovrlzbuwpgbdeqw`):** Empty / unmigrated (`0` user tables, `0` RLS policies, `0` applied migrations, `0` indexes, `0` Realtime tables, `5` default extensions, and `1` default Supabase function `public.rls_auto_enable()`).
- **Seed Data Integrity:** Static comparison of `database/supabase/002_ipl_2027_retained_squads.sql` against `database/seeds/ipl_2027_retained_squads.json` confirmed an **exact 100% match** across all **184 players** (**55 overseas**, **14 traded**).
- **Issues Found:** **9 issues** (1 Critical, 3 High, 4 Medium, 1 Low) across `001_supabase_schema.sql`, `002_ipl_2027_retained_squads.sql`, `004_complete_rpc_and_settings.sql`, `ALL_IN_ONE_SUPABASE_SETUP.sql`, and `VERIFY_SUPABASE_SETUP.sql`.

---

## 2. Detailed Findings & Corrections

### Issue 1 — Insecure Legacy `SECURITY DEFINER` RPCs in `001` & `ALL_IN_ONE_SUPABASE_SETUP.sql`
- **Severity:** **Critical**
- **Original Problem:** `001_supabase_schema.sql` (lines 288–473) defines `place_bid_atomic(UUID, UUID, INTEGER)` and `settle_player_atomic(UUID, TEXT)` as `SECURITY DEFINER` **without** `SET search_path = public, pg_temp`, **without** `REVOKE ALL ... FROM PUBLIC, anon, authenticated`, and **without** `p_participant_token` / `p_host_token` checks. `ALL_IN_ONE_SUPABASE_SETUP.sql` creates these insecure functions and only drops/replaces them later in the `004` section.
- **Correction Made:** Removed the insecure legacy `001` RPC definitions from `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql`, keeping `DROP FUNCTION IF EXISTS` guards and defining only the hardened `004` RPC signatures.
- **Verification Method:** Static regex/AST check confirming all 5 `SECURITY DEFINER` functions pin `SET search_path = public, pg_temp` and all 3 atomic RPCs revoke `PUBLIC, anon, authenticated`.
- **Remaining Risks:** None once `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql` is used instead of running `001` standalone.

### Issue 2 — Deprecated `auth.role()` and Uncached `auth.uid()` in RLS Policies
- **Severity:** **High**
- **Original Problem:** `players_read_all` (`001` line 242) and `retained_templates_read_auth` (`002` line 26) use `USING (auth.role() = 'authenticated')`. `auth.role()` is deprecated in Supabase and can behave unexpectedly if anonymous sign-ins are enabled. Other policies call `auth.uid()` directly instead of `(SELECT auth.uid())`, causing per-row re-evaluation, and `users_self_update` / `rooms_host_write` lacked explicit `WITH CHECK` clauses.
- **Correction Made:** Updated all 15 RLS policies in `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql` to use `TO authenticated`, wrapped `auth.uid()` in `(SELECT auth.uid())`, and added explicit `WITH CHECK` clauses on `users_self_update` and `rooms_host_write`.
- **Verification Method:** Static check confirming `0` occurrences of `auth.role()` and `15` `TO authenticated` policies.
- **Remaining Risks:** Backend uses `service_role` (bypasses RLS); if direct frontend PostgREST queries are added later with Supabase Auth, verify `users.id` alignment with `auth.uid()`.

### Issue 3 — `settle_player_atomic` Missing `auction_status` Guard
- **Severity:** **High**
- **Original Problem:** `004_complete_rpc_and_settings.sql` (lines 248–267) checks `current_player_id IS NOT NULL` and `v_ap.status = 'IN_AUCTION'`, but never checks `v_state.auction_status`. A paused room could be settled via timer expiry without `p_host_token`.
- **Correction Made:** Added status validation in `settle_player_atomic`: host-authenticated settlement requires `v_state.auction_status IN ('LIVE', 'PAUSED')`; automatic timer-expiry settlement (no `p_host_token`) requires `v_state.auction_status = 'LIVE'`. Also added an explicit duplicate-purchase check in `team_players` before mutating `teams`.
- **Verification Method:** Static code inspection of `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql`.
- **Remaining Risks:** Live concurrent execution not yet tested (database is empty awaiting migration approval).

### Issue 4 — Inconsistent Lock Ordering Across Atomic RPCs (AB-BA Deadlock Risk)
- **Severity:** **High**
- **Original Problem:** `place_bid_atomic` locked `teams` before `auction_players`, whereas `settle_player_atomic` locked `auction_players` before `teams`. Under concurrent bid + settlement at timer expiry, two transactions can deadlock.
- **Correction Made:** Standardized lock acquisition order in `place_bid_atomic` to `auction_rooms` → `auction_state` → `auction_players` → `teams`, matching `settle_player_atomic`.
- **Verification Method:** Static inspection of `SELECT ... FOR UPDATE` order across all 3 atomic RPCs.
- **Remaining Risks:** None for bid/settle contention; `reverse_purchase_atomic` only runs post-settlement on completed purchases.

### Issue 5 — Missing Foreign Keys & `CHECK` Constraints
- **Severity:** **Medium**
- **Original Problem:** `auction_rooms.current_player_id` lacked a foreign key to `players(id)`; `teams.owner_participant_id` lacked a foreign key to `room_participants(id)`; numeric/count columns on `auction_rooms`, `teams`, `auction_players`, `auction_state`, and `existing_squad_players` lacked non-negative/range `CHECK` constraints.
- **Correction Made:** Reordered `players` creation before `auction_rooms` so `auction_rooms.current_player_id` has `REFERENCES public.players(id) ON DELETE SET NULL`; added deferred `fk_teams_owner_participant` constraint on `teams(owner_participant_id)`; added non-negative/range `CHECK` constraints on `auction_rooms`, `teams`, `auction_players`, `auction_state`, and `existing_squad_players`.
- **Verification Method:** Static table-creation dependency check (`13/13` tables ordered cleanly) and `VERIFY_SUPABASE_SETUP_FIXED.sql` FK/constraint queries.
- **Remaining Risks:** None.

### Issue 6 — Missing Foreign-Key & RLS Lookup Indexes
- **Severity:** **Medium**
- **Original Problem:** `room_participants(room_id, user_id)` (used by `is_room_member()` on every RLS check) and several FKs (`auction_rooms.host_user_id`, `room_participants.team_id`, `teams.owner_participant_id`, `existing_squad_players(room_id, team_id)`, `bids.team_id`, `bids.participant_id`, `team_players(room_id, team_id)`, `team_players.player_id`) were unindexed.
- **Correction Made:** Added `9` `CREATE INDEX IF NOT EXISTS` definitions covering all FKs and hot RLS/room lookups.
- **Verification Method:** Static inspection + `pg_indexes` query in `VERIFY_SUPABASE_SETUP_FIXED.sql`.
- **Remaining Risks:** Minor write overhead on inserts, negligible at auction scale.

### Issue 7 — `public.rls_auto_enable()` Security Advisor Warnings on Live Project
- **Severity:** **Medium**
- **Original Problem:** Live `get_advisors(type: "security")` on `ramojovrlzbuwpgbdeqw` flagged `public.rls_auto_enable()` (`SECURITY DEFINER`) as executable by `anon` and `authenticated` (`lint=0028`, `lint=0029`).
- **Correction Made:** Added an idempotent `DO $$` block in `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql` to `REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated` if present.
- **Verification Method:** Live `get_advisors` detected the warnings; fix will be verified via `get_advisors` after user approves running the migration.
- **Remaining Risks:** Only cleared after live execution.

### Issue 8 — Unnecessary `DROP`/`CREATE` Churn in `ALL_IN_ONE_SUPABASE_SETUP.sql`
- **Severity:** **Medium**
- **Original Problem:** Concatenating `001`..`004` verbatim created insecure RPCs in `001` only to drop and replace them in `004`.
- **Correction Made:** Consolidated into a clean, single-pass `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql` with dependency-ordered tables, indexes, RLS, 184 seed rows, hardened RPCs, and Realtime publication.
- **Verification Method:** Static validation script (`1070` lines, `10` balanced `$$` blocks).
- **Remaining Risks:** Individual `001`–`004` files remain unchanged as historical reference unless you want them updated separately.

### Issue 9 — Incomplete Verification in `VERIFY_SUPABASE_SETUP.sql`
- **Severity:** **Low**
- **Original Problem:** `VERIFY_SUPABASE_SETUP.sql` did not verify RLS policy roles, `SECURITY DEFINER` `search_path`, `REVOKE`/`GRANT` privileges, foreign keys, `CHECK` constraints, or indexes.
- **Correction Made:** Created `VERIFY_SUPABASE_SETUP_FIXED.sql` covering all 9 verification categories.
- **Verification Method:** Static review of all 9 read-only queries.
- **Remaining Risks:** None (read-only script).

---

## 3. Verification Summary (Static vs. Live)

| Check | Performed? | Result |
| :--- | :--- | :--- |
| Live `ramojovrlzbuwpgbdeqw` inspection (`list_tables`, `list_migrations`, `list_extensions`, `execute_sql`, `get_advisors`, `get_issues`) | **Executed Live (Read-Only)** | Confirmed empty DB (`0` tables, `0` migrations, `2` `rls_auto_enable` security warnings) |
| Seed data vs. `ipl_2027_retained_squads.json` | **Executed Locally (Static)** | Exact match: `184` players, `55` overseas, `14` traded |
| Dependency order, RLS, `search_path`, `REVOKE/GRANT`, `$$` balance on `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql` | **Executed Locally (Static)** | All assertions passed (`13/13` tables, `15` policies, `5` functions) |
| Executing `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql` on `ramojovrlzbuwpgbdeqw` | **NOT Executed (Pending Approval)** | Awaiting your explicit approval |
