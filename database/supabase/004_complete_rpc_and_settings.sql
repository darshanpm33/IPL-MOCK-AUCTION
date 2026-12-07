-- =============================================================================
-- 004_complete_rpc_and_settings.sql
-- Hardened auction_settings constraints + production-grade atomic RPCs
-- All SECURITY DEFINER functions use fixed search_path and service_role-only EXECUTE
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.auction_settings (
  room_id UUID PRIMARY KEY REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  starting_timer_sec INTEGER NOT NULL DEFAULT 30,
  timer_reset_rule TEXT NOT NULL DEFAULT 'RESET_FULL',
  timer_extend_sec INTEGER NOT NULL DEFAULT 10,
  min_bid_increment_lakhs INTEGER NOT NULL DEFAULT 20,
  increment_mode TEXT NOT NULL DEFAULT 'IPL_SLABS',
  presentation_order TEXT NOT NULL DEFAULT 'SET_ORDER',
  max_squad_size INTEGER NOT NULL DEFAULT 25,
  max_overseas INTEGER NOT NULL DEFAULT 8,
  auto_advance_sec INTEGER NOT NULL DEFAULT 4,
  custom_rules_note TEXT NOT NULL DEFAULT ''
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_starting_timer') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_starting_timer CHECK (starting_timer_sec BETWEEN 5 AND 180);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_reset_rule') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_reset_rule CHECK (timer_reset_rule IN ('RESET_FULL', 'EXTEND_BY_X', 'FIXED_NO_RESET'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_extend_sec') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_extend_sec CHECK (timer_extend_sec BETWEEN 3 AND 60);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_min_inc') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_min_inc CHECK (min_bid_increment_lakhs >= 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_inc_mode') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_inc_mode CHECK (increment_mode IN ('FIXED', 'IPL_SLABS'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_pres_order') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_pres_order CHECK (presentation_order IN ('SET_ORDER', 'BASE_PRICE_DESC', 'RANDOM', 'MANUAL'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_max_squad') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_max_squad CHECK (max_squad_size BETWEEN 18 AND 35);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_max_overseas') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_max_overseas CHECK (max_overseas BETWEEN 1 AND 12);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settings_auto_advance') THEN
    ALTER TABLE public.auction_settings ADD CONSTRAINT chk_settings_auto_advance CHECK (auto_advance_sec BETWEEN 0 AND 30);
  END IF;
END $$;

ALTER TABLE public.auction_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS settings_member_read ON public.auction_settings;
CREATE POLICY settings_member_read ON public.auction_settings
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

-- Drop any legacy overloaded signatures from 001 so only hardened RPC signatures exist
DROP FUNCTION IF EXISTS public.place_bid_atomic(UUID, UUID, INTEGER);
DROP FUNCTION IF EXISTS public.settle_player_atomic(UUID, TEXT);
DROP FUNCTION IF EXISTS public.reverse_purchase_atomic(UUID, UUID, TEXT);

-- =============================================================================
-- 1. ATOMIC BIDDING RPC (Honors auction_settings, row locks, strict token check)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.place_bid_atomic(
  p_room_id UUID,
  p_participant_id UUID,
  p_requested_amount INTEGER DEFAULT NULL,
  p_participant_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room public.auction_rooms%ROWTYPE;
  v_settings public.auction_settings%ROWTYPE;
  v_state public.auction_state%ROWTYPE;
  v_part public.room_participants%ROWTYPE;
  v_team public.teams%ROWTYPE;
  v_player public.players%ROWTYPE;
  v_ap public.auction_players%ROWTYPE;
  v_min_bid INTEGER;
  v_increment INTEGER;
  v_bid_amount INTEGER;
  v_avail_slots INTEGER;
  v_avail_os INTEGER;
  v_start_sec INTEGER;
  v_extend_sec INTEGER;
  v_reset_rule TEXT;
  v_inc_mode TEXT;
  v_fixed_inc INTEGER;
  v_new_timer TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_room FROM public.auction_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auction room not found.';
  END IF;

  SELECT * INTO v_settings FROM public.auction_settings WHERE room_id = p_room_id;

  SELECT * INTO v_state FROM public.auction_state WHERE room_id = p_room_id FOR UPDATE;
  IF v_state.auction_status <> 'LIVE' THEN
    RAISE EXCEPTION 'Auction is not LIVE.';
  END IF;
  IF v_state.current_player_id IS NULL THEN
    RAISE EXCEPTION 'No player currently on the block.';
  END IF;
  IF v_state.timer_end_at IS NOT NULL AND NOW() > v_state.timer_end_at THEN
    RAISE EXCEPTION 'Bidding timer has expired.';
  END IF;

  SELECT * INTO v_part FROM public.room_participants
    WHERE id = p_participant_id AND room_id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Participant not found in this room.';
  END IF;
  IF COALESCE(TRIM(p_participant_token), '') = '' OR v_part.participant_token <> p_participant_token THEN
    RAISE EXCEPTION 'Unauthorized participant token.';
  END IF;
  IF v_part.team_id IS NULL THEN
    RAISE EXCEPTION 'Participant does not own a team in this room.';
  END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = v_part.team_id AND room_id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_team.owner_participant_id IS DISTINCT FROM v_part.id THEN
    RAISE EXCEPTION 'Participant is not the authorized owner of this team.';
  END IF;

  IF v_state.highest_bidder_team_id = v_team.id THEN
    RAISE EXCEPTION 'Your team already holds the highest bid.';
  END IF;

  SELECT * INTO v_player FROM public.players WHERE id = v_state.current_player_id;
  SELECT * INTO v_ap FROM public.auction_players
    WHERE room_id = p_room_id AND player_id = v_state.current_player_id FOR UPDATE;
  IF NOT FOUND OR v_ap.status <> 'IN_AUCTION' THEN
    RAISE EXCEPTION 'Player is not currently in auction.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.team_players
    WHERE room_id = p_room_id AND player_id = v_player.id AND is_reversed = FALSE
  ) THEN
    RAISE EXCEPTION 'Player already purchased in this room.';
  END IF;

  v_avail_slots := v_team.max_squad_size - v_team.existing_squad_count - v_team.purchased_count;
  IF v_avail_slots <= 0 THEN
    RAISE EXCEPTION 'No squad slots remaining for %.', v_team.team_code;
  END IF;

  IF v_player.is_overseas THEN
    v_avail_os := v_team.max_overseas - v_team.existing_overseas_count - v_team.purchased_overseas_count;
    IF v_avail_os <= 0 THEN
      RAISE EXCEPTION 'Overseas player limit reached for %.', v_team.team_code;
    END IF;
  END IF;

  v_inc_mode := COALESCE(v_settings.increment_mode, 'IPL_SLABS');
  v_fixed_inc := GREATEST(5, COALESCE(v_settings.min_bid_increment_lakhs, v_room.bid_increment, 20));

  IF v_state.highest_bidder_team_id IS NULL THEN
    v_min_bid := v_player.base_price;
  ELSE
    IF v_inc_mode = 'FIXED' THEN
      v_increment := v_fixed_inc;
    ELSE
      IF v_state.highest_bid < 100 THEN v_increment := 5;
      ELSIF v_state.highest_bid < 200 THEN v_increment := 10;
      ELSIF v_state.highest_bid < 500 THEN v_increment := 20;
      ELSE v_increment := 25;
      END IF;
    END IF;
    v_min_bid := v_state.highest_bid + v_increment;
  END IF;

  v_bid_amount := COALESCE(p_requested_amount, v_min_bid);
  IF v_bid_amount < v_min_bid THEN
    RAISE EXCEPTION 'Bid amount % is below minimum required bid %.', v_bid_amount, v_min_bid;
  END IF;
  IF v_team.remaining_purse < v_bid_amount THEN
    RAISE EXCEPTION 'Insufficient purse for %.', v_team.team_code;
  END IF;

  INSERT INTO public.bids (room_id, player_id, team_id, participant_id, bid_amount)
  VALUES (p_room_id, v_player.id, v_team.id, v_part.id, v_bid_amount);

  v_start_sec := COALESCE(v_settings.starting_timer_sec, v_room.auction_timer_seconds, 30);
  v_extend_sec := COALESCE(v_settings.timer_extend_sec, 10);
  v_reset_rule := COALESCE(v_settings.timer_reset_rule, 'RESET_FULL');

  IF v_reset_rule = 'RESET_FULL' THEN
    v_new_timer := NOW() + make_interval(secs => v_start_sec);
  ELSIF v_reset_rule = 'EXTEND_BY_X' THEN
    v_new_timer := GREATEST(COALESCE(v_state.timer_end_at, NOW()), NOW() + make_interval(secs => v_extend_sec));
  ELSE
    v_new_timer := v_state.timer_end_at;
  END IF;

  UPDATE public.auction_players
  SET current_bid = v_bid_amount, highest_bidder_team_id = v_team.id
  WHERE id = v_ap.id;

  UPDATE public.auction_state
  SET highest_bid = v_bid_amount,
      highest_bidder_team_id = v_team.id,
      timer_end_at = v_new_timer,
      updated_at = NOW()
  WHERE room_id = p_room_id;

  INSERT INTO public.auction_history (room_id, player_id, team_id, action, amount, details)
  VALUES (p_room_id, v_player.id, v_team.id, 'BID_PLACED', v_bid_amount, v_team.team_code || ' bid ' || v_bid_amount || 'L');

  RETURN jsonb_build_object('ok', TRUE, 'bid_amount', v_bid_amount, 'team_code', v_team.team_code, 'timer_end_at', v_new_timer);
END;
$$;

-- =============================================================================
-- 2. ATOMIC SETTLEMENT RPC (Enforces host auth, purse, squad & overseas limits)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.settle_player_atomic(
  p_room_id UUID,
  p_force_outcome TEXT DEFAULT NULL,
  p_host_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room public.auction_rooms%ROWTYPE;
  v_state public.auction_state%ROWTYPE;
  v_player public.players%ROWTYPE;
  v_ap public.auction_players%ROWTYPE;
  v_team public.teams%ROWTYPE;
  v_outcome TEXT;
  v_last_result JSONB;
  v_avail_slots INTEGER;
  v_avail_os INTEGER;
  v_price INTEGER := 0;
  v_team_code TEXT := NULL;
  v_team_name TEXT := NULL;
BEGIN
  SELECT * INTO v_room FROM public.auction_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auction room not found.';
  END IF;

  SELECT * INTO v_state FROM public.auction_state WHERE room_id = p_room_id FOR UPDATE;
  IF v_state.current_player_id IS NULL THEN
    RAISE EXCEPTION 'No active player to settle.';
  END IF;

  -- Require valid host_token unless this is an automatic timer-expiry settlement
  IF COALESCE(TRIM(p_host_token), '') <> '' THEN
    IF v_room.host_token <> p_host_token THEN
      RAISE EXCEPTION 'Unauthorized: Only the auction host can settle a player.';
    END IF;
  ELSE
    IF p_force_outcome IS NOT NULL OR v_state.timer_end_at IS NULL OR NOW() < v_state.timer_end_at THEN
      RAISE EXCEPTION 'Unauthorized: Host token is required for manual settlement.';
    END IF;
  END IF;

  SELECT * INTO v_player FROM public.players WHERE id = v_state.current_player_id;
  SELECT * INTO v_ap FROM public.auction_players
    WHERE room_id = p_room_id AND player_id = v_state.current_player_id FOR UPDATE;
  IF NOT FOUND OR v_ap.status <> 'IN_AUCTION' THEN
    RAISE EXCEPTION 'Player already settled.';
  END IF;

  IF p_force_outcome = 'SKIPPED' THEN
    v_outcome := 'SKIPPED';
    UPDATE public.auction_players SET status = 'SKIPPED' WHERE id = v_ap.id;
    INSERT INTO public.auction_history (room_id, player_id, action, amount, details)
    VALUES (p_room_id, v_player.id, 'PLAYER_SKIPPED', 0, v_player.player_name || ' skipped');

  ELSIF p_force_outcome IS DISTINCT FROM 'UNSOLD' AND v_state.highest_bidder_team_id IS NOT NULL THEN
    v_outcome := 'SOLD';
    SELECT * INTO v_team FROM public.teams WHERE id = v_state.highest_bidder_team_id FOR UPDATE;
    IF v_team.remaining_purse < v_state.highest_bid THEN
      RAISE EXCEPTION 'Winning team has insufficient purse.';
    END IF;

    v_avail_slots := v_team.max_squad_size - v_team.existing_squad_count - v_team.purchased_count;
    IF v_avail_slots <= 0 THEN
      RAISE EXCEPTION 'Winning team has no squad slots remaining.';
    END IF;

    IF v_player.is_overseas THEN
      v_avail_os := v_team.max_overseas - v_team.existing_overseas_count - v_team.purchased_overseas_count;
      IF v_avail_os <= 0 THEN
        RAISE EXCEPTION 'Winning team has reached overseas player limit.';
      END IF;
    END IF;

    v_price := v_state.highest_bid;
    v_team_code := v_team.team_code;
    v_team_name := v_team.team_name;

    UPDATE public.teams
    SET remaining_purse = remaining_purse - v_price,
        total_spent = total_spent + v_price,
        purchased_count = purchased_count + 1,
        purchased_overseas_count = purchased_overseas_count + CASE WHEN v_player.is_overseas THEN 1 ELSE 0 END
    WHERE id = v_team.id;

    UPDATE public.auction_players
    SET status = 'SOLD', sold_price = v_price, sold_team_id = v_team.id
    WHERE id = v_ap.id;

    INSERT INTO public.team_players (room_id, team_id, player_id, purchase_price, acquisition_type, status)
    VALUES (p_room_id, v_team.id, v_player.id, v_price, 'AUCTION', 'SOLD');

    INSERT INTO public.auction_history (room_id, player_id, team_id, action, amount, details)
    VALUES (p_room_id, v_player.id, v_team.id, 'PLAYER_SOLD', v_price, v_player.player_name || ' sold to ' || v_team.team_code);

  ELSE
    IF p_force_outcome = 'SOLD' AND v_state.highest_bidder_team_id IS NULL THEN
      RAISE EXCEPTION 'Cannot mark SOLD when no bids have been placed.';
    END IF;
    v_outcome := 'UNSOLD';
    UPDATE public.auction_players SET status = 'UNSOLD' WHERE id = v_ap.id;
    INSERT INTO public.auction_history (room_id, player_id, action, amount, details)
    VALUES (p_room_id, v_player.id, 'PLAYER_UNSOLD', 0, v_player.player_name || ' unsold');
  END IF;

  v_last_result := jsonb_build_object(
    'type', v_outcome,
    'player_id', v_player.id,
    'player_name', v_player.player_name,
    'team_code', v_team_code,
    'team_name', v_team_name,
    'participant_name', NULL,
    'price_lakhs', v_price,
    'timestamp', FLOOR(EXTRACT(EPOCH FROM NOW()) * 1000)
  );

  UPDATE public.auction_rooms
  SET current_player_id = NULL
  WHERE id = p_room_id;

  UPDATE public.auction_state
  SET current_player_id = NULL,
      highest_bid = 0,
      highest_bidder_team_id = NULL,
      timer_end_at = NULL,
      timer_remaining_ms = NULL,
      last_result_json = v_last_result,
      updated_at = NOW()
  WHERE room_id = p_room_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'outcome', v_outcome,
    'player_id', v_player.id,
    'player_name', v_player.player_name,
    'team_code', v_team_code,
    'team_name', v_team_name,
    'price_lakhs', v_price
  );
END;
$$;

-- =============================================================================
-- 3. ATOMIC PURCHASE REVERSAL RPC (Preserves bids, verifies host & AUCTION type)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.reverse_purchase_atomic(
  p_room_id UUID,
  p_purchase_id UUID,
  p_reason TEXT,
  p_host_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room public.auction_rooms%ROWTYPE;
  v_pu public.team_players%ROWTYPE;
  v_player public.players%ROWTYPE;
  v_team public.teams%ROWTYPE;
  v_last_result JSONB;
BEGIN
  IF COALESCE(TRIM(p_reason), '') = '' THEN
    RAISE EXCEPTION 'A reversal reason is required.';
  END IF;

  SELECT * INTO v_room FROM public.auction_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auction room not found.';
  END IF;
  IF COALESCE(TRIM(p_host_token), '') = '' OR v_room.host_token <> p_host_token THEN
    RAISE EXCEPTION 'Unauthorized: Only the auction host can reverse a purchase.';
  END IF;

  SELECT * INTO v_pu FROM public.team_players
    WHERE id = p_purchase_id AND room_id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase record not found.';
  END IF;
  IF v_pu.acquisition_type <> 'AUCTION' THEN
    RAISE EXCEPTION 'Cannot reverse a % player using auction purchase reversal.', v_pu.acquisition_type;
  END IF;
  IF v_pu.is_reversed THEN
    RAISE EXCEPTION 'This purchase has already been reversed.';
  END IF;

  SELECT * INTO v_player FROM public.players WHERE id = v_pu.player_id;
  SELECT * INTO v_team FROM public.teams WHERE id = v_pu.team_id FOR UPDATE;

  UPDATE public.team_players
  SET is_reversed = TRUE,
      status = 'REVERSED',
      reversal_reason = TRIM(p_reason),
      reversed_at = NOW()
  WHERE id = v_pu.id;

  UPDATE public.teams
  SET remaining_purse = remaining_purse + v_pu.purchase_price,
      total_spent = GREATEST(0, total_spent - v_pu.purchase_price),
      purchased_count = GREATEST(0, purchased_count - 1),
      purchased_overseas_count = GREATEST(0, purchased_overseas_count - CASE WHEN v_player.is_overseas THEN 1 ELSE 0 END)
  WHERE id = v_team.id;

  UPDATE public.auction_players
  SET status = 'APPROVED', sold_price = NULL, sold_team_id = NULL, current_bid = 0, highest_bidder_team_id = NULL
  WHERE room_id = p_room_id AND player_id = v_pu.player_id;

  v_last_result := jsonb_build_object(
    'type', 'REVERSED',
    'player_id', v_player.id,
    'player_name', v_player.player_name,
    'team_code', v_team.team_code,
    'team_name', v_team.team_name,
    'participant_name', NULL,
    'price_lakhs', v_pu.purchase_price,
    'timestamp', FLOOR(EXTRACT(EPOCH FROM NOW()) * 1000)
  );

  UPDATE public.auction_state
  SET last_result_json = v_last_result,
      updated_at = NOW()
  WHERE room_id = p_room_id;

  -- Note: Historical bids in public.bids are intentionally preserved for audit integrity.
  INSERT INTO public.auction_history (room_id, player_id, team_id, action, amount, details)
  VALUES (p_room_id, v_pu.player_id, v_pu.team_id, 'RESULT_REVERSED', v_pu.purchase_price, 'Reversed: ' || TRIM(p_reason));

  RETURN jsonb_build_object('ok', TRUE, 'purchase_id', v_pu.id, 'team_code', v_team.team_code);
END;
$$;

-- =============================================================================
-- 4. LEAST-PRIVILEGE RPC PERMISSIONS (service_role only; revoke from PUBLIC/anon/auth)
-- =============================================================================
REVOKE ALL ON FUNCTION public.place_bid_atomic(UUID, UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_bid_atomic(UUID, UUID, INTEGER, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.settle_player_atomic(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_player_atomic(UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.reverse_purchase_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_purchase_atomic(UUID, UUID, TEXT, TEXT) TO service_role;
