-- =============================================================================
-- SOURCE: database/supabase/001_supabase_schema.sql
-- =============================================================================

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


-- =============================================================================
-- SOURCE: database/supabase/002_ipl_2027_retained_squads.sql
-- =============================================================================

-- 002_ipl_2027_retained_squads.sql
-- Idempotent Supabase PostgreSQL seed for Official TATA IPL 2027 Retained Squads (184 players, 55 overseas)
-- Do not deduct retention salaries again; official remaining purses are already net of retentions.

ALTER TABLE public.existing_squad_players ADD COLUMN IF NOT EXISTS salary_lakhs INTEGER;
ALTER TABLE public.existing_squad_players ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'RETAINED';
ALTER TABLE public.existing_squad_players ALTER COLUMN role DROP NOT NULL;
ALTER TABLE public.existing_squad_players ALTER COLUMN role SET DEFAULT NULL;

CREATE TABLE IF NOT EXISTS public.retained_squad_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_code TEXT NOT NULL CHECK (team_code IN ('CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH')),
  player_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  salary_lakhs INTEGER NOT NULL CHECK (salary_lakhs > 0),
  is_overseas BOOLEAN NOT NULL DEFAULT FALSE,
  is_traded BOOLEAN NOT NULL DEFAULT FALSE,
  role TEXT DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'RETAINED',
  UNIQUE(team_code, normalized_name)
);

ALTER TABLE public.retained_squad_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retained_templates_read_auth ON public.retained_squad_templates;
CREATE POLICY retained_templates_read_auth ON public.retained_squad_templates
  FOR SELECT USING (auth.role() = 'authenticated');

INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Akeal Hosein', 'akeal hosein', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Anshul Kamboj', 'anshul kamboj', 340, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Ayush Mhatre', 'ayush mhatre', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Dewald Brevis', 'dewald brevis', 220, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Gurjapneet Singh', 'gurjapneet singh', 220, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Jack Edwards', 'jack edwards', 300, TRUE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Jamie Overton', 'jamie overton', 150, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Kartik Sharma', 'kartik sharma', 1420, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Liam Livingstone', 'liam livingstone', 600, TRUE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Mukesh Choudhary', 'mukesh choudhary', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Noor Ahmad', 'noor ahmad', 1000, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Rahul Chahar', 'rahul chahar', 520, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Ramakrishna Ghosh', 'ramakrishna ghosh', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Ruturaj Gaikwad', 'ruturaj gaikwad', 1800, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Sanju Samson', 'sanju samson', 1800, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Sarfaraz Khan', 'sarfaraz khan', 75, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Shivam Dube', 'shivam dube', 1200, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Shreyas Gopal', 'shreyas gopal', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('CSK', 'Urvil Patel', 'urvil patel', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Ashutosh Sharma', 'ashutosh sharma', 380, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Auqib Dar', 'auqib dar', 840, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Axar Patel', 'axar patel', 1650, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'David Miller', 'david miller', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'KL Rahul', 'kl rahul', 1400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Kyle Jamieson', 'kyle jamieson', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Lungisani Ngidi', 'lungisani ngidi', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Madhav Tiwari', 'madhav tiwari', 40, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Mukesh Kumar', 'mukesh kumar', 800, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Prithvi Shaw', 'prithvi shaw', 75, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Rishabh Pant', 'rishabh pant', 1500, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Sameer Rizvi', 'sameer rizvi', 95, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Tripurana Vijay', 'tripurana vijay', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Tristan Stubbs', 'tristan stubbs', 1000, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Vipraj Nigam', 'vipraj nigam', 50, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('DC', 'Zeeshan Ansari', 'zeeshan ansari', 40, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Anuj Rawat', 'anuj rawat', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Ashok Sharma', 'ashok sharma', 90, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Glenn Phillips', 'glenn phillips', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Gurnoor Singh Brar', 'gurnoor singh brar', 130, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Harshal Patel', 'harshal patel', 400, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Jason Holder', 'jason holder', 700, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Jayant Yadav', 'jayant yadav', 75, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Jos Buttler', 'jos buttler', 1575, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Kagiso Rabada', 'kagiso rabada', 1075, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Kumar Kushagra', 'kumar kushagra', 65, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Manav Suthar', 'manav suthar', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Mohammad Siraj', 'mohammad siraj', 1225, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Mohd. Arshad Khan', 'mohd. arshad khan', 130, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Nishant Sindhu', 'nishant sindhu', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Prasidh Krishna', 'prasidh krishna', 950, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'R. Sai Kishore', 'r. sai kishore', 200, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Rahul Tewatia', 'rahul tewatia', 400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Rashid Khan', 'rashid khan', 1800, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Sai Sudharsan', 'sai sudharsan', 850, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Shubman Gill', 'shubman gill', 1650, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Tom Banton', 'tom banton', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('GT', 'Washington Sundar', 'washington sundar', 320, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Angkrish Raghuvanshi', 'angkrish raghuvanshi', 300, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Anukul Roy', 'anukul roy', 40, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Cameron Green', 'cameron green', 2520, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Finn Allen', 'finn allen', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Harshit Rana', 'harshit rana', 400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Kartik Tyagi', 'kartik tyagi', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Manish Pandey', 'manish pandey', 75, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Prashant Solanki', 'prashant solanki', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Ramandeep Singh', 'ramandeep singh', 400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Rinku Singh', 'rinku singh', 1300, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Rovman Powell', 'rovman powell', 150, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Sarthak Ranjan', 'sarthak ranjan', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Saurabh Dubey', 'saurabh dubey', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Sunil Narine', 'sunil narine', 1200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Tim Seifert', 'tim seifert', 150, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Vaibhav Arora', 'vaibhav arora', 180, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('KKR', 'Varun Chakaravarthy', 'varun chakaravarthy', 1200, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Abdul Samad', 'abdul samad', 420, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Aiden Markram', 'aiden markram', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Akash Singh', 'akash singh', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Akshat Raghuwanshi', 'akshat raghuwanshi', 220, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Arjun Tendulkar', 'arjun tendulkar', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Arshin Kulkarni', 'arshin kulkarni', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Ayush Badoni', 'ayush badoni', 400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Digvesh Rathi', 'digvesh rathi', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Josh Inglis', 'josh inglis', 860, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Kuldeep Yadav', 'kuldeep yadav', 1325, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Mayank Yadav', 'mayank yadav', 1100, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Mitchell Marsh', 'mitchell marsh', 340, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Mohsin Khan', 'mohsin khan', 400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Mukul Choudhary', 'mukul choudhary', 260, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Nicholas Pooran', 'nicholas pooran', 2100, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Prince Yadav', 'prince yadav', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Sam Curran', 'sam curran', 240, TRUE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('LSG', 'Shahbaz Ahmed', 'shahbaz ahmed', 240, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Arshdeep Singh', 'arshdeep singh', 1800, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Ashwani Kumar', 'ashwani kumar', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Corbin Bosch', 'corbin bosch', 75, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Jasprit Bumrah', 'jasprit bumrah', 1800, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Mitchell Santner', 'mitchell santner', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Naman Dhir', 'naman dhir', 525, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Quinton de Kock', 'quinton de kock', 100, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Raghu Sharma', 'raghu sharma', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Raj Angad Bawa', 'raj angad bawa', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Rohit Sharma', 'rohit sharma', 1630, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Ryan Rickelton', 'ryan rickelton', 100, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Shardul Thakur', 'shardul thakur', 200, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Sherfane Rutherford', 'sherfane rutherford', 260, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Suryakumar Yadav', 'suryakumar yadav', 1635, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Tilak Varma', 'tilak varma', 800, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('MI', 'Will Jacks', 'will jacks', 525, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Azmatullah Omarzai', 'azmatullah omarzai', 240, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Ben Dwarshuis', 'ben dwarshuis', 440, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Cooper Connolly', 'cooper connolly', 300, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Hardik Pandya', 'hardik pandya', 1800, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Harnoor Pannu', 'harnoor pannu', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Harpreet Brar', 'harpreet brar', 150, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Marco Jansen', 'marco jansen', 700, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Marcus Stoinis', 'marcus stoinis', 1100, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Musheer Khan', 'musheer khan', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Prabhsimran Singh', 'prabhsimran singh', 400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Priyansh Arya', 'priyansh arya', 380, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Shashank Singh', 'shashank singh', 550, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Shreyas Iyer', 'shreyas iyer', 2675, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Suryansh Shedge', 'suryansh shedge', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Vishnu Vinod', 'vishnu vinod', 95, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Vyshak Vijaykumar', 'vyshak vijaykumar', 180, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Xavier Bartlett', 'xavier bartlett', 80, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Yash Thakur', 'yash thakur', 160, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('PBKS', 'Yuzvendra Chahal', 'yuzvendra chahal', 1800, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Aman Rao Perala', 'aman rao perala', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Brijesh Sharma', 'brijesh sharma', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Dasun Shanaka', 'dasun shanaka', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Dhruv Jurel', 'dhruv jurel', 1400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Donovan Ferreira', 'donovan ferreira', 100, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Jofra Archer', 'jofra archer', 1250, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Lhuan-dre Pretorius', 'lhuan-dre pretorius', 30, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Manimaran Siddharth', 'manimaran siddharth', 75, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Mohammed Shami', 'mohammed shami', 800, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Nandre Burger', 'nandre burger', 350, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Ravi Bishnoi', 'ravi bishnoi', 720, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Ravindra Jadeja', 'ravindra jadeja', 1400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Riyan Parag', 'riyan parag', 1400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Sandeep Sharma', 'sandeep sharma', 400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Shubham Dubey', 'shubham dubey', 80, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Sushant Mishra', 'sushant mishra', 90, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Vaibhav Sooryavanshi', 'vaibhav sooryavanshi', 110, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Yash Raj Punja', 'yash raj punja', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RR', 'Yashasvi Jaiswal', 'yashasvi jaiswal', 1800, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Abhinandan Singh', 'abhinandan singh', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Bhuvneshwar Kumar', 'bhuvneshwar kumar', 1075, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Devdutt Padikkal', 'devdutt padikkal', 200, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Jacob Duffy', 'jacob duffy', 200, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Jitesh Sharma', 'jitesh sharma', 1100, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Jordan Cox', 'jordan cox', 75, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Josh Hazlewood', 'josh hazlewood', 1250, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Kanishk Chouhan', 'kanishk chouhan', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Krunal Pandya', 'krunal pandya', 575, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Nuwan Thushara', 'nuwan thushara', 160, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Phil Salt', 'phil salt', 1150, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Rajat Patidar', 'rajat patidar', 1100, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Rasikh Dar', 'rasikh dar', 600, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Romario Shepherd', 'romario shepherd', 150, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Suyash Sharma', 'suyash sharma', 260, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Tim David', 'tim david', 300, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Venkatesh Iyer', 'venkatesh iyer', 700, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Vicky Ostwal', 'vicky ostwal', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Virat Kohli', 'virat kohli', 2100, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('RCB', 'Yash Dayal', 'yash dayal', 500, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Abhishek Sharma', 'abhishek sharma', 1400, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Aniket Verma', 'aniket verma', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Brydon Carse', 'brydon carse', 100, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Eshan Malinga', 'eshan malinga', 120, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Harsh Dubey', 'harsh dubey', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Heinrich Klaasen', 'heinrich klaasen', 2300, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Ishan Kishan', 'ishan kishan', 1125, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Khaleel Ahmed', 'khaleel ahmed', 480, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Krains Fuletra', 'krains fuletra', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Nathan Ellis', 'nathan ellis', 200, TRUE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Nitish Kumar Reddy', 'nitish kumar reddy', 600, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Pat Cummins', 'pat cummins', 1800, TRUE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Praful Hinge', 'praful hinge', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Sakib Hussain', 'sakib hussain', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Salil Arora', 'salil arora', 150, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Shivang Kumar', 'shivang kumar', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'Smaran Ravichandran', 'smaran ravichandran', 30, FALSE, FALSE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;
INSERT INTO public.retained_squad_templates (team_code, player_name, normalized_name, salary_lakhs, is_overseas, is_traded, role, status) VALUES ('SRH', 'T. Natarajan', 't. natarajan', 500, FALSE, TRUE, NULL, 'RETAINED') ON CONFLICT (team_code, normalized_name) DO NOTHING;


-- =============================================================================
-- SOURCE: database/supabase/003_squad_acquisition_fields.sql
-- =============================================================================

-- 003_squad_acquisition_fields.sql
-- Ensure team_players explicitly tracks acquisition_type and status in Supabase PostgreSQL

ALTER TABLE public.team_players ADD COLUMN IF NOT EXISTS acquisition_type TEXT NOT NULL DEFAULT 'AUCTION';
ALTER TABLE public.team_players ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'SOLD';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_players_acquisition_type'
  ) THEN
    ALTER TABLE public.team_players
      ADD CONSTRAINT chk_team_players_acquisition_type
      CHECK (acquisition_type IN ('AUCTION', 'RETAINED', 'TRADED', 'MANUAL'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_players_status'
  ) THEN
    ALTER TABLE public.team_players
      ADD CONSTRAINT chk_team_players_status
      CHECK (status IN ('SOLD', 'REVERSED', 'RETAINED', 'TRADED'));
  END IF;
END $$;

-- Backfill any existing reversed rows so status is always consistent with is_reversed
UPDATE public.team_players
SET status = 'REVERSED'
WHERE is_reversed = TRUE AND status <> 'REVERSED';


-- =============================================================================
-- SOURCE: database/supabase/004_complete_rpc_and_settings.sql
-- =============================================================================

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
