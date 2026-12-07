# AUCTION X AI — Supabase Migration Guide

**Target Project:** `IPL MOCK AUCTION` (`ramojovrlzbuwpgbdeqw`)  
**Setup Script:** [ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql](file:///d:/AUCTION%20X%20AI/database/supabase/ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql)  
**Verification Script:** [VERIFY_SUPABASE_SETUP_FIXED.sql](file:///d:/AUCTION%20X%20AI/database/supabase/VERIFY_SUPABASE_SETUP_FIXED.sql)

---

## Pre-Migration Checklist
1. Confirm you are targeting **IPL MOCK AUCTION** (`ramojovrlzbuwpgbdeqw`) in the Supabase Dashboard.
2. No existing application tables exist on `ramojovrlzbuwpgbdeqw` (verified via `supabase-readonly` MCP).
3. `ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql` is idempotent (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `ON CONFLICT DO NOTHING`) and safe to re-run.

---

## Step 1 — Run the Fixed Setup Script
1. Open **Supabase Dashboard → Project `ramojovrlzbuwpgbdeqw` → SQL Editor → New Query**.
2. Copy the entire contents of [ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql](file:///d:/AUCTION%20X%20AI/database/supabase/ALL_IN_ONE_SUPABASE_SETUP_FIXED.sql) and paste it into the editor.
3. Click **Run** and confirm it completes without errors.

---

## Step 2 — Run the Fixed Verification Script
1. Open a **New Query** in the Supabase SQL Editor.
2. Copy and run [VERIFY_SUPABASE_SETUP_FIXED.sql](file:///d:/AUCTION%20X%20AI/database/supabase/VERIFY_SUPABASE_SETUP_FIXED.sql).
3. Confirm the expected outputs:
   - **13 tables** with `rls_enabled = true`
   - **15 RLS policies** all scoped `TO authenticated`
   - **5 `SECURITY DEFINER` functions** all with `search_path=public, pg_temp`
   - **`place_bid_atomic`, `settle_player_atomic`, `reverse_purchase_atomic`** granted only to `service_role` (not `anon` or `authenticated`)
   - **`total_retained_players = 184`** and **`total_overseas_players = 55`**
   - **8 tables** in `supabase_realtime`

---

## Step 3 — Post-Migration MCP Verification
After running Steps 1–2, ask Antigravity to re-run read-only MCP verification (`list_tables`, `execute_sql`, `get_advisors`) against `ramojovrlzbuwpgbdeqw` to confirm all 13 tables, 184 seed rows, and 0 security advisor warnings.
