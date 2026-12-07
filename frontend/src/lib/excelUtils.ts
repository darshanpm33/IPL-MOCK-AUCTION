import * as XLSX from 'xlsx';
import type { RoomSnapshot } from '@shared/types';
import { formatCurrencyLakhs } from '@shared/iplTeams';

export interface ParsedPoolPlayerRow {
  playerName: string;
  role: string;
  nationality: string;
  isOverseas: boolean;
  basePriceLakhs: number;
  auctionSet: string;
  imageUrl: string;
  stats: Record<string, string>;
}

function parseBasePriceToLakhs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // If <= 25 and has decimals or looks like Crores? Wait: if someone writes 2.0 or 1.5, treat <= 20?
    // Better: check string or >= 20 is Lakhs; if < 20, e.g., 2 -> 2 Cr (200L) or 2L?
    // Let's handle explicit units in strings ("2 Cr", "200 L", "50 Lakh") and numbers >= 5 as Lakhs, < 5 as Cr!
    if (raw > 0 && raw < 5) return Math.round(raw * 100);
    return Math.round(raw);
  }
  const str = String(raw ?? '').trim().toLowerCase();
  if (!str) return 0;
  const num = parseFloat(str.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (str.includes('cr')) return Math.round(num * 100);
  if (str.includes('l')) return Math.round(num);
  if (num < 5) return Math.round(num * 100);
  return Math.round(num);
}

export async function parsePlayerFile(file: File): Promise<ParsedPoolPlayerRow[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) throw new Error('Uploaded file has no sheets.');
  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  if (rows.length === 0) {
    throw new Error('No player rows found in the uploaded file.');
  }

  const parsed: ParsedPoolPlayerRow[] = [];
  for (const row of rows) {
    const keys = Object.keys(row);
    const getVal = (candidates: string[]) => {
      const key = keys.find((k) => candidates.includes(k.trim().toLowerCase()));
      return key ? row[key] : '';
    };

    const playerName = String(getVal(['player name', 'player_name', 'name', 'player'])).trim();
    if (!playerName) continue;

    const role = String(getVal(['role', 'player role', 'category']) || 'Batter').trim();
    const nationality = String(getVal(['nationality', 'country', 'nation']) || 'India').trim();
    const overseasRaw = String(getVal(['overseas', 'is_overseas', 'status', 'indian/overseas'])).trim().toLowerCase();
    const isOverseas =
      overseasRaw === 'true' ||
      overseasRaw === 'yes' ||
      overseasRaw === '1' ||
      overseasRaw === 'overseas' ||
      (overseasRaw === '' && nationality.toLowerCase() !== 'india');

    const basePriceRaw = getVal(['base price', 'base_price', 'base_price_lakhs', 'base price (lakhs)', 'price']);
    const basePriceLakhs = parseBasePriceToLakhs(basePriceRaw);

    const auctionSet = String(getVal(['set', 'auction set', 'auction_set', 'pool']) || 'Pool 1').trim();
    const imageUrl = String(getVal(['image', 'image_url', 'image url', 'photo']) || '').trim();
    const matches = String(getVal(['matches', 'mat']) || '').trim();
    const runs = String(getVal(['runs']) || '').trim();
    const wickets = String(getVal(['wickets', 'wkts']) || '').trim();
    const strikeRate = String(getVal(['sr', 'strike_rate', 'strike rate']) || '').trim();
    const economy = String(getVal(['econ', 'economy']) || '').trim();

    const stats: Record<string, string> = {};
    if (matches) stats.matches = matches;
    if (runs) stats.runs = runs;
    if (wickets) stats.wickets = wickets;
    if (strikeRate) stats.strike_rate = strikeRate;
    if (economy) stats.economy = economy;

    parsed.push({
      playerName,
      role,
      nationality,
      isOverseas,
      basePriceLakhs: basePriceLakhs > 0 ? basePriceLakhs : 50,
      auctionSet,
      imageUrl,
      stats,
    });
  }

  return parsed;
}

export function downloadSamplePlayerCsv(): void {
  const sample = [
    'Player Name,Role,Nationality,Indian/Overseas,Base Price (Lakhs),Auction Set,Matches,Runs,Wickets',
    'Rishabh Pant,Wicketkeeper,India,Indian,200,Marquee,111,3284,0',
    'Jos Buttler,Wicketkeeper,England,Overseas,200,Marquee,107,3582,0',
    'Arshdeep Singh,Bowler,India,Indian,200,Marquee,65,29,76',
    'Mitchell Starc,Bowler,Australia,Overseas,200,Fast Bowlers 1,41,105,51',
    'Venkatesh Iyer,All-rounder,India,Indian,200,All-rounders 1,50,1326,3',
    'Yuzvendra Chahal,Bowler,India,Indian,200,Spinners 1,160,37,205',
  ].join('\n');

  const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ipl_auction_players_template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export function exportAuctionReport(snapshot: RoomSnapshot, format: 'xlsx' | 'csv'): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Team Summary
  const teamSummaryRows = snapshot.teams.map((t) => {
    const activePurchases = snapshot.purchases.filter((p) => !p.is_reversed && p.team_code === t.team_code);
    const totalSpent = t.initial_purse_lakhs - t.remaining_purse_lakhs;
    const mostExpensive = activePurchases.reduce(
      (max, p) => (p.purchase_price_lakhs > max ? p.purchase_price_lakhs : max),
      0
    );
    return {
      Team: t.team_code,
      'Franchise Name': t.team_name,
      Owner: t.owner_display_name || 'Unclaimed',
      'Opening Purse': formatCurrencyLakhs(t.initial_purse_lakhs, true),
      'Total Spent': formatCurrencyLakhs(totalSpent, true),
      'Remaining Purse': formatCurrencyLakhs(t.remaining_purse_lakhs, true),
      'Existing Squad': t.existing_squad_count,
      'Auction Purchased': t.purchased_count,
      'Total Squad Size': t.total_squad_size,
      'Available Squad Slots': t.available_slots,
      'Available Overseas Slots': t.available_overseas_slots,
      'Highest Purchase': mostExpensive > 0 ? formatCurrencyLakhs(mostExpensive) : '-',
    };
  });

  // Sheet 2: Purchased Players (Category 3)
  const purchaseRows = snapshot.purchases
    .filter((p) => !p.is_reversed)
    .map((p) => ({
      'Player Name': p.player_name,
      Role: p.player_role,
      Nationality: p.nationality,
      Category: p.is_overseas ? 'Overseas' : 'Indian',
      'Base Price (Lakhs)': p.base_price_lakhs,
      'Winning Team': p.team_code,
      'Winning Participant': p.participant_name || '-',
      'Final Price (Lakhs)': p.purchase_price_lakhs,
      'Final Price': formatCurrencyLakhs(p.purchase_price_lakhs),
    }));

  // Sheet 3: Unsold / Skipped Players
  const unsoldRows = snapshot.auction_players
    .filter((p) => p.status === 'UNSOLD' || p.status === 'SKIPPED')
    .map((p) => ({
      'Player Name': p.player_name,
      Role: p.role,
      Nationality: p.nationality,
      Category: p.is_overseas ? 'Overseas' : 'Indian',
      'Base Price (Lakhs)': p.base_price_lakhs,
      Status: p.status,
    }));

  // Sheet 4: Existing Squad Players (Category 1)
  const existingRows = snapshot.existing_squad_players.map((e) => ({
    Team: e.team_code,
    'Player Name': e.player_name,
    Overseas: e.is_overseas ? 'Yes (*)' : 'No',
    Traded: e.is_traded ? 'Yes (T)' : 'No',
    Role: e.role || '-',
  }));

  if (format === 'csv') {
    const ws = XLSX.utils.json_to_sheet(purchaseRows.length > 0 ? purchaseRows : teamSummaryRows);
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${snapshot.room.room_code}_auction_report.csv`;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(teamSummaryRows), 'Team Summary');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(purchaseRows), 'Auction Purchases');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(unsoldRows), 'Unsold Players');
  if (existingRows.length > 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(existingRows), 'Existing Squads');
  }

  XLSX.writeFile(wb, `${snapshot.room.room_code}_IPL_Auction_Report.xlsx`);
}
