# SUPABASE MIGRATION REPORT — AUCTION X AI

**Date:** 2026-12-03  
**Workspace:** `D:\AUCTION X AI`

---

## 1. Problems Discovered & Corrected

1. **Missing `search_path` on `SECURITY DEFINER` Functions:** `is_room_member`, `is_room_host`, `place_bid_atomic`, `settle_player_atomic`, and `reverse_purchase_atomic` lacked `SET search_path = public, pg_temp`. **Fixed** in `001_supabase_schema.sql` and `004_complete_rpc_and_settings.sql`.
2. **Overly Permissive Default RPC Grants:** PostgreSQL grants `EXECUTE` to `PUBLIC` (`anon`, `authenticated`) by default. **Fixed** in `004_complete_rpc_and_settings.sql` with `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated` and `GRANT EXECUTE ... TO service_role` so only the trusted backend can invoke atomic RPCs.
3. **`retained_squad_templates` Missing RLS:** Enabled RLS and added read policy in `002_ipl_2027_retained_squads.sql` plus `CHECK` constraints on `team_code` and `salary_lakhs > 0`.
4. **Participant Impersonation & Host Token Verification in RPCs:** Updated `place_bid_atomic` to accept & verify `p_participant_token` and `v_team.owner_participant_id = v_part.id`, and updated `settle_player_atomic` & `reverse_purchase_atomic` to verify `p_host_token` when supplied.
5. **`place_bid_atomic` Ignored `auction_settings`:** Updated `place_bid_atomic` to read `increment_mode` (`IPL_SLABS` vs `FIXED`), `min_bid_increment_lakhs`, `timer_reset_rule` (`RESET_FULL`, `EXTEND_BY_X`, `FIXED_NO_RESET`), and `timer_extend_sec`.
6. **`settle_player_atomic` Missing Slot/Overseas Checks & `last_result_json` Sync:** Added `max_squad_size` and `max_overseas` validation on `SOLD`, synced `auction_rooms.current_player_id = NULL`, populated `auction_state.last_result_json`, and returned full settlement metadata.
7. **`reverse_purchase_atomic` Preserves Bid History & Blocks Non-Auction Reversals:** Enforced `acquisition_type = 'AUCTION'`, updated `status = 'REVERSED'`, preserved `public.bids` audit history, and updated `last_result_json`.
8. **Realtime Publication Rerun Bug:** Wrapped each `ALTER PUBLICATION supabase_realtime ADD TABLE ...` individually in `001_supabase_schema.sql` so already-added tables never block remaining tables.
9. **Missing `CHECK` Constraints on `auction_settings` & `team_players`:** Added idempotent `DO $$ ... END $$` constraint blocks in `003` and `004` + backfill of `status = 'REVERSED'`.

---

## 2. Database Architecture & Security (RLS + Guest-Participant Model)

- **13 Tables:** `users`, `auction_rooms`, `room_participants`, `teams`, `players`, `auction_players`, `existing_squad_players`, `bids`, `team_players`, `auction_history`, `auction_state`, `auction_settings`, `retained_squad_templates`.
- **Integer Lakhs:** All monetary values (`initial_purse`, `remaining_purse`, `total_spent`, `base_price`, `bid_amount`, `purchase_price`, `salary_lakhs`) use integer Lakhs (`100 Lakhs = ₹1.00 Cr`).
- **Guest-Participant Authorization Model:** Participants join via 6-character room codes and receive server-generated `participant_token` / `host_token` secrets. Because guests do not require Supabase Auth accounts (`auth.uid()`), all writes and room reads go through the trusted Node/Express backend (`service_role`), which verifies `x-participant-token` / `x-host-token` and invokes `service_role`-restricted atomic RPCs. RLS protects direct `anon`/`authenticated` PostgREST access.

---

## 3. Migration Execution Order

Run in **Supabase Dashboard → SQL Editor** in this exact order (or paste `database/supabase/ALL_IN_ONE_SUPABASE_SETUP.sql`):

1. `database/supabase/001_supabase_schema.sql`
2. `database/supabase/002_ipl_2027_retained_squads.sql`
3. `database/supabase/003_squad_acquisition_fields.sql`
4. `database/supabase/004_complete_rpc_and_settings.sql`
5. `database/supabase/005_database_verification.sql` (read-only verification queries)

---

## 4. Required Environment Variables

- **`frontend/.env`:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL`
- **`backend/.env`:** `PORT=3001`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CORS_ORIGIN`, `NODE_ENV=production`

*(Never expose `SUPABASE_SERVICE_ROLE_KEY` in `frontend/` or commit `.env` files.)*

---

## 5. Verification & Test Results

- **Executed Locally:**
  - `npm run build`: Passed (`frontend` Vite build + `backend` `tsc --noEmit`).
  - `npm run migrate:dry-run`: Passed (`verified: true`, `warnings: []`).
  - `npm test`: Passed (`2` test files, `6/6` tests):
    - `tests/supabaseRepository.test.ts` (`2/2`): Tested `SupabaseAuctionService` against an **in-memory Supabase stub** (184 retained players, atomic bid/settle/reverse RPCs, duplicate reversal rejection, unauthorized participant rejection) + static SQL audit assertions.
    - `tests/auction.e2e.test.ts` (`4/4`): Tested full SQLite + Express + Socket.IO E2E flows, `401`/`403` GET auth, simultaneous SOLD protection, and squad/overseas limits.
- **Requires Live Supabase Project (Not Executed Remotely):**
  - Executing `001`–`005` against your live `IPL MOCK AUCTION` Supabase project and running `npm run migrate:supabase` require you to paste the SQL in Supabase SQL Editor and populate `backend/.env` + `frontend/.env`.
