-- 001_initial_schema.sql
-- SQLite schema for IPL Real-Time Multiplayer Mock Auction

CREATE TABLE IF NOT EXISTS auction_rooms (
  id TEXT PRIMARY KEY,
  room_code TEXT UNIQUE NOT NULL,
  room_name TEXT NOT NULL,
  host_name TEXT NOT NULL,
  host_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LOBBY' CHECK (status IN ('LOBBY', 'LIVE', 'PAUSED', 'COMPLETED')),
  pool_locked INTEGER NOT NULL DEFAULT 0,
  custom_participant_mode INTEGER NOT NULL DEFAULT 0,
  current_player_id TEXT,
  current_bid_lakhs INTEGER NOT NULL DEFAULT 0,
  highest_bidder_team_code TEXT,
  highest_bidder_participant_id TEXT,
  timer_ends_at INTEGER,
  timer_remaining_ms INTEGER,
  last_result_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auction_settings (
  room_id TEXT PRIMARY KEY REFERENCES auction_rooms(id) ON DELETE CASCADE,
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

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES auction_rooms(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  participant_token TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('HOST', 'PARTICIPANT')),
  team_code TEXT,
  is_connected INTEGER NOT NULL DEFAULT 1,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES auction_rooms(id) ON DELETE CASCADE,
  team_code TEXT NOT NULL,
  team_name TEXT NOT NULL,
  primary_color TEXT NOT NULL,
  secondary_color TEXT NOT NULL,
  initial_purse_lakhs INTEGER NOT NULL,
  remaining_purse_lakhs INTEGER NOT NULL,
  existing_squad_count INTEGER NOT NULL,
  existing_overseas_count INTEGER NOT NULL,
  max_squad_size INTEGER NOT NULL DEFAULT 25,
  max_overseas INTEGER NOT NULL DEFAULT 8,
  purchased_count INTEGER NOT NULL DEFAULT 0,
  purchased_overseas_count INTEGER NOT NULL DEFAULT 0,
  owner_participant_id TEXT REFERENCES participants(id) ON DELETE SET NULL,
  UNIQUE(room_id, team_code),
  UNIQUE(room_id, owner_participant_id)
);

CREATE TABLE IF NOT EXISTS existing_squad_players (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES auction_rooms(id) ON DELETE CASCADE,
  team_code TEXT NOT NULL,
  player_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  is_overseas INTEGER NOT NULL DEFAULT 0,
  is_traded INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT '',
  nationality TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(room_id, normalized_name)
);

CREATE TABLE IF NOT EXISTS auction_players (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES auction_rooms(id) ON DELETE CASCADE,
  player_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  image_url TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('Batter', 'Bowler', 'All-rounder', 'Wicketkeeper')),
  nationality TEXT NOT NULL,
  is_overseas INTEGER NOT NULL DEFAULT 0,
  base_price_lakhs INTEGER NOT NULL CHECK (base_price_lakhs > 0),
  auction_set TEXT NOT NULL DEFAULT 'Pool 1',
  stats_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('PENDING', 'APPROVED', 'IN_AUCTION', 'SOLD', 'UNSOLD', 'SKIPPED')),
  sold_to_team_code TEXT,
  sold_price_lakhs INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE(room_id, normalized_name)
);

CREATE TABLE IF NOT EXISTS bids (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES auction_rooms(id) ON DELETE CASCADE,
  auction_player_id TEXT NOT NULL REFERENCES auction_players(id) ON DELETE CASCADE,
  team_code TEXT NOT NULL,
  participant_id TEXT NOT NULL REFERENCES participants(id),
  amount_lakhs INTEGER NOT NULL,
  bid_sequence INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(room_id, auction_player_id, amount_lakhs)
);

CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES auction_rooms(id) ON DELETE CASCADE,
  auction_player_id TEXT NOT NULL REFERENCES auction_players(id),
  team_code TEXT NOT NULL,
  participant_id TEXT REFERENCES participants(id),
  purchase_price_lakhs INTEGER NOT NULL,
  is_reversed INTEGER NOT NULL DEFAULT 0,
  reversal_reason TEXT,
  reversed_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_active_player
  ON purchases(room_id, auction_player_id)
  WHERE is_reversed = 0;

CREATE TABLE IF NOT EXISTS auction_events (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES auction_rooms(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_participants_room ON participants(room_id);
CREATE INDEX IF NOT EXISTS idx_teams_room ON teams(room_id);
CREATE INDEX IF NOT EXISTS idx_auction_players_room ON auction_players(room_id, status, sort_order);
CREATE INDEX IF NOT EXISTS idx_bids_player ON bids(room_id, auction_player_id, bid_sequence DESC);
CREATE INDEX IF NOT EXISTS idx_events_room ON auction_events(room_id, created_at DESC);
