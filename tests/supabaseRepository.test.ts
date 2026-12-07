import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseAuctionService } from '../backend/src/services/supabaseAuctionService';

function createInMemorySupabaseStub(): SupabaseClient {
  const seedFile = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, '..', 'database', 'seeds', 'ipl_2027_retained_squads.json'), 'utf8')
  ) as { players: Array<{ team_code: string; player_name: string; salary_lakhs: number; is_overseas: boolean; is_traded: boolean }> };

  const tables: Record<string, Array<Record<string, unknown>>> = {
    auction_rooms: [],
    auction_settings: [],
    auction_state: [],
    room_participants: [],
    teams: [],
    players: [],
    auction_players: [],
    existing_squad_players: [],
    bids: [],
    team_players: [],
    auction_history: [],
    retained_squad_templates: seedFile.players.map((p, idx) => ({
      id: `tpl-${idx}`,
      team_code: p.team_code,
      player_name: p.player_name,
      normalized_name: p.player_name.toLowerCase().trim(),
      salary_lakhs: p.salary_lakhs,
      is_overseas: p.is_overseas,
      is_traded: p.is_traded,
      role: null,
      status: 'RETAINED',
    })),
  };

  function makeBuilder(tableName: string) {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: unknown = null;
    let filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let selectCols = '*';
    let headOnly = false;
    let countExact = false;
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;

    const execute = async () => {
      const rows = tables[tableName] || [];
      if (op === 'insert') {
        const items = (Array.isArray(payload) ? payload : [payload]) as Array<Record<string, unknown>>;
        const inserted = items.map((item) => ({
          id: item.id || crypto.randomUUID(),
          created_at: new Date().toISOString(),
          joined_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...item,
        }));
        rows.push(...inserted);
        return { data: inserted, error: null };
      }

      let matched = rows.filter((r) => filters.every((f) => f(r)));
      if (op === 'update') {
        const patch = payload as Record<string, unknown>;
        matched.forEach((r) => Object.assign(r, patch));
        return { data: matched, error: null };
      }
      if (op === 'delete') {
        tables[tableName] = rows.filter((r) => !filters.every((f) => f(r)));
        return { data: matched, error: null };
      }

      // select
      if (orderCol) {
        matched = [...matched].sort((a, b) => {
          const av = a[orderCol!] as string | number;
          const bv = b[orderCol!] as string | number;
          if (av === bv) return 0;
          return (av > bv ? 1 : -1) * (orderAsc ? 1 : -1);
        });
      }
      if (limitN !== null) matched = matched.slice(0, limitN);

      // Join players(*) if requested
      if (selectCols.includes('players(*)')) {
        matched = matched.map((r) => ({
          ...r,
          players: tables.players.find((p) => p.id === r.player_id) || {},
        }));
      }

      if (headOnly && countExact) {
        return { data: null, count: matched.length, error: null };
      }
      return { data: matched, count: countExact ? matched.length : null, error: null };
    };

    const builder: Record<string, unknown> = {
      select(cols = '*', opts?: { count?: string; head?: boolean }) {
        if (op === 'select') {
          selectCols = cols;
          countExact = opts?.count === 'exact';
          headOnly = Boolean(opts?.head);
        }
        return builder;
      },
      insert(data: unknown) {
        op = 'insert';
        payload = data;
        return builder;
      },
      update(data: unknown) {
        op = 'update';
        payload = data;
        return builder;
      },
      delete() {
        op = 'delete';
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      ilike(col: string, val: string) {
        filters.push((r) => String(r[col] ?? '').toLowerCase() === val.toLowerCase());
        return builder;
      },
      not(col: string, _op: string, val: unknown) {
        if (val === null) filters.push((r) => r[col] !== null && r[col] !== undefined);
        return builder;
      },
      is(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      lte(col: string, val: string) {
        filters.push((r) => String(r[col]) <= val);
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit(n: number) {
        limitN = n;
        return builder;
      },
      async maybeSingle() {
        const res = await execute();
        return { data: (res.data as Array<Record<string, unknown>> | null)?.[0] ?? null, error: res.error };
      },
      async single() {
        const res = await execute();
        return { data: (res.data as Array<Record<string, unknown>> | null)?.[0] ?? null, error: res.error };
      },
      then(resolve: (val: unknown) => void, reject: (err: unknown) => void) {
        return execute().then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    from: (tableName: string) => makeBuilder(tableName),
    rpc: async (fnName: string, args: Record<string, unknown>) => {
      if (fnName === 'place_bid_atomic') {
        const state = tables.auction_state.find((s) => s.room_id === args.p_room_id);
        const part = tables.room_participants.find((p) => p.id === args.p_participant_id);
        const team = tables.teams.find((t) => t.id === part?.team_id);
        const player = tables.players.find((p) => p.id === state?.current_player_id);
        if (!state || state.auction_status !== 'LIVE' || !state.current_player_id) {
          return { data: null, error: { message: 'Auction is not LIVE or no active player.' } };
        }
        if (!part) return { data: null, error: { message: 'Participant not found in this room.' } };
        if (args.p_participant_token && part.participant_token !== args.p_participant_token) {
          return { data: null, error: { message: 'Unauthorized participant token.' } };
        }
        if (!team) return { data: null, error: { message: 'Participant does not own a team.' } };
        const bidAmount = Number(args.p_requested_amount ?? player?.base_price ?? 0);
        if (Number(team.remaining_purse) < bidAmount) {
          return { data: null, error: { message: `Insufficient purse for ${team.team_code}.` } };
        }
        if (state.highest_bidder_team_id && bidAmount <= Number(state.highest_bid)) {
          return { data: null, error: { message: `Bid amount ${bidAmount} is below minimum required bid.` } };
        }
        tables.bids.push({
          id: crypto.randomUUID(),
          room_id: args.p_room_id,
          player_id: state.current_player_id,
          team_id: team.id,
          participant_id: part!.id,
          bid_amount: bidAmount,
          created_at: new Date().toISOString(),
        });
        state.highest_bid = bidAmount;
        state.highest_bidder_team_id = team.id;
        return { data: { ok: true, bid_amount: bidAmount, team_code: team.team_code }, error: null };
      }

      if (fnName === 'reverse_purchase_atomic') {
        const room = tables.auction_rooms.find((r) => r.id === args.p_room_id);
        if (!room) return { data: null, error: { message: 'Auction room not found.' } };
        if (args.p_host_token && room.host_token !== args.p_host_token) {
          return { data: null, error: { message: 'Unauthorized: Only the auction host can reverse a purchase.' } };
        }
        const pu = tables.team_players.find((p) => p.id === args.p_purchase_id && p.room_id === args.p_room_id);
        if (!pu) return { data: null, error: { message: 'Purchase record not found.' } };
        if (pu.is_reversed) return { data: null, error: { message: 'This purchase has already been reversed.' } };
        const team = tables.teams.find((t) => t.id === pu.team_id)!;
        pu.is_reversed = true;
        pu.status = 'REVERSED';
        pu.reversal_reason = args.p_reason;
        team.remaining_purse = Number(team.remaining_purse) + Number(pu.purchase_price);
        team.purchased_count = Math.max(0, Number(team.purchased_count) - 1);
        const ap = tables.auction_players.find((a) => a.room_id === args.p_room_id && a.player_id === pu.player_id);
        if (ap) ap.status = 'APPROVED';
        return { data: { ok: true, purchase_id: pu.id, team_code: team.team_code }, error: null };
      }

      if (fnName === 'settle_player_atomic') {
        const state = tables.auction_state.find((s) => s.room_id === args.p_room_id);
        if (!state || !state.current_player_id) {
          return { data: null, error: { message: 'No active player to settle.' } };
        }
        const playerId = state.current_player_id;
        const ap = tables.auction_players.find((a) => a.room_id === args.p_room_id && a.player_id === playerId);
        if (args.p_force_outcome !== 'UNSOLD' && state.highest_bidder_team_id) {
          const team = tables.teams.find((t) => t.id === state.highest_bidder_team_id)!;
          team.remaining_purse = Number(team.remaining_purse) - Number(state.highest_bid);
          team.purchased_count = Number(team.purchased_count) + 1;
          ap!.status = 'SOLD';
          ap!.sold_price = state.highest_bid;
          ap!.sold_team_id = team.id;
          tables.team_players.push({
            id: crypto.randomUUID(),
            room_id: args.p_room_id,
            team_id: team.id,
            player_id: playerId,
            purchase_price: state.highest_bid,
            acquisition_type: 'AUCTION',
            status: 'SOLD',
            is_reversed: false,
            created_at: new Date().toISOString(),
          });
          state.current_player_id = null;
          state.highest_bid = 0;
          state.highest_bidder_team_id = null;
          return { data: { ok: true, outcome: 'SOLD', player_id: playerId }, error: null };
        }
        ap!.status = 'UNSOLD';
        state.current_player_id = null;
        return { data: { ok: true, outcome: 'UNSOLD', player_id: playerId }, error: null };
      }

      return { data: null, error: { message: `Unknown RPC ${fnName}` } };
    },
  } as unknown as SupabaseClient;
}

describe('SupabaseAuctionService Repository Adapter', () => {
  it('creates rooms with 184 retained players, runs atomic bids & simultaneous SOLD protection, and enforces auth', async () => {
    const supabaseStub = createInMemorySupabaseStub();
    const svc = new SupabaseAuctionService(supabaseStub);

    const created = await svc.createRoom({ hostName: 'SupaHost', roomName: 'Supabase Cloud Room' });
    expect(created.snapshot.existing_squad_players).toHaveLength(184);
    expect(created.snapshot.teams.find((t) => t.team_code === 'CSK')!.remaining_purse_lakhs).toBe(2805);

    const cskPart = await svc.joinRoom({ roomCode: created.roomCode, displayName: 'SupaCSK' });
    await svc.selectTeam(created.roomId, cskPart.participantToken, 'CSK');

    // Retained player blocked from auction pool
    await expect(
      svc.addAuctionPlayer(created.roomId, created.hostToken, {
        playerName: 'Ruturaj Gaikwad',
        role: 'Batter',
        nationality: 'India',
        isOverseas: false,
        basePriceLakhs: 200,
      })
    ).rejects.toThrow(/existing squad/i);

    await svc.updateSettings(created.roomId, created.hostToken, { custom_participant_mode: true });
    await svc.addAuctionPlayer(created.roomId, created.hostToken, {
      playerName: 'Supa Test All-Rounder',
      role: 'All-rounder',
      nationality: 'India',
      isOverseas: false,
      basePriceLakhs: 200,
    });
    await svc.setPoolLock(created.roomId, created.hostToken, true);
    await svc.startAuction(created.roomId, created.hostToken);

    const bid = await svc.placeBid(created.roomId, cskPart.participantToken, 500);
    expect(bid.snapshot.room.current_bid_lakhs).toBe(500);

    // Simultaneous SOLD calls: only one settles
    const [s1, s2] = await Promise.allSettled([
      svc.settleCurrentPlayer(created.roomId, { hostToken: created.hostToken, forceOutcome: 'SOLD' }),
      svc.settleCurrentPlayer(created.roomId, { hostToken: created.hostToken, forceOutcome: 'SOLD' }),
    ]);
    expect([s1.status, s2.status].sort()).toEqual(['fulfilled', 'rejected']);

    const squad = await svc.getTeamSquad(created.roomId, 'CSK');
    expect(squad.retained_players).toHaveLength(19);
    expect(squad.purchased_players).toHaveLength(1);
    expect(squad.summary.remaining_purse_lakhs).toBe(2305);

    // Reverse purchase -> restores purse, squad count, and rejects duplicate reversal
    const purchaseId = squad.purchased_players[0].id;
    const afterReverse = await svc.reversePurchase(created.roomId, created.hostToken, purchaseId, 'Test reversal');
    expect(afterReverse.teams.find((t) => t.team_code === 'CSK')!.remaining_purse_lakhs).toBe(2805);
    expect(afterReverse.teams.find((t) => t.team_code === 'CSK')!.purchased_count).toBe(0);
    await expect(
      svc.reversePurchase(created.roomId, created.hostToken, purchaseId, 'Duplicate reversal')
    ).rejects.toThrow(/already been reversed/i);

    // Unauthorized participant access rejected
    await expect(svc.requireParticipantAccess(created.roomId, 'invalid-token')).rejects.toThrow(/not found/i);
  });

  it('verifies SQL migration files include RLS, fixed search_path, and service_role-only RPC grants', () => {
    const sql001 = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'database', 'supabase', '001_supabase_schema.sql'), 'utf8');
    const sql002 = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'database', 'supabase', '002_ipl_2027_retained_squads.sql'), 'utf8');
    const sql004 = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'database', 'supabase', '004_complete_rpc_and_settings.sql'), 'utf8');

    expect(sql001).toContain('SET search_path = public, pg_temp');
    expect(sql002).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql004).toContain('SET search_path = public, pg_temp');
    expect(sql004).toContain('DROP FUNCTION IF EXISTS public.place_bid_atomic(UUID, UUID, INTEGER)');
    expect(sql004).toContain('DROP FUNCTION IF EXISTS public.settle_player_atomic(UUID, TEXT)');
    expect(sql004).toContain("COALESCE(TRIM(p_participant_token), '') = ''");
    expect(sql004).toContain("COALESCE(TRIM(p_host_token), '') = ''");
    expect(sql004).toContain('REVOKE ALL ON FUNCTION public.place_bid_atomic(UUID, UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated');
    expect(sql004).toContain('REVOKE ALL ON FUNCTION public.settle_player_atomic(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated');
    expect(sql004).toContain('REVOKE ALL ON FUNCTION public.reverse_purchase_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated');
    expect(sql004).toContain('GRANT EXECUTE ON FUNCTION public.place_bid_atomic(UUID, UUID, INTEGER, TEXT) TO service_role');
  });
});
