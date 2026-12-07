import type { IncrementMode, TeamCode } from './types';

export interface InitialTeamTemplate {
  team_code: TeamCode;
  team_name: string;
  primary_color: string;
  secondary_color: string;
  remaining_purse_lakhs: number;
  existing_squad_count: number;
  open_slots: number;
  overseas_slots: number;
  max_squad_size: number;
  max_overseas: number;
  existing_overseas_count: number;
}

export const INITIAL_IPL_TEAMS: InitialTeamTemplate[] = [
  {
    team_code: 'CSK',
    team_name: 'Chennai Super Kings',
    primary_color: '#FDB913',
    secondary_color: '#004BA0',
    remaining_purse_lakhs: 2805, // ₹28.05 Cr
    existing_squad_count: 19,
    open_slots: 6,
    overseas_slots: 2,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 6,
  },
  {
    team_code: 'MI',
    team_name: 'Mumbai Indians',
    primary_color: '#004BA0',
    secondary_color: '#D1AB3E',
    remaining_purse_lakhs: 3260, // ₹32.60 Cr
    existing_squad_count: 16,
    open_slots: 9,
    overseas_slots: 2,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 6,
  },
  {
    team_code: 'RCB',
    team_name: 'Royal Challengers Bengaluru',
    primary_color: '#EC1C24',
    secondary_color: '#171717',
    remaining_purse_lakhs: 1415, // ₹14.15 Cr
    existing_squad_count: 20,
    open_slots: 5,
    overseas_slots: 1,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 7,
  },
  {
    team_code: 'KKR',
    team_name: 'Kolkata Knight Riders',
    primary_color: '#3A225D',
    secondary_color: '#B3A123',
    remaining_purse_lakhs: 4165, // ₹41.65 Cr
    existing_squad_count: 17,
    open_slots: 8,
    overseas_slots: 3,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 5,
  },
  {
    team_code: 'SRH',
    team_name: 'Sunrisers Hyderabad',
    primary_color: '#F26522',
    secondary_color: '#171717',
    remaining_purse_lakhs: 4015, // ₹40.15 Cr
    existing_squad_count: 18,
    open_slots: 7,
    overseas_slots: 3,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 5,
  },
  {
    team_code: 'RR',
    team_name: 'Rajasthan Royals',
    primary_color: '#EA1A85',
    secondary_color: '#004B8D',
    remaining_purse_lakhs: 2705, // ₹27.05 Cr
    existing_squad_count: 19,
    open_slots: 6,
    overseas_slots: 3,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 5,
  },
  {
    team_code: 'PBKS',
    team_name: 'Punjab Kings',
    primary_color: '#ED1B24',
    secondary_color: '#A7A9AC',
    remaining_purse_lakhs: 1860, // ₹18.60 Cr
    existing_squad_count: 19,
    open_slots: 6,
    overseas_slots: 2,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 6,
  },
  {
    team_code: 'DC',
    team_name: 'Delhi Capitals',
    primary_color: '#0078BC',
    secondary_color: '#EF1B23',
    remaining_purse_lakhs: 3950, // ₹39.50 Cr
    existing_squad_count: 16,
    open_slots: 9,
    overseas_slots: 4,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 4,
  },
  {
    team_code: 'GT',
    team_name: 'Gujarat Titans',
    primary_color: '#1B2133',
    secondary_color: '#B89742',
    remaining_purse_lakhs: 875, // ₹8.75 Cr
    existing_squad_count: 22,
    open_slots: 3,
    overseas_slots: 2,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 6,
  },
  {
    team_code: 'LSG',
    team_name: 'Lucknow Super Giants',
    primary_color: '#0057E2',
    secondary_color: '#FFD700',
    remaining_purse_lakhs: 4745, // ₹47.45 Cr
    existing_squad_count: 18,
    open_slots: 7,
    overseas_slots: 3,
    max_squad_size: 25,
    max_overseas: 8,
    existing_overseas_count: 5,
  },
];

export const TEAM_CODES: TeamCode[] = INITIAL_IPL_TEAMS.map((t) => t.team_code);

export function formatCurrencyLakhs(lakhs: number, forceCr = false): string {
  if (!Number.isFinite(lakhs)) return '₹0 L';
  if (forceCr || lakhs >= 100) {
    return `₹${(lakhs / 100).toFixed(2)} Cr`;
  }
  return `₹${lakhs} L`;
}

export function getRequiredIncrementLakhs(
  currentBidLakhs: number,
  mode: IncrementMode,
  fixedIncrementLakhs: number
): number {
  if (mode === 'FIXED') {
    return Math.max(5, fixedIncrementLakhs);
  }
  // Standard IPL slab increments
  if (currentBidLakhs < 100) return 5; // Below 1 Cr: +5L
  if (currentBidLakhs < 200) return 10; // 1 Cr - 1.90 Cr: +10L
  if (currentBidLakhs < 500) return 20; // 2 Cr - 4.80 Cr: +20L
  return 25; // 5 Cr+: +25L
}

export function getMinimumNextBidLakhs(
  basePriceLakhs: number,
  currentBidLakhs: number,
  hasHighestBidder: boolean,
  mode: IncrementMode,
  fixedIncrementLakhs: number
): number {
  if (!hasHighestBidder) {
    return basePriceLakhs;
  }
  return currentBidLakhs + getRequiredIncrementLakhs(currentBidLakhs, mode, fixedIncrementLakhs);
}

export function normalizePlayerName(name: string): string {
  return name
    .replace(/\*/g, '')
    .replace(/\(T\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
