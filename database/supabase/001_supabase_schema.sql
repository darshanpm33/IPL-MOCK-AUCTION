-- =============================================================================
-- AUCTION X AI — SUPABASE POSTGRESQL SCHEMA, RLS POLICIES, INDEXES & ATOMIC RPCs
-- Monetary values are stored as INTEGER Lakhs (100 Lakhs = 1.00 Crore INR)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. USERS
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL,
  email TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. AUCTION ROOMS
CREATE TABLE IF NOT EXISTS public.auction_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code TEXT UNIQUE NOT NULL,
  host_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  host_name TEXT NOT NULL DEFAULT '',
  host_token TEXT NOT NULL,
  room_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LOBBY' CHECK (status IN ('LOBBY', 'LIVE', 'PAUSED', 'COMPLETED')),
  pool_locked BOOLEAN NOT NULL DEFAULT FALSE,
  custom_participant_mode BOOLEAN NOT NULL DEFAULT FALSE,
  initial_purse INTEGER NOT NULL DEFAULT 10000,
  max_teams INTEGER NOT NULL DEFAULT 10,
  max_squad_size INTEGER NOT NULL DEFAULT 25,
  min_squad_size INTEGER NOT NULL DEFAULT 18,
  max_overseas_players INTEGER NOT NULL DEFAULT 8,
  bid_increment INTEGER NOT NULL DEFAULT 20,
  auction_timer_seconds INTEGER NOT NULL DEFAULT 30,
  current_player_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. TEAMS (Per-room isolated franchises)
CREATE TABLE IF NOT EXISTS public.teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  team_code TEXT NOT NULL,
  team_name TEXT NOT NULL,
  primary_color TEXT NOT NULL DEFAULT '#171717',
  secondary_color TEXT NOT NULL DEFAULT '#FFD700',
  initial_purse INTEGER NOT NULL,
  remaining_purse INTEGER NOT NULL CHECK (remaining_purse >= 0),
  total_spent INTEGER NOT NULL DEFAULT 0 CHECK (total_spent >= 0),
  existing_squad_count INTEGER NOT NULL DEFAULT 0,
  existing_overseas_count INTEGER NOT NULL DEFAULT 0,
  max_squad_size INTEGER NOT NULL DEFAULT 25,
  max_overseas INTEGER NOT NULL DEFAULT 8,
  purchased_count INTEGER NOT NULL DEFAULT 0,
  purchased_overseas_count INTEGER NOT NULL DEFAULT 0,
  owner_participant_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(room_id, team_code)
);

-- 4. ROOM PARTICIPANTS
CREATE TABLE IF NOT EXISTS public.room_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  participant_name TEXT NOT NULL,
  participant_token TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('HOST', 'PARTICIPANT')),
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  connection_status TEXT NOT NULL DEFAULT 'CONNECTED' CHECK (connection_status IN ('CONNECTED', 'DISCONNECTED')),
  UNIQUE(room_id, participant_name)
);

-- 5. PLAYERS (Master catalog, reusable across rooms)
CREATE TABLE IF NOT EXISTS public.players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_name TEXT NOT NULL,
  normalized_name TEXT UNIQUE NOT NULL,
  country TEXT NOT NULL DEFAULT 'India',
  category TEXT NOT NULL CHECK (category IN ('Batter', 'Bowler', 'All-rounder', 'Wicketkeeper')),
  base_price INTEGER NOT NULL CHECK (base_price > 0),
  is_overseas BOOLEAN NOT NULL DEFAULT FALSE,
  image_url TEXT NOT NULL DEFAULT '',
  stats_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. AUCTION PLAYERS (Room-isolated auction pool)
CREATE TABLE IF NOT EXISTS public.auction_players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  auction_set TEXT NOT NULL DEFAULT 'Pool 1',
  status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('PENDING', 'APPROVED', 'IN_AUCTION', 'SOLD', 'UNSOLD', 'SKIPPED')),
  current_bid INTEGER NOT NULL DEFAULT 0,
  highest_bidder_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  sold_price INTEGER,
  sold_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  auction_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE(room_id, player_id)
);

-- 7. EXISTING SQUAD PLAYERS (Category 1 — strictly separate from auction_players)
CREATE TABLE IF NOT EXISTS public.existing_squad_players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  player_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  is_overseas BOOLEAN NOT NULL DEFAULT FALSE,
  is_traded BOOLEAN NOT NULL DEFAULT FALSE,
  role TEXT NOT NULL DEFAULT '',
  nationality TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(room_id, normalized_name)
);

-- 8. BIDS (Immutable bid ledger)
CREATE TABLE IF NOT EXISTS public.bids (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.room_participants(id) ON DELETE CASCADE,
  bid_amount INTEGER NOT NULL CHECK (bid_amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(room_id, player_id, bid_amount)
);

-- 9. TEAM PLAYERS (Category 3 — purchased players; prevents duplicate purchase in same room)
CREATE TABLE IF NOT EXISTS public.team_players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  purchase_price INTEGER NOT NULL CHECK (purchase_price > 0),
  is_reversed BOOLEAN NOT NULL DEFAULT FALSE,
  reversal_reason TEXT,
  reversed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_team_players_unique_active
  ON public.team_players(room_id, player_id)
  WHERE is_reversed = FALSE;

-- 10. AUCTION HISTORY (Audit trail)
CREATE TABLE IF NOT EXISTS public.auction_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. AUCTION STATE (Authoritative live room state & timer)
CREATE TABLE IF NOT EXISTS public.auction_state (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID UNIQUE NOT NULL REFERENCES public.auction_rooms(id) ON DELETE CASCADE,
  current_player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
  auction_status TEXT NOT NULL DEFAULT 'LOBBY' CHECK (auction_status IN ('LOBBY', 'LIVE', 'PAUSED', 'COMPLETED')),
  highest_bid INTEGER NOT NULL DEFAULT 0,
  highest_bidder_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  timer_end_at TIMESTAMPTZ,
  timer_remaining_ms INTEGER,
  last_result_json JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- INDEXES
CREATE INDEX IF NOT EXISTS idx_rooms_code ON public.auction_rooms(room_code);
CREATE INDEX IF NOT EXISTS idx_participants_room ON public.room_participants(room_id);
CREATE INDEX IF NOT EXISTS idx_teams_room ON public.teams(room_id);
CREATE INDEX IF NOT EXISTS idx_auction_players_room_order ON public.auction_players(room_id, status, auction_order);
CREATE INDEX IF NOT EXISTS idx_bids_room_player ON public.bids(room_id, player_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_room ON public.auction_history(room_id, created_at DESC);

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- =============================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auction_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auction_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.existing_squad_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auction_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auction_state ENABLE ROW LEVEL SECURITY;

-- Helper function: checks if current authenticated user belongs to room_id
CREATE OR REPLACE FUNCTION public.is_room_member(target_room_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.room_participants rp
    WHERE rp.room_id = target_room_id
      AND rp.user_id = auth.uid()
  );
$$;

-- Helper function: checks if current authenticated user is HOST of room_id
CREATE OR REPLACE FUNCTION public.is_room_host(target_room_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.auction_rooms ar
    WHERE ar.id = target_room_id
      AND ar.host_user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_room_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_room_member(UUID) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.is_room_host(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_room_host(UUID) TO authenticated, service_role;

-- Users can read/update only their own profile
DROP POLICY IF EXISTS users_self_select ON public.users;
CREATE POLICY users_self_select ON public.users
  FOR SELECT USING (auth.uid() = id);
DROP POLICY IF EXISTS users_self_update ON public.users;
CREATE POLICY users_self_update ON public.users
  FOR UPDATE USING (auth.uid() = id);

-- Master players catalog is readable by authenticated users
DROP POLICY IF EXISTS players_read_all ON public.players;
CREATE POLICY players_read_all ON public.players
  FOR SELECT USING (auth.role() = 'authenticated');

-- Room-scoped read policies (guests cannot access private rooms without joining)
DROP POLICY IF EXISTS rooms_member_read ON public.auction_rooms;
CREATE POLICY rooms_member_read ON public.auction_rooms
  FOR SELECT USING (public.is_room_member(id) OR host_user_id = auth.uid());
DROP POLICY IF EXISTS rooms_host_write ON public.auction_rooms;
CREATE POLICY rooms_host_write ON public.auction_rooms
  FOR UPDATE USING (public.is_room_host(id));

DROP POLICY IF EXISTS participants_member_read ON public.room_participants;
CREATE POLICY participants_member_read ON public.room_participants
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

DROP POLICY IF EXISTS teams_member_read ON public.teams;
CREATE POLICY teams_member_read ON public.teams
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

DROP POLICY IF EXISTS auction_players_member_read ON public.auction_players;
CREATE POLICY auction_players_member_read ON public.auction_players
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

DROP POLICY IF EXISTS existing_squad_member_read ON public.existing_squad_players;
CREATE POLICY existing_squad_member_read ON public.existing_squad_players
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

DROP POLICY IF EXISTS bids_member_read ON public.bids;
CREATE POLICY bids_member_read ON public.bids
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

DROP POLICY IF EXISTS team_players_member_read ON public.team_players;
CREATE POLICY team_players_member_read ON public.team_players
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

DROP POLICY IF EXISTS history_member_read ON public.auction_history;
CREATE POLICY history_member_read ON public.auction_history
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

DROP POLICY IF EXISTS state_member_read ON public.auction_state;
CREATE POLICY state_member_read ON public.auction_state
  FOR SELECT USING (public.is_room_member(room_id) OR public.is_room_host(room_id));

-- =============================================================================
-- ATOMIC CONCURRENCY-SAFE POSTGRESQL RPCs (Row Locking via FOR UPDATE)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.place_bid_atomic(
  p_room_id UUID,
  p_participant_id UUID,
  p_requested_amount INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_room public.auction_rooms%ROWTYPE;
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
  v_new_timer TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_room FROM public.auction_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auction room not found.';
  END IF;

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
  IF NOT FOUND OR v_part.team_id IS NULL THEN
    RAISE EXCEPTION 'Participant does not own a team in this room.';
  END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = v_part.team_id AND room_id = p_room_id FOR UPDATE;
  IF v_state.highest_bidder_team_id = v_team.id THEN
    RAISE EXCEPTION 'Your team already holds the highest bid.';
  END IF;

  SELECT * INTO v_player FROM public.players WHERE id = v_state.current_player_id;
  SELECT * INTO v_ap FROM public.auction_players
    WHERE room_id = p_room_id AND player_id = v_state.current_player_id FOR UPDATE;
  IF v_ap.status <> 'IN_AUCTION' THEN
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

  IF v_state.highest_bidder_team_id IS NULL THEN
    v_min_bid := v_player.base_price;
  ELSE
    IF v_state.highest_bid < 100 THEN v_increment := 5;
    ELSIF v_state.highest_bid < 200 THEN v_increment := 10;
    ELSIF v_state.highest_bid < 500 THEN v_increment := 20;
    ELSE v_increment := 25;
    END IF;
    v_min_bid := v_state.highest_bid + GREATEST(v_increment, COALESCE(v_room.bid_increment, 5));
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

  v_new_timer := NOW() + make_interval(secs => v_room.auction_timer_seconds);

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

CREATE OR REPLACE FUNCTION public.settle_player_atomic(
  p_room_id UUID,
  p_force_outcome TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_state public.auction_state%ROWTYPE;
  v_player public.players%ROWTYPE;
  v_team public.teams%ROWTYPE;
  v_outcome TEXT;
BEGIN
  SELECT * INTO v_state FROM public.auction_state WHERE room_id = p_room_id FOR UPDATE;
  IF v_state.current_player_id IS NULL THEN
    RAISE EXCEPTION 'No active player to settle.';
  END IF;

  SELECT * INTO v_player FROM public.players WHERE id = v_state.current_player_id;

  IF p_force_outcome = 'SKIPPED' THEN
    v_outcome := 'SKIPPED';
    UPDATE public.auction_players SET status = 'SKIPPED'
      WHERE room_id = p_room_id AND player_id = v_player.id;
  ELSIF p_force_outcome IS DISTINCT FROM 'UNSOLD' AND v_state.highest_bidder_team_id IS NOT NULL THEN
    v_outcome := 'SOLD';
    SELECT * INTO v_team FROM public.teams WHERE id = v_state.highest_bidder_team_id FOR UPDATE;
    IF v_team.remaining_purse < v_state.highest_bid THEN
      RAISE EXCEPTION 'Winning team has insufficient purse.';
    END IF;

    UPDATE public.teams
    SET remaining_purse = remaining_purse - v_state.highest_bid,
        total_spent = total_spent + v_state.highest_bid,
        purchased_count = purchased_count + 1,
        purchased_overseas_count = purchased_overseas_count + CASE WHEN v_player.is_overseas THEN 1 ELSE 0 END
    WHERE id = v_team.id;

    UPDATE public.auction_players
    SET status = 'SOLD', sold_price = v_state.highest_bid, sold_team_id = v_team.id
    WHERE room_id = p_room_id AND player_id = v_player.id;

    INSERT INTO public.team_players (room_id, team_id, player_id, purchase_price)
    VALUES (p_room_id, v_team.id, v_player.id, v_state.highest_bid);

    INSERT INTO public.auction_history (room_id, player_id, team_id, action, amount, details)
    VALUES (p_room_id, v_player.id, v_team.id, 'PLAYER_SOLD', v_state.highest_bid, v_player.player_name || ' sold to ' || v_team.team_code);
  ELSE
    v_outcome := 'UNSOLD';
    UPDATE public.auction_players SET status = 'UNSOLD'
      WHERE room_id = p_room_id AND player_id = v_player.id;
    INSERT INTO public.auction_history (room_id, player_id, action, amount, details)
    VALUES (p_room_id, v_player.id, 'PLAYER_UNSOLD', 0, v_player.player_name || ' unsold');
  END IF;

  UPDATE public.auction_state
  SET current_player_id = NULL,
      highest_bid = 0,
      highest_bidder_team_id = NULL,
      timer_end_at = NULL,
      timer_remaining_ms = NULL,
      updated_at = NOW()
  WHERE room_id = p_room_id;

  RETURN jsonb_build_object('ok', TRUE, 'outcome', v_outcome, 'player_id', v_player.id);
END;
$$;

-- =============================================================================
-- SUPABASE REALTIME PUBLICATION (Each table wrapped independently for safe reruns)
-- =============================================================================
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'auction_rooms',
    'room_participants',
    'teams',
    'auction_players',
    'bids',
    'team_players',
    'auction_history',
    'auction_state'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;
