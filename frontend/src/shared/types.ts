export type TeamCode =
  | 'CSK'
  | 'MI'
  | 'RCB'
  | 'KKR'
  | 'SRH'
  | 'RR'
  | 'PBKS'
  | 'DC'
  | 'GT'
  | 'LSG';

export type RoomStatus = 'LOBBY' | 'LIVE' | 'PAUSED' | 'COMPLETED';
export type ParticipantRole = 'HOST' | 'PARTICIPANT';
export type PlayerRole = 'Batter' | 'Bowler' | 'All-rounder' | 'Wicketkeeper';
export type AuctionPlayerStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'IN_AUCTION'
  | 'SOLD'
  | 'UNSOLD'
  | 'SKIPPED';

export type TimerResetRule = 'RESET_FULL' | 'EXTEND_BY_X' | 'FIXED_NO_RESET';
export type IncrementMode = 'FIXED' | 'IPL_SLABS';
export type PresentationOrder = 'SET_ORDER' | 'BASE_PRICE_DESC' | 'RANDOM' | 'MANUAL';

export interface AuctionRoom {
  id: string;
  room_code: string;
  room_name: string;
  host_name: string;
  status: RoomStatus;
  pool_locked: boolean;
  custom_participant_mode: boolean;
  current_player_id: string | null;
  current_bid_lakhs: number;
  highest_bidder_team_code: TeamCode | null;
  highest_bidder_participant_id: string | null;
  timer_ends_at: number | null;
  timer_remaining_ms: number | null;
  last_result: LastAuctionResult | null;
  created_at: number;
  updated_at: number;
}

export interface LastAuctionResult {
  type: 'SOLD' | 'UNSOLD' | 'SKIPPED' | 'REVERSED';
  player_id: string;
  player_name: string;
  team_code: TeamCode | null;
  team_name: string | null;
  participant_name: string | null;
  price_lakhs: number;
  timestamp: number;
}

export interface AuctionSettings {
  room_id: string;
  starting_timer_sec: number;
  timer_reset_rule: TimerResetRule;
  timer_extend_sec: number;
  min_bid_increment_lakhs: number;
  increment_mode: IncrementMode;
  presentation_order: PresentationOrder;
  max_squad_size: number;
  max_overseas: number;
  auto_advance_sec: number;
  custom_rules_note: string;
}

export interface TeamState {
  id: string;
  room_id: string;
  team_code: TeamCode;
  team_name: string;
  short_name: TeamCode;
  primary_color: string;
  secondary_color: string;
  initial_purse_lakhs: number;
  remaining_purse_lakhs: number;
  existing_squad_count: number;
  existing_overseas_count: number;
  max_squad_size: number;
  max_overseas: number;
  purchased_count: number;
  purchased_overseas_count: number;
  available_slots: number;
  available_overseas_slots: number;
  total_squad_size: number;
  owner_participant_id: string | null;
  owner_display_name: string | null;
}

export interface Participant {
  id: string;
  room_id: string;
  display_name: string;
  role: ParticipantRole;
  team_code: TeamCode | null;
  is_connected: boolean;
  last_seen_at: number;
  created_at: number;
}

export interface ExistingSquadPlayer {
  id: string;
  room_id: string;
  team_code: TeamCode;
  player_name: string;
  is_overseas: boolean;
  is_traded: boolean;
  role: string | null;
  nationality: string;
  salary_lakhs: number | null;
  status: string;
  notes: string;
  created_at: number;
}

export interface PlayerStats {
  matches?: string | number;
  runs?: string | number;
  wickets?: string | number;
  strike_rate?: string | number;
  economy?: string | number;
  batting_avg?: string | number;
  speciality?: string;
}

export interface AuctionPlayer {
  id: string;
  room_id: string;
  player_name: string;
  image_url: string;
  role: PlayerRole;
  nationality: string;
  is_overseas: boolean;
  base_price_lakhs: number;
  auction_set: string;
  stats: PlayerStats;
  sort_order: number;
  status: AuctionPlayerStatus;
  sold_to_team_code: TeamCode | null;
  sold_price_lakhs: number | null;
  created_at: number;
}

export interface BidRecord {
  id: string;
  room_id: string;
  auction_player_id: string;
  team_code: TeamCode;
  participant_id: string;
  participant_name: string;
  amount_lakhs: number;
  bid_sequence: number;
  created_at: number;
}

export interface PurchaseRecord {
  id: string;
  room_id: string;
  auction_player_id: string;
  player_name: string;
  player_role: PlayerRole;
  is_overseas: boolean;
  nationality: string;
  base_price_lakhs: number;
  team_code: TeamCode;
  participant_id: string | null;
  participant_name: string | null;
  purchase_price_lakhs: number;
  is_reversed: boolean;
  reversal_reason: string | null;
  reversed_at: number | null;
  created_at: number;
}

export interface AuctionEvent {
  id: string;
  room_id: string;
  event_type: string;
  actor_name: string;
  message: string;
  metadata_json: string;
  created_at: number;
}

export interface RoomSnapshot {
  room: AuctionRoom;
  settings: AuctionSettings;
  teams: TeamState[];
  participants: Participant[];
  existing_squad_players: ExistingSquadPlayer[];
  auction_players: AuctionPlayer[];
  current_bids: BidRecord[];
  purchases: PurchaseRecord[];
  events: AuctionEvent[];
  server_time_ms: number;
}
