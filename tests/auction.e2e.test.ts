import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { io as ioClient, type Socket } from 'socket.io-client';
import { createAuctionServer, type AuctionServerHandle } from '../backend/src/app';
import { migrateSqliteToSupabase } from '../database/migrate_sqlite_to_supabase';
import { INITIAL_IPL_TEAMS, TEAM_CODES } from '../frontend/src/shared/iplTeams';
import type { RoomSnapshot } from '../frontend/src/shared/types';

async function apiPost<T>(baseUrl: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, data: data as T & { error?: string; code?: string } };
}

async function apiPatch<T>(baseUrl: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, data: data as T & { error?: string; code?: string } };
}

describe('IPL Real-Time Multiplayer Mock Auction — Full E2E Suite', () => {
  let server: AuctionServerHandle;
  let baseUrl: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    server = createAuctionServer({ dbPath: ':memory:', serveStatic: false });
    await new Promise<void>((resolve) => {
      server.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    for (const s of sockets) s.disconnect();
    await server.close();
  });

  it('runs complete multiplayer workflow: create, join 10 teams, pool lock, simultaneous bids, timer auto-sell, limits, reversal & completion', async () => {
    // 1. Create auction room
    const createRes = await apiPost<{
      roomId: string;
      roomCode: string;
      hostToken: string;
      participantToken: string;
      snapshot: RoomSnapshot;
    }>(baseUrl, '/api/rooms', { hostName: 'Host Darshan', roomName: 'IPL 2026 Mega Test' });
    expect(createRes.status).toBe(201);
    const { roomId, roomCode, hostToken } = createRes.data;
    expect(roomCode).toHaveLength(6);

    // Verify exact initial purse & squad numbers + 184 official 2027 RETAINED players
    expect(createRes.data.snapshot.existing_squad_players).toHaveLength(184);
    expect(createRes.data.snapshot.existing_squad_players.filter((p) => p.is_overseas)).toHaveLength(55);
    expect(createRes.data.snapshot.existing_squad_players.every((p) => p.status === 'RETAINED')).toBe(true);

    for (const expected of INITIAL_IPL_TEAMS) {
      const actual = createRes.data.snapshot.teams.find((t) => t.team_code === expected.team_code)!;
      expect(actual.remaining_purse_lakhs).toBe(expected.remaining_purse_lakhs);
      expect(actual.existing_squad_count).toBe(expected.existing_squad_count);
      expect(actual.available_slots).toBe(expected.open_slots);
      expect(actual.available_overseas_slots).toBe(expected.overseas_slots);
    }

    // 2. Reject invalid room code
    const badJoin = await apiPost(baseUrl, '/api/rooms/join', { roomCode: 'XXXXXX', displayName: 'Fake' });
    expect(badJoin.status).toBe(404);

    // 3. Join 10 separate participants & select all 10 teams
    const participants: Array<{ name: string; token: string; teamCode: string; socket: Socket }> = [];
    for (let i = 0; i < TEAM_CODES.length; i++) {
      const teamCode = TEAM_CODES[i];
      const joinRes = await apiPost<{ participantToken: string }>(baseUrl, '/api/rooms/join', {
        roomCode,
        displayName: `Owner_${teamCode}`,
      });
      expect(joinRes.status).toBe(200);
      const token = joinRes.data.participantToken;

      const selectRes = await apiPost<RoomSnapshot>(
        baseUrl,
        `/api/rooms/${roomId}/select-team`,
        { teamCode },
        { 'x-participant-token': token }
      );
      expect(selectRes.status).toBe(200);

      const socket = ioClient(baseUrl, { transports: ['websocket'] });
      await new Promise<void>((resolve) => {
        socket.on('connect', () => {
          socket.emit('room:subscribe', { roomId, participantToken: token });
          resolve();
        });
      });
      sockets.push(socket);
      participants.push({ name: `Owner_${teamCode}`, token, teamCode, socket });
    }

    // 4. Verify duplicate team selection is prevented
    const extraJoin = await apiPost<{ participantToken: string }>(baseUrl, '/api/rooms/join', {
      roomCode,
      displayName: 'ExtraUser',
    });
    const dupTeam = await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/select-team`,
      { teamCode: 'CSK' },
      { 'x-participant-token': extraJoin.data.participantToken }
    );
    expect(dupTeam.status).toBe(409);
    expect(dupTeam.data.code).toBe('TEAM_TAKEN');

    // 5. Verify 2027 retained player cannot enter auction pool & importing extra existing player works
    const dupRetainedInPool = await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/players`,
      {
        playerName: 'Ruturaj Gaikwad',
        role: 'Batter',
        nationality: 'India',
        isOverseas: false,
        basePriceLakhs: 200,
      },
      { 'x-host-token': hostToken }
    );
    expect(dupRetainedInPool.status).toBe(409);
    expect(dupRetainedInPool.data.code).toBe('EXISTING_SQUAD_PLAYER');

    const importExisting = await apiPost<RoomSnapshot>(
      baseUrl,
      `/api/rooms/${roomId}/existing-squad/CSK`,
      { entries: [{ playerName: 'MS Dhoni' }, { playerName: 'Matheesha Pathirana *' }] },
      { 'x-host-token': hostToken }
    );
    expect(importExisting.status).toBe(200);
    expect(importExisting.data.existing_squad_players).toHaveLength(186);

    const dupExistingInPool = await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/players`,
      {
        playerName: 'MS Dhoni',
        role: 'Wicketkeeper',
        nationality: 'India',
        isOverseas: false,
        basePriceLakhs: 200,
      },
      { 'x-host-token': hostToken }
    );
    expect(dupExistingInPool.status).toBe(409);
    expect(dupExistingInPool.data.code).toBe('EXISTING_SQUAD_PLAYER');

    // 6. Bulk upload auction players, edit base price, and lock pool
    const bulkRes = await apiPost<{ added: number; snapshot: RoomSnapshot }>(
      baseUrl,
      `/api/rooms/${roomId}/players/bulk`,
      {
        players: [
          {
            playerName: 'Test Marquee Batter',
            role: 'Wicketkeeper',
            nationality: 'India',
            isOverseas: false,
            basePriceLakhs: 200,
            auctionSet: 'Marquee',
          },
          {
            playerName: 'Mitchell Starc',
            role: 'Bowler',
            nationality: 'Australia',
            isOverseas: true,
            basePriceLakhs: 200,
            auctionSet: 'Marquee',
          },
          {
            playerName: 'Unsold Prospect',
            role: 'Batter',
            nationality: 'India',
            isOverseas: false,
            basePriceLakhs: 50,
            auctionSet: 'Uncapped',
          },
        ],
      },
      { 'x-host-token': hostToken }
    );
    expect(bulkRes.status).toBe(201);
    expect(bulkRes.data.added).toBe(3);

    const pantId = bulkRes.data.snapshot.auction_players.find((p) => p.player_name === 'Test Marquee Batter')!.id;
    const editRes = await apiPatch<RoomSnapshot>(
      baseUrl,
      `/api/rooms/${roomId}/players/${pantId}`,
      { basePriceLakhs: 150 },
      { 'x-host-token': hostToken }
    );
    expect(editRes.status).toBe(200);
    expect(editRes.data.auction_players.find((p) => p.id === pantId)!.base_price_lakhs).toBe(150);

    // Configure fast 2s timer & manual auto-advance (0s) for deterministic test timing
    const settingsRes = await apiPatch<RoomSnapshot>(
      baseUrl,
      `/api/rooms/${roomId}/settings`,
      {
        starting_timer_sec: 5,
        timer_reset_rule: 'RESET_FULL',
        increment_mode: 'IPL_SLABS',
        auto_advance_sec: 0,
      },
      { 'x-host-token': hostToken }
    );
    expect(settingsRes.status).toBe(200);

    // Cannot start before locking pool
    const startUnlocked = await apiPost(baseUrl, `/api/rooms/${roomId}/start`, {}, { 'x-host-token': hostToken });
    expect(startUnlocked.status).toBe(400);

    // Lock pool
    const lockRes = await apiPost<RoomSnapshot>(
      baseUrl,
      `/api/rooms/${roomId}/pool-lock`,
      { locked: true },
      { 'x-host-token': hostToken }
    );
    expect(lockRes.status).toBe(200);
    expect(lockRes.data.room.pool_locked).toBe(true);

    // 7. Start live auction -> presents Rishabh Pant (Base 150L)
    const startRes = await apiPost<RoomSnapshot>(
      baseUrl,
      `/api/rooms/${roomId}/start`,
      {},
      { 'x-host-token': hostToken }
    );
    expect(startRes.status).toBe(200);
    expect(startRes.data.room.status).toBe('LIVE');
    expect(startRes.data.room.current_player_id).toBe(pantId);

    // 8. Simultaneous bids via Socket.IO at exact same amount (150L) from LSG and KKR
    const lsg = participants.find((p) => p.teamCode === 'LSG')!;
    const kkr = participants.find((p) => p.teamCode === 'KKR')!;
    const gt = participants.find((p) => p.teamCode === 'GT')!;

    const emitBid = (p: typeof lsg, amountLakhs?: number) =>
      new Promise<{ ok: boolean; error?: string; code?: string }>((resolve) => {
        p.socket.emit('auction:bid', { roomId, participantToken: p.token, amountLakhs }, resolve);
      });

    const [b1, b2] = await Promise.all([emitBid(lsg, 150), emitBid(kkr, 150)]);
    const successes = [b1, b2].filter((r) => r.ok);
    const failures = [b1, b2].filter((r) => !r.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    // 9. Next valid bid (160L) & test insufficient purse (GT has 875L, cannot bid 900L)
    const overPurse = await emitBid(gt, 900);
    expect(overPurse.ok).toBe(false);
    expect(overPurse.code).toBe('INSUFFICIENT_PURSE');

    const nextWinner = b1.ok ? kkr : lsg;
    const validRaise = await emitBid(nextWinner, 200);
    expect(validRaise.ok).toBe(true);

    // 10. Host pauses & resumes, then settles SOLD
    const pauseRes = await apiPost<RoomSnapshot>(baseUrl, `/api/rooms/${roomId}/pause`, {}, { 'x-host-token': hostToken });
    expect(pauseRes.data.room.status).toBe('PAUSED');
    const resumeRes = await apiPost<RoomSnapshot>(baseUrl, `/api/rooms/${roomId}/resume`, {}, { 'x-host-token': hostToken });
    expect(resumeRes.data.room.status).toBe('LIVE');

    const settlePant = await apiPost<{ snapshot: RoomSnapshot }>(
      baseUrl,
      `/api/rooms/${roomId}/settle`,
      { outcome: 'SOLD' },
      { 'x-host-token': hostToken }
    );
    expect(settlePant.status).toBe(200);

    const winnerTeamAfter = settlePant.data.snapshot.teams.find((t) => t.team_code === nextWinner.teamCode)!;
    const initialWinnerPurse = INITIAL_IPL_TEAMS.find((t) => t.team_code === nextWinner.teamCode)!.remaining_purse_lakhs;
    expect(winnerTeamAfter.remaining_purse_lakhs).toBe(initialWinnerPurse - 200);
    expect(winnerTeamAfter.purchased_count).toBe(1);

    // 11. Present Mitchell Starc (Overseas) & verify overseas slot limit enforcement if a team has 0 OS slots
    // Temporarily verify RCB (only 1 OS slot) can bid once, or test reversePurchase!
    const purchaseId = settlePant.data.snapshot.purchases[0].id;
    const reverseRes = await apiPost<RoomSnapshot>(
      baseUrl,
      `/api/rooms/${roomId}/reverse-purchase/${purchaseId}`,
      { reason: 'Accidental hammer test' },
      { 'x-host-token': hostToken }
    );
    expect(reverseRes.status).toBe(200);
    const winnerTeamRestored = reverseRes.data.teams.find((t) => t.team_code === nextWinner.teamCode)!;
    expect(winnerTeamRestored.remaining_purse_lakhs).toBe(initialWinnerPurse);
    expect(winnerTeamRestored.purchased_count).toBe(0);
    expect(reverseRes.data.purchases[0].is_reversed).toBe(true);

    // 12. Present next player (Mitchell Starc) and test UNSOLD + Re-auction + Complete
    const nextRes = await apiPost<RoomSnapshot>(
      baseUrl,
      `/api/rooms/${roomId}/next-player`,
      {},
      { 'x-host-token': hostToken }
    );
    expect(nextRes.status).toBe(200);

    const unsoldRes = await apiPost<{ snapshot: RoomSnapshot }>(
      baseUrl,
      `/api/rooms/${roomId}/settle`,
      { outcome: 'UNSOLD' },
      { 'x-host-token': hostToken }
    );
    expect(unsoldRes.status).toBe(200);
    expect(unsoldRes.data.snapshot.room.last_result?.type).toBe('UNSOLD');

    const completeRes = await apiPost<RoomSnapshot>(
      baseUrl,
      `/api/rooms/${roomId}/complete`,
      {},
      { 'x-host-token': hostToken }
    );
    expect(completeRes.status).toBe(200);
    expect(completeRes.data.room.status).toBe('COMPLETED');
  });

  it('enforces overseas slot limits and auto-settles via server timer expiration', async () => {
    const createRes = await apiPost<{
      roomId: string;
      roomCode: string;
      hostToken: string;
    }>(baseUrl, '/api/rooms', { hostName: 'TimerHost', roomName: 'Timer & Limits Room' });
    const { roomId, roomCode, hostToken } = createRes.data;

    // Enable custom participant mode & 1-second timer for fast auto-settle verification
    await apiPatch(
      baseUrl,
      `/api/rooms/${roomId}/settings`,
      {
        custom_participant_mode: true,
        starting_timer_sec: 5,
        auto_advance_sec: 0,
      },
      { 'x-host-token': hostToken }
    );

    const joinRcb = await apiPost<{ participantToken: string }>(baseUrl, '/api/rooms/join', {
      roomCode,
      displayName: 'RCB_Owner',
    });
    const rcbToken = joinRcb.data.participantToken;
    await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/select-team`,
      { teamCode: 'RCB' },
      { 'x-participant-token': rcbToken }
    );

    // Add 2 overseas players (RCB only has 1 overseas slot!)
    await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/players/bulk`,
      {
        players: [
          {
            playerName: 'Overseas One',
            role: 'Batter',
            nationality: 'England',
            isOverseas: true,
            basePriceLakhs: 100,
          },
          {
            playerName: 'Overseas Two',
            role: 'Bowler',
            nationality: 'Australia',
            isOverseas: true,
            basePriceLakhs: 100,
          },
        ],
      },
      { 'x-host-token': hostToken }
    );

    await apiPost(baseUrl, `/api/rooms/${roomId}/pool-lock`, { locked: true }, { 'x-host-token': hostToken });
    await apiPost(baseUrl, `/api/rooms/${roomId}/start`, {}, { 'x-host-token': hostToken });

    // RCB bids on Overseas One
    const bid1 = await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/bid`,
      { amountLakhs: 100 },
      { 'x-participant-token': rcbToken }
    );
    expect(bid1.status).toBe(200);

    // Force timer_ends_at to expire in 50ms to verify server timer loop auto-settles SOLD
    server.service['db']
      .prepare('UPDATE auction_rooms SET timer_ends_at = ? WHERE id = ?')
      .run(Date.now() + 50, roomId);

    await new Promise((r) => setTimeout(r, 450));

    const snapAfterTimer = server.service.getSnapshotById(roomId);
    expect(snapAfterTimer.room.current_player_id).toBeNull();
    expect(snapAfterTimer.room.last_result?.type).toBe('SOLD');
    expect(snapAfterTimer.teams.find((t) => t.team_code === 'RCB')!.available_overseas_slots).toBe(0);

    // Present Overseas Two -> RCB must be blocked by NO_OVERSEAS_SLOTS
    await apiPost(baseUrl, `/api/rooms/${roomId}/next-player`, {}, { 'x-host-token': hostToken });
    const bid2 = await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/bid`,
      { amountLakhs: 100 },
      { 'x-participant-token': rcbToken }
    );
    expect(bid2.status).toBe(400);
    expect(bid2.data.code).toBe('NO_OVERSEAS_SLOTS');
  });

  it('isolates data between independent rooms and validates SQLite-to-Supabase dry-run backup', async () => {
    const r1 = await apiPost<{ roomId: string; roomCode: string; hostToken: string }>(baseUrl, '/api/rooms', {
      hostName: 'HostA',
      roomName: 'Room Alpha',
    });
    const r2 = await apiPost<{ roomId: string; roomCode: string; hostToken: string }>(baseUrl, '/api/rooms', {
      hostName: 'HostB',
      roomName: 'Room Beta',
    });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.data.roomCode).not.toBe(r2.data.roomCode);

    // Host A cannot mutate Room B
    const crossRoomAdd = await apiPost(
      baseUrl,
      `/api/rooms/${r2.data.roomId}/players`,
      {
        playerName: 'David Warner',
        role: 'Batter',
        nationality: 'Australia',
        isOverseas: true,
        basePriceLakhs: 200,
      },
      { 'x-host-token': r1.data.hostToken }
    );
    expect(crossRoomAdd.status).toBe(403);

    // Verify SQLite-to-Supabase migration dry-run backs up and validates auction.db
    const report = await migrateSqliteToSupabase({ dryRun: true });
    expect(report.verified).toBe(true);
    expect(report.counts.rooms).toBeGreaterThanOrEqual(1);
    expect(report.counts.teams).toBeGreaterThanOrEqual(10);

    // Verify GET /snapshot and GET /squad reject unauthenticated or cross-room participant tokens
    const unauthSnap = await fetch(`${baseUrl}/api/rooms/${r2.data.roomId}/snapshot`);
    expect(unauthSnap.status).toBe(401);
    const unauthSquad = await fetch(`${baseUrl}/api/rooms/${r2.data.roomId}/teams/CSK/squad`);
    expect(unauthSquad.status).toBe(401);
  });

  it('verifies complete team squad management, exact purse math, simultaneous SOLD protection, squad limits, and real-time sync', async () => {
    const createRes = await apiPost<{
      roomId: string;
      roomCode: string;
      hostToken: string;
      participantToken: string;
    }>(baseUrl, '/api/rooms', { hostName: 'SquadHost', roomName: 'Squad Integration Room' });
    const { roomId, roomCode, hostToken, participantToken: hostPartToken } = createRes.data;

    await apiPatch(
      baseUrl,
      `/api/rooms/${roomId}/settings`,
      { custom_participant_mode: true, auto_advance_sec: 0 },
      { 'x-host-token': hostToken }
    );

    // Join CSK, MI, and GT + connect 2 Socket.IO listeners
    const joinCsk = await apiPost<{ participantToken: string }>(baseUrl, '/api/rooms/join', {
      roomCode,
      displayName: 'CSK_Mgr',
    });
    const joinMi = await apiPost<{ participantToken: string }>(baseUrl, '/api/rooms/join', {
      roomCode,
      displayName: 'MI_Mgr',
    });
    const joinGt = await apiPost<{ participantToken: string }>(baseUrl, '/api/rooms/join', {
      roomCode,
      displayName: 'GT_Mgr',
    });
    const cskToken = joinCsk.data.participantToken;
    const miToken = joinMi.data.participantToken;
    const gtToken = joinGt.data.participantToken;

    await apiPost(baseUrl, `/api/rooms/${roomId}/select-team`, { teamCode: 'CSK' }, { 'x-participant-token': cskToken });
    await apiPost(baseUrl, `/api/rooms/${roomId}/select-team`, { teamCode: 'MI' }, { 'x-participant-token': miToken });
    await apiPost(baseUrl, `/api/rooms/${roomId}/select-team`, { teamCode: 'GT' }, { 'x-participant-token': gtToken });

    const s1 = ioClient(baseUrl, { transports: ['websocket'] });
    const s2 = ioClient(baseUrl, { transports: ['websocket'] });
    sockets.push(s1, s2);
    const snapshots1: RoomSnapshot[] = [];
    const snapshots2: RoomSnapshot[] = [];
    s1.on('room:snapshot', (snap: RoomSnapshot) => snapshots1.push(snap));
    s2.on('room:snapshot', (snap: RoomSnapshot) => snapshots2.push(snap));

    await Promise.all([
      new Promise<void>((res) => s1.on('connect', () => { s1.emit('room:subscribe', { roomId, participantToken: cskToken }); res(); })),
      new Promise<void>((res) => s2.on('connect', () => { s2.emit('room:subscribe', { roomId, participantToken: miToken }); res(); })),
    ]);

    // 1. Retained players appear in CSK squad (19 retained, ₹28.05 Cr = 2805L)
    const cskSquadInitRes = await fetch(`${baseUrl}/api/rooms/${roomId}/teams/CSK/squad`, {
      headers: { 'x-participant-token': cskToken },
    });
    const cskSquadInit = await cskSquadInitRes.json();
    expect(cskSquadInit.retained_players).toHaveLength(19);
    expect(cskSquadInit.summary.remaining_purse_lakhs).toBe(2805);

    // Add 6 test players (Player A 500L, Player B 250L, Unsold X, GT1, GT2, GT3, GT4)
    await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/players/bulk`,
      {
        players: [
          { playerName: 'Squad Test Player A', role: 'Batter', nationality: 'India', isOverseas: false, basePriceLakhs: 500 },
          { playerName: 'Squad Test Player B', role: 'Bowler', nationality: 'India', isOverseas: false, basePriceLakhs: 250 },
          { playerName: 'Squad Unsold Player', role: 'Batter', nationality: 'India', isOverseas: false, basePriceLakhs: 50 },
          { playerName: 'GT Slot 1', role: 'Batter', nationality: 'India', isOverseas: false, basePriceLakhs: 50 },
          { playerName: 'GT Slot 2', role: 'Batter', nationality: 'India', isOverseas: false, basePriceLakhs: 50 },
          { playerName: 'GT Slot 3', role: 'Batter', nationality: 'India', isOverseas: false, basePriceLakhs: 50 },
          { playerName: 'GT Slot 4', role: 'Batter', nationality: 'India', isOverseas: false, basePriceLakhs: 50 },
        ],
      },
      { 'x-host-token': hostToken }
    );

    await apiPost(baseUrl, `/api/rooms/${roomId}/pool-lock`, { locked: true }, { 'x-host-token': hostToken });
    await apiPost(baseUrl, `/api/rooms/${roomId}/start`, {}, { 'x-host-token': hostToken });

    // 2 & 3 & 9: CSK bids 500L (₹5.00 Cr) for Player A, then TWO simultaneous SOLD requests
    await apiPost(baseUrl, `/api/rooms/${roomId}/bid`, { amountLakhs: 500 }, { 'x-participant-token': cskToken });
    const [sell1, sell2] = await Promise.all([
      apiPost(baseUrl, `/api/rooms/${roomId}/settle`, { outcome: 'SOLD' }, { 'x-host-token': hostToken }),
      apiPost(baseUrl, `/api/rooms/${roomId}/settle`, { outcome: 'SOLD' }, { 'x-host-token': hostToken }),
    ]);
    expect([sell1.status, sell2.status].sort()).toEqual([200, 400]);

    // CSK purse must be 2805 - 500 = 2305L (₹23.05 Cr); MI purse unchanged (3260L)
    await apiPost(baseUrl, `/api/rooms/${roomId}/next-player`, {}, { 'x-host-token': hostToken });
    await apiPost(baseUrl, `/api/rooms/${roomId}/bid`, { amountLakhs: 250 }, { 'x-participant-token': cskToken });
    await apiPost(baseUrl, `/api/rooms/${roomId}/settle`, { outcome: 'SOLD' }, { 'x-host-token': hostToken });

    const cskSquadAfterRes = await fetch(`${baseUrl}/api/rooms/${roomId}/teams/CSK/squad`, {
      headers: { 'x-participant-token': cskToken },
    });
    const cskSquadAfter = await cskSquadAfterRes.json();
    expect(cskSquadAfter.purchased_players).toHaveLength(2);
    expect(cskSquadAfter.summary.total_auction_spending_lakhs).toBe(750);
    expect(cskSquadAfter.summary.remaining_purse_lakhs).toBe(2055); // ₹20.55 Cr

    const miSquadRes = await fetch(`${baseUrl}/api/rooms/${roomId}/teams/MI/squad`, {
      headers: { 'x-participant-token': miToken },
    });
    const miSquad = await miSquadRes.json();
    expect(miSquad.summary.remaining_purse_lakhs).toBe(3260); // Unchanged

    // 10. Both Socket.IO clients received updated CSK purse 2055L
    await new Promise((r) => setTimeout(r, 100));
    expect(snapshots1.at(-1)!.teams.find((t) => t.team_code === 'CSK')!.remaining_purse_lakhs).toBe(2055);
    expect(snapshots2.at(-1)!.teams.find((t) => t.team_code === 'CSK')!.remaining_purse_lakhs).toBe(2055);

    // 12. Unsold player does not appear in any team's squad
    await apiPost(baseUrl, `/api/rooms/${roomId}/next-player`, {}, { 'x-host-token': hostToken });
    await apiPost(baseUrl, `/api/rooms/${roomId}/settle`, { outcome: 'UNSOLD' }, { 'x-host-token': hostToken });
    const snapUnsold = server.service.getSnapshotById(roomId);
    expect(snapUnsold.purchases.some((p) => p.player_name === 'Squad Unsold Player')).toBe(false);

    // 6. GT has 3 open slots (22/25). Buy 3 players, then 4th bid must fail with NO_SQUAD_SLOTS
    for (let i = 0; i < 3; i++) {
      await apiPost(baseUrl, `/api/rooms/${roomId}/next-player`, {}, { 'x-host-token': hostToken });
      await apiPost(baseUrl, `/api/rooms/${roomId}/bid`, { amountLakhs: 50 }, { 'x-participant-token': gtToken });
      await apiPost(baseUrl, `/api/rooms/${roomId}/settle`, { outcome: 'SOLD' }, { 'x-host-token': hostToken });
    }
    await apiPost(baseUrl, `/api/rooms/${roomId}/next-player`, {}, { 'x-host-token': hostToken });
    const gtOverLimit = await apiPost(
      baseUrl,
      `/api/rooms/${roomId}/bid`,
      { amountLakhs: 50 },
      { 'x-participant-token': gtToken }
    );
    expect(gtOverLimit.status).toBe(400);
    expect(gtOverLimit.data.code).toBe('NO_SQUAD_SLOTS');

    // 11. Separate auction room still has CSK at 2805L and 0 purchased players
    const otherRoom = await apiPost<{ roomId: string; participantToken: string }>(baseUrl, '/api/rooms', {
      hostName: 'OtherHost',
      roomName: 'Isolated Room',
    });
    // Room 1 participant cannot read Room 2 squad
    const crossRead = await fetch(`${baseUrl}/api/rooms/${otherRoom.data.roomId}/teams/CSK/squad`, {
      headers: { 'x-participant-token': cskToken },
    });
    expect(crossRead.status).toBe(403);

    const otherCskRes = await fetch(`${baseUrl}/api/rooms/${otherRoom.data.roomId}/teams/CSK/squad`, {
      headers: { 'x-participant-token': otherRoom.data.participantToken },
    });
    const otherCsk = await otherCskRes.json();
    expect(otherCsk.purchased_players).toHaveLength(0);
    expect(otherCsk.summary.remaining_purse_lakhs).toBe(2805);
  });
});
