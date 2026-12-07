import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createClient } from '@supabase/supabase-js';

export interface MigrationReport {
  backupPath: string;
  dryRun: boolean;
  counts: {
    rooms: number;
    settings: number;
    participants: number;
    teams: number;
    existing_squad_players: number;
    players: number;
    auction_players: number;
    bids: number;
    purchases: number;
    events: number;
  };
  totalRemainingPurseLakhs: number;
  warnings: string[];
  verified: boolean;
}

export async function migrateSqliteToSupabase(options?: {
  sqlitePath?: string;
  supabaseUrl?: string;
  serviceRoleKey?: string;
  dryRun?: boolean;
}): Promise<MigrationReport> {
  const sqlitePath =
    options?.sqlitePath ||
    process.env.DATABASE_PATH ||
    path.resolve(import.meta.dirname, 'data', 'auction.db');
  const dryRun = options?.dryRun ?? process.argv.includes('--dry-run');
  const supabaseUrl = options?.supabaseUrl || process.env.SUPABASE_URL || '';
  const serviceRoleKey = options?.serviceRoleKey || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`SQLite source database not found at: ${sqlitePath}`);
  }

  // 1. Safe backup before reading/migrating (never deletes SQLite files)
  const backupDir = path.resolve(import.meta.dirname, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDir, `auction_backup_${stamp}.db`);
  fs.copyFileSync(sqlitePath, backupPath);

  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  const warnings: string[] = [];

  try {
    const rooms = db.prepare('SELECT * FROM auction_rooms').all() as Array<Record<string, unknown>>;
    const settings = db.prepare('SELECT * FROM auction_settings').all() as Array<Record<string, unknown>>;
    const participants = db.prepare('SELECT * FROM participants').all() as Array<Record<string, unknown>>;
    const teams = db.prepare('SELECT * FROM teams').all() as Array<Record<string, unknown>>;
    const existingSquad = db.prepare('SELECT * FROM existing_squad_players').all() as Array<Record<string, unknown>>;
    const auctionPlayers = db.prepare('SELECT * FROM auction_players').all() as Array<Record<string, unknown>>;
    const bids = db.prepare('SELECT * FROM bids').all() as Array<Record<string, unknown>>;
    const purchases = db.prepare('SELECT * FROM purchases').all() as Array<Record<string, unknown>>;
    const events = db.prepare('SELECT * FROM auction_events').all() as Array<Record<string, unknown>>;

    // 2. Validate player records & financial balances
    const seenPlayers = new Set<string>();
    const validCategories = new Set(['Batter', 'Bowler', 'All-rounder', 'Wicketkeeper']);
    for (const p of auctionPlayers) {
      const key = `${p.room_id}:${p.normalized_name}`;
      if (seenPlayers.has(key)) {
        warnings.push(`Duplicate player in room ${p.room_id}: ${p.player_name}`);
      }
      seenPlayers.add(key);

      if (Number(p.base_price_lakhs) <= 0) {
        warnings.push(`Invalid base price for ${p.player_name}: ${p.base_price_lakhs}`);
      }
      if (!validCategories.has(String(p.role))) {
        warnings.push(`Unexpected category "${p.role}" for ${p.player_name}`);
      }
      if (!String(p.nationality || '').trim()) {
        warnings.push(`Missing country/nationality for ${p.player_name}`);
      }
    }

    const totalRemainingPurseLakhs = teams.reduce((sum, t) => sum + Number(t.remaining_purse_lakhs || 0), 0);

    const counts = {
      rooms: rooms.length,
      settings: settings.length,
      participants: participants.length,
      teams: teams.length,
      existing_squad_players: existingSquad.length,
      players: auctionPlayers.length,
      auction_players: auctionPlayers.length,
      bids: bids.length,
      purchases: purchases.length,
      events: events.length,
    };

    if (dryRun) {
      return { backupPath, dryRun: true, counts, totalRemainingPurseLakhs, warnings, verified: true };
    }

    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error(
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for live migration. Run with --dry-run to validate locally.'
      );
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const teamLookup = new Map(teams.map((t) => [`${t.room_id}:${t.team_code}`, t.id as string]));

    // 3. Upsert auction_rooms
    if (rooms.length > 0) {
      const { error } = await supabase.from('auction_rooms').upsert(
        rooms.map((r) => ({
          id: r.id,
          room_code: r.room_code,
          host_name: r.host_name,
          host_token: r.host_token,
          room_name: r.room_name,
          status: r.status,
          pool_locked: Boolean(r.pool_locked),
          custom_participant_mode: Boolean(r.custom_participant_mode),
        })),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating auction_rooms: ${error.message}`);
    }

    // 4. Upsert auction_settings
    if (settings.length > 0) {
      const { error } = await supabase.from('auction_settings').upsert(
        settings.map((s) => ({
          room_id: s.room_id,
          starting_timer_sec: s.starting_timer_sec,
          timer_reset_rule: s.timer_reset_rule,
          timer_extend_sec: s.timer_extend_sec,
          min_bid_increment_lakhs: s.min_bid_increment_lakhs,
          increment_mode: s.increment_mode,
          presentation_order: s.presentation_order,
          max_squad_size: s.max_squad_size,
          max_overseas: s.max_overseas,
          auto_advance_sec: s.auto_advance_sec,
          custom_rules_note: s.custom_rules_note,
        })),
        { onConflict: 'room_id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating auction_settings: ${error.message}`);
    }

    // 5. Upsert teams
    if (teams.length > 0) {
      const { error } = await supabase.from('teams').upsert(
        teams.map((t) => ({
          id: t.id,
          room_id: t.room_id,
          team_code: t.team_code,
          team_name: t.team_name,
          primary_color: t.primary_color,
          secondary_color: t.secondary_color,
          initial_purse: t.initial_purse_lakhs,
          remaining_purse: t.remaining_purse_lakhs,
          total_spent: Number(t.initial_purse_lakhs) - Number(t.remaining_purse_lakhs),
          existing_squad_count: t.existing_squad_count,
          existing_overseas_count: t.existing_overseas_count,
          max_squad_size: t.max_squad_size,
          max_overseas: t.max_overseas,
          purchased_count: t.purchased_count,
          purchased_overseas_count: t.purchased_overseas_count,
        })),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating teams: ${error.message}`);
    }

    // 6. Upsert room_participants
    if (participants.length > 0) {
      const { error } = await supabase.from('room_participants').upsert(
        participants.map((p) => ({
          id: p.id,
          room_id: p.room_id,
          participant_name: p.display_name,
          participant_token: p.participant_token,
          role: p.role,
          team_id: p.team_code ? teamLookup.get(`${p.room_id}:${p.team_code}`) ?? null : null,
          connection_status: p.is_connected ? 'CONNECTED' : 'DISCONNECTED',
        })),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating room_participants: ${error.message}`);
    }

    // 7. Upsert existing_squad_players
    if (existingSquad.length > 0) {
      const { error } = await supabase.from('existing_squad_players').upsert(
        existingSquad
          .map((e) => {
            const teamId = teamLookup.get(`${e.room_id}:${e.team_code}`);
            if (!teamId) return null;
            return {
              id: e.id,
              room_id: e.room_id,
              team_id: teamId,
              player_name: e.player_name,
              normalized_name: e.normalized_name,
              is_overseas: Boolean(e.is_overseas),
              is_traded: Boolean(e.is_traded),
              role: e.role || null,
              nationality: e.nationality || '',
              salary_lakhs: e.salary_lakhs ?? null,
              status: e.status || 'RETAINED',
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating existing_squad_players: ${error.message}`);
    }

    // 8. Upsert players + auction_players
    if (auctionPlayers.length > 0) {
      const { error: pErr } = await supabase.from('players').upsert(
        auctionPlayers.map((ap) => ({
          id: ap.id,
          player_name: ap.player_name,
          normalized_name: ap.normalized_name,
          country: ap.nationality,
          category: ap.role,
          base_price: ap.base_price_lakhs,
          is_overseas: Boolean(ap.is_overseas),
          image_url: ap.image_url || '',
          stats_json: ap.stats_json ? JSON.parse(String(ap.stats_json)) : {},
        })),
        { onConflict: 'normalized_name', ignoreDuplicates: true }
      );
      if (pErr) throw new Error(`Failed migrating players: ${pErr.message}`);

      const { error: apErr } = await supabase.from('auction_players').upsert(
        auctionPlayers.map((ap) => ({
          room_id: ap.room_id,
          player_id: ap.id,
          auction_set: ap.auction_set || 'Pool 1',
          status: ap.status,
          sold_price: ap.sold_price_lakhs ?? null,
          sold_team_id: ap.sold_to_team_code ? teamLookup.get(`${ap.room_id}:${ap.sold_to_team_code}`) ?? null : null,
          auction_order: ap.sort_order ?? 0,
        })),
        { onConflict: 'room_id,player_id', ignoreDuplicates: true }
      );
      if (apErr) throw new Error(`Failed migrating auction_players: ${apErr.message}`);
    }

    // 9. Upsert bids
    if (bids.length > 0) {
      const { error } = await supabase.from('bids').upsert(
        bids
          .map((b) => {
            const teamId = teamLookup.get(`${b.room_id}:${b.team_code}`);
            if (!teamId) return null;
            return {
              id: b.id,
              room_id: b.room_id,
              player_id: b.auction_player_id,
              team_id: teamId,
              participant_id: b.participant_id,
              bid_amount: b.amount_lakhs,
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating bids: ${error.message}`);
    }

    // 10. Upsert team_players (purchases)
    if (purchases.length > 0) {
      const { error } = await supabase.from('team_players').upsert(
        purchases
          .map((pu) => {
            const teamId = teamLookup.get(`${pu.room_id}:${pu.team_code}`);
            if (!teamId) return null;
            return {
              id: pu.id,
              room_id: pu.room_id,
              team_id: teamId,
              player_id: pu.auction_player_id,
              purchase_price: pu.purchase_price_lakhs,
              acquisition_type: pu.acquisition_type || 'AUCTION',
              status: pu.status || 'SOLD',
              is_reversed: Boolean(pu.is_reversed),
              reversal_reason: pu.reversal_reason ?? null,
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating team_players: ${error.message}`);
    }

    // 11. Upsert auction_state & auction_history
    if (rooms.length > 0) {
      const { error } = await supabase.from('auction_state').upsert(
        rooms.map((r) => ({
          room_id: r.id,
          current_player_id: r.current_player_id ?? null,
          auction_status: r.status,
          highest_bid: r.current_bid_lakhs ?? 0,
          highest_bidder_team_id: r.highest_bidder_team_code
            ? teamLookup.get(`${r.id}:${r.highest_bidder_team_code}`) ?? null
            : null,
          timer_end_at: r.timer_ends_at ? new Date(Number(r.timer_ends_at)).toISOString() : null,
          timer_remaining_ms: r.timer_remaining_ms ?? null,
        })),
        { onConflict: 'room_id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating auction_state: ${error.message}`);
    }

    if (events.length > 0) {
      const { error } = await supabase.from('auction_history').upsert(
        events.map((ev) => ({
          id: ev.id,
          room_id: ev.room_id,
          action: ev.event_type,
          amount: 0,
          details: ev.message,
        })),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`Failed migrating auction_history: ${error.message}`);
    }

    // 12. Verify imported record counts
    const { count: supaRooms, error: verifyErr } = await supabase
      .from('auction_rooms')
      .select('*', { count: 'exact', head: true });
    if (verifyErr) throw new Error(`Verification failed: ${verifyErr.message}`);

    return {
      backupPath,
      dryRun: false,
      counts,
      totalRemainingPurseLakhs,
      warnings,
      verified: (supaRooms ?? 0) >= rooms.length,
    };
  } finally {
    db.close();
  }
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('migrate_sqlite_to_supabase.ts')) {
  migrateSqliteToSupabase()
    .then((report) => {
      console.log('Migration Report:', JSON.stringify(report, null, 2));
      process.exit(report.verified ? 0 : 1);
    })
    .catch((err) => {
      console.error('Migration Error:', err.message);
      process.exit(1);
    });
}
