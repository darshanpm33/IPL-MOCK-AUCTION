import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { withImmediateTransaction } from '../config/db';
import type { IAuctionService } from './auctionServiceTypes';
import {
  INITIAL_IPL_TEAMS,
  getMinimumNextBidLakhs,
  normalizePlayerName,
} from '../../../frontend/src/shared/iplTeams';
import type {
  AuctionEvent,
  AuctionPlayer,
  AuctionRoom,
  AuctionSettings,
  BidRecord,
  ExistingSquadPlayer,
  LastAuctionResult,
  Participant,
  PlayerRole,
  PlayerStats,
  PurchaseRecord,
  RoomSnapshot,
  TeamCode,
  TeamState,
} from '../../../frontend/src/shared/types';

export class AuctionError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 400, code = 'AUCTION_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function generateId(): string {
  return crypto.randomUUID();
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

const VALID_ROLES: PlayerRole[] = ['Batter', 'Bowler', 'All-rounder', 'Wicketkeeper'];

export function parsePlayerRole(raw: string): PlayerRole {
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'batter' || cleaned === 'batsman' || cleaned === 'bat') return 'Batter';
  if (cleaned === 'bowler' || cleaned === 'bowl') return 'Bowler';
  if (cleaned === 'all-rounder' || cleaned === 'allrounder' || cleaned === 'all rounder' || cleaned === 'ar') {
    return 'All-rounder';
  }
  if (cleaned === 'wicketkeeper' || cleaned === 'wicket-keeper' || cleaned === 'wk' || cleaned === 'keeper') {
    return 'Wicketkeeper';
  }
  throw new AuctionError(`Invalid player role "${raw}". Must be one of: ${VALID_ROLES.join(', ')}`);
}

export class AuctionService implements IAuctionService {
  readonly backendName = 'sqlite' as const;
  constructor(private db: DatabaseSync) {}

  requireParticipantAccess(roomId: string, participantToken: string): void {
    this.requireParticipant(roomId, participantToken);
  }

  private logEvent(
    roomId: string,
    eventType: string,
    actorName: string,
    message: string,
    metadata: Record<string, unknown> = {}
  ): void {
    this.db
      .prepare(
        `INSERT INTO auction_events (id, room_id, event_type, actor_name, message, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(generateId(), roomId, eventType, actorName, message, JSON.stringify(metadata), Date.now());
  }

  private getRoomByCodeOrThrow(roomCode: string): Record<string, unknown> {
    const code = roomCode.trim().toUpperCase();
    if (!code) throw new AuctionError('Room joining code is required.', 400, 'INVALID_ROOM_CODE');
    const room = this.db
      .prepare('SELECT * FROM auction_rooms WHERE room_code = ?')
      .get(code) as Record<string, unknown> | undefined;
    if (!room) {
      throw new AuctionError(`Invalid room code "${code}". No auction room found.`, 404, 'ROOM_NOT_FOUND');
    }
    return room;
  }

  private getRoomByIdOrThrow(roomId: string): Record<string, unknown> {
    const room = this.db
      .prepare('SELECT * FROM auction_rooms WHERE id = ?')
      .get(roomId) as Record<string, unknown> | undefined;
    if (!room) throw new AuctionError('Auction room not found.', 404, 'ROOM_NOT_FOUND');
    return room;
  }

  private requireHost(roomId: string, hostToken: string): Record<string, unknown> {
    const room = this.getRoomByIdOrThrow(roomId);
    if (!hostToken || room.host_token !== hostToken) {
      throw new AuctionError('Unauthorized: Only the auction host can perform this action.', 403, 'HOST_ONLY');
    }
    return room;
  }

  private requireParticipant(roomId: string, participantToken: string): Record<string, unknown> {
    if (!participantToken) {
      throw new AuctionError('Participant authentication token is required.', 401, 'UNAUTHORIZED');
    }
    const participant = this.db
      .prepare('SELECT * FROM participants WHERE room_id = ? AND participant_token = ?')
      .get(roomId, participantToken) as Record<string, unknown> | undefined;
    if (!participant) {
      throw new AuctionError('Participant session not found in this room.', 403, 'FORBIDDEN');
    }
    return participant;
  }

  createRoom(input: { hostName: string; roomName: string }): {
    roomCode: string;
    roomId: string;
    hostToken: string;
    participantToken: string;
    participantId: string;
    snapshot: RoomSnapshot;
  } {
    const hostName = input.hostName.trim();
    const roomName = input.roomName.trim();
    if (!hostName) throw new AuctionError('Host display name is required.');
    if (!roomName) throw new AuctionError('Auction/room name is required.');

    return withImmediateTransaction(this.db, () => {
      let roomCode = generateRoomCode();
      for (let attempt = 0; attempt < 15; attempt++) {
        const existing = this.db
          .prepare('SELECT id FROM auction_rooms WHERE room_code = ?')
          .get(roomCode);
        if (!existing) break;
        roomCode = generateRoomCode();
      }

      const now = Date.now();
      const roomId = generateId();
      const hostToken = crypto.randomBytes(24).toString('hex');
      const participantToken = crypto.randomBytes(24).toString('hex');
      const participantId = generateId();

      this.db
        .prepare(
          `INSERT INTO auction_rooms (
            id, room_code, room_name, host_name, host_token, status, pool_locked,
            custom_participant_mode, current_bid_lakhs, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'LOBBY', 0, 0, 0, ?, ?)`
        )
        .run(roomId, roomCode, roomName, hostName, hostToken, now, now);

      this.db
        .prepare(
          `INSERT INTO auction_settings (
            room_id, starting_timer_sec, timer_reset_rule, timer_extend_sec,
            min_bid_increment_lakhs, increment_mode, presentation_order,
            max_squad_size, max_overseas, auto_advance_sec, custom_rules_note
          ) VALUES (?, 30, 'RESET_FULL', 10, 20, 'IPL_SLABS', 'SET_ORDER', 25, 8, 4, '')`
        )
        .run(roomId);

      this.db
        .prepare(
          `INSERT INTO participants (
            id, room_id, display_name, participant_token, role, team_code, is_connected, last_seen_at, created_at
          ) VALUES (?, ?, ?, ?, 'HOST', NULL, 1, ?, ?)`
        )
        .run(participantId, roomId, hostName, participantToken, now, now);

      const insertTeam = this.db.prepare(
        `INSERT INTO teams (
          id, room_id, team_code, team_name, primary_color, secondary_color,
          initial_purse_lakhs, remaining_purse_lakhs, existing_squad_count, existing_overseas_count,
          max_squad_size, max_overseas, purchased_count, purchased_overseas_count, owner_participant_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL)`
      );

      for (const team of INITIAL_IPL_TEAMS) {
        insertTeam.run(
          generateId(),
          roomId,
          team.team_code,
          team.team_name,
          team.primary_color,
          team.secondary_color,
          team.remaining_purse_lakhs,
          team.remaining_purse_lakhs,
          team.existing_squad_count,
          team.existing_overseas_count,
          team.max_squad_size,
          team.max_overseas
        );
      }

      // Seed official 2027 retained players for this room from DB template (never deducts salary again)
      const templates = this.db
        .prepare('SELECT * FROM retained_squad_templates ORDER BY id ASC')
        .all() as Array<Record<string, unknown>>;

      const insertExisting = this.db.prepare(
        `INSERT INTO existing_squad_players (
          id, room_id, team_code, player_name, normalized_name, is_overseas, is_traded, role, nationality, salary_lakhs, status, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, '', ?)`
      );

      for (const tpl of templates) {
        insertExisting.run(
          generateId(),
          roomId,
          tpl.team_code as string,
          tpl.player_name as string,
          tpl.normalized_name as string,
          tpl.is_overseas as number,
          tpl.is_traded as number,
          (tpl.role as string | null) ?? '',
          tpl.salary_lakhs as number,
          (tpl.status as string) || 'RETAINED',
          now
        );
      }

      this.logEvent(roomId, 'ROOM_CREATED', hostName, `Created auction room "${roomName}" (${roomCode}).`);

      return {
        roomCode,
        roomId,
        hostToken,
        participantToken,
        participantId,
        snapshot: this.getSnapshotById(roomId),
      };
    });
  }

  joinRoom(input: {
    roomCode: string;
    displayName: string;
    existingParticipantToken?: string;
  }): {
    roomId: string;
    roomCode: string;
    participantId: string;
    participantToken: string;
    role: 'HOST' | 'PARTICIPANT';
    hostToken?: string;
    snapshot: RoomSnapshot;
  } {
    const displayName = input.displayName.trim();
    if (!displayName && !input.existingParticipantToken) {
      throw new AuctionError('Display name is required.');
    }

    return withImmediateTransaction(this.db, () => {
      const room = this.getRoomByCodeOrThrow(input.roomCode);
      const roomId = room.id as string;
      const now = Date.now();

      if (input.existingParticipantToken) {
        const existing = this.db
          .prepare('SELECT * FROM participants WHERE room_id = ? AND participant_token = ?')
          .get(roomId, input.existingParticipantToken) as Record<string, unknown> | undefined;
        if (existing) {
          this.db
            .prepare('UPDATE participants SET is_connected = 1, last_seen_at = ? WHERE id = ?')
            .run(now, existing.id as string);
          return {
            roomId,
            roomCode: room.room_code as string,
            participantId: existing.id as string,
            participantToken: existing.participant_token as string,
            role: existing.role as 'HOST' | 'PARTICIPANT',
            hostToken: existing.role === 'HOST' ? (room.host_token as string) : undefined,
            snapshot: this.getSnapshotById(roomId),
          };
        }
      }

      const duplicateName = this.db
        .prepare('SELECT id FROM participants WHERE room_id = ? AND LOWER(display_name) = LOWER(?)')
        .get(roomId, displayName);
      if (duplicateName) {
        throw new AuctionError(
          `Display name "${displayName}" is already taken in this room. Please choose another name.`,
          409,
          'DUPLICATE_NAME'
        );
      }

      const participantId = generateId();
      const participantToken = crypto.randomBytes(24).toString('hex');

      this.db
        .prepare(
          `INSERT INTO participants (
            id, room_id, display_name, participant_token, role, team_code, is_connected, last_seen_at, created_at
          ) VALUES (?, ?, ?, ?, 'PARTICIPANT', NULL, 1, ?, ?)`
        )
        .run(participantId, roomId, displayName, participantToken, now, now);

      this.logEvent(roomId, 'PARTICIPANT_JOINED', displayName, `${displayName} joined the waiting lobby.`);

      return {
        roomId,
        roomCode: room.room_code as string,
        participantId,
        participantToken,
        role: 'PARTICIPANT',
        snapshot: this.getSnapshotById(roomId),
      };
    });
  }

  reconnectSession(roomCode: string, participantToken: string): {
    roomId: string;
    participant: Participant;
    hostToken?: string;
    snapshot: RoomSnapshot;
  } {
    const room = this.getRoomByCodeOrThrow(roomCode);
    const roomId = room.id as string;
    const participantRow = this.requireParticipant(roomId, participantToken);

    this.db
      .prepare('UPDATE participants SET is_connected = 1, last_seen_at = ? WHERE id = ?')
      .run(Date.now(), participantRow.id as string);

    const snapshot = this.getSnapshotById(roomId);
    const participant = snapshot.participants.find((p) => p.id === participantRow.id)!;

    return {
      roomId,
      participant,
      hostToken: participant.role === 'HOST' ? (room.host_token as string) : undefined,
      snapshot,
    };
  }

  setParticipantConnection(participantToken: string, connected: boolean): string | null {
    const row = this.db
      .prepare('SELECT id, room_id FROM participants WHERE participant_token = ?')
      .get(participantToken) as { id: string; room_id: string } | undefined;
    if (!row) return null;
    this.db
      .prepare('UPDATE participants SET is_connected = ?, last_seen_at = ? WHERE id = ?')
      .run(connected ? 1 : 0, Date.now(), row.id);
    return row.room_id;
  }

  selectTeam(roomId: string, participantToken: string, teamCode: TeamCode | null): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.getRoomByIdOrThrow(roomId);
      if (room.status !== 'LOBBY') {
        throw new AuctionError('Team selection is locked once the auction has started.', 400, 'AUCTION_STARTED');
      }
      const participant = this.requireParticipant(roomId, participantToken);
      const participantId = participant.id as string;

      if (teamCode === null) {
        this.db
          .prepare('UPDATE teams SET owner_participant_id = NULL WHERE room_id = ? AND owner_participant_id = ?')
          .run(roomId, participantId);
        this.db.prepare('UPDATE participants SET team_code = NULL WHERE id = ?').run(participantId);
        this.logEvent(
          roomId,
          'TEAM_RELEASED',
          participant.display_name as string,
          `${participant.display_name} released their team selection.`
        );
        return this.getSnapshotById(roomId);
      }

      const targetTeam = this.db
        .prepare('SELECT * FROM teams WHERE room_id = ? AND team_code = ?')
        .get(roomId, teamCode) as Record<string, unknown> | undefined;
      if (!targetTeam) {
        throw new AuctionError(`Team "${teamCode}" not found.`, 404, 'TEAM_NOT_FOUND');
      }

      if (targetTeam.owner_participant_id && targetTeam.owner_participant_id !== participantId) {
        throw new AuctionError(
          `${targetTeam.team_name} (${teamCode}) is already taken by another participant.`,
          409,
          'TEAM_TAKEN'
        );
      }

      // Clear any previous team held by this participant
      this.db
        .prepare('UPDATE teams SET owner_participant_id = NULL WHERE room_id = ? AND owner_participant_id = ?')
        .run(roomId, participantId);

      // Assign new team atomically
      this.db
        .prepare('UPDATE teams SET owner_participant_id = ? WHERE id = ?')
        .run(participantId, targetTeam.id as string);
      this.db
        .prepare('UPDATE participants SET team_code = ? WHERE id = ?')
        .run(teamCode, participantId);

      this.logEvent(
        roomId,
        'TEAM_SELECTED',
        participant.display_name as string,
        `${participant.display_name} selected ${targetTeam.team_name} (${teamCode}).`,
        { teamCode }
      );

      return this.getSnapshotById(roomId);
    });
  }

  updateTeamInitials(
    roomId: string,
    hostToken: string,
    teamCode: TeamCode,
    updates: {
      remainingPurseLakhs: number;
      existingSquadCount: number;
      openSlots: number;
      overseasSlots: number;
    }
  ): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.status !== 'LOBBY') {
        throw new AuctionError('Cannot modify initial team values after the auction has started.');
      }
      if (!Number.isInteger(updates.remainingPurseLakhs) || updates.remainingPurseLakhs < 0) {
        throw new AuctionError('Remaining purse must be a valid non-negative integer in Lakhs.');
      }
      if (!Number.isInteger(updates.existingSquadCount) || updates.existingSquadCount < 0) {
        throw new AuctionError('Existing squad count must be a non-negative integer.');
      }
      if (!Number.isInteger(updates.openSlots) || updates.openSlots < 0) {
        throw new AuctionError('Open slots must be a non-negative integer.');
      }
      if (!Number.isInteger(updates.overseasSlots) || updates.overseasSlots < 0) {
        throw new AuctionError('Overseas slots must be a non-negative integer.');
      }

      const maxSquadSize = updates.existingSquadCount + updates.openSlots;
      const maxOverseas = Math.max(8, updates.overseasSlots);
      const existingOverseasCount = Math.max(0, maxOverseas - updates.overseasSlots);

      const res = this.db
        .prepare(
          `UPDATE teams SET
            initial_purse_lakhs = ?,
            remaining_purse_lakhs = ?,
            existing_squad_count = ?,
            existing_overseas_count = ?,
            max_squad_size = ?,
            max_overseas = ?
          WHERE room_id = ? AND team_code = ?`
        )
        .run(
          updates.remainingPurseLakhs,
          updates.remainingPurseLakhs,
          updates.existingSquadCount,
          existingOverseasCount,
          maxSquadSize,
          maxOverseas,
          roomId,
          teamCode
        );

      if (res.changes === 0) throw new AuctionError(`Team "${teamCode}" not found.`, 404);

      this.logEvent(
        roomId,
        'TEAM_MODIFIED',
        room.host_name as string,
        `Host updated ${teamCode} opening purse/squad configuration.`
      );
      return this.getSnapshotById(roomId);
    });
  }

  importExistingSquadPlayers(
    roomId: string,
    hostToken: string,
    teamCode: TeamCode,
    entries: Array<{
      playerName: string;
      isOverseas?: boolean;
      isTraded?: boolean;
      role?: string;
      nationality?: string;
    }>,
    replaceTeamExisting = false
  ): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.status !== 'LOBBY') {
        throw new AuctionError('Cannot modify existing squad lists after the auction has started.');
      }

      if (replaceTeamExisting) {
        this.db
          .prepare('DELETE FROM existing_squad_players WHERE room_id = ? AND team_code = ?')
          .run(roomId, teamCode);
      }

      const insertStmt = this.db.prepare(
        `INSERT INTO existing_squad_players (
          id, room_id, team_code, player_name, normalized_name, is_overseas, is_traded, role, nationality, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`
      );

      let added = 0;
      const now = Date.now();
      for (const raw of entries) {
        const rawName = raw.playerName.trim();
        if (!rawName) continue;
        const hasStar = rawName.includes('*');
        const hasTraded = /\(T\)/i.test(rawName);
        const cleanName = rawName.replace(/\*/g, '').replace(/\(T\)/gi, '').replace(/\s+/g, ' ').trim();
        const normalized = normalizePlayerName(cleanName);
        if (!normalized) continue;

        const existingConflict = this.db
          .prepare('SELECT team_code FROM existing_squad_players WHERE room_id = ? AND normalized_name = ?')
          .get(roomId, normalized) as { team_code: string } | undefined;
        if (existingConflict) {
          throw new AuctionError(
            `Player "${cleanName}" is already in existing squad for ${existingConflict.team_code}.`,
            409
          );
        }

        const poolConflict = this.db
          .prepare('SELECT id FROM auction_players WHERE room_id = ? AND normalized_name = ?')
          .get(roomId, normalized);
        if (poolConflict) {
          throw new AuctionError(
            `Player "${cleanName}" is currently in the auction pool. Remove them from the auction pool before adding to an existing squad.`,
            409
          );
        }

        insertStmt.run(
          generateId(),
          roomId,
          teamCode,
          cleanName,
          normalized,
          raw.isOverseas || hasStar ? 1 : 0,
          raw.isTraded || hasTraded ? 1 : 0,
          (raw.role || '').trim(),
          (raw.nationality || '').trim(),
          now
        );
        added++;
      }

      this.logEvent(
        roomId,
        'EXISTING_SQUAD_IMPORTED',
        room.host_name as string,
        `Imported ${added} existing squad player(s) for ${teamCode}.`
      );
      return this.getSnapshotById(roomId);
    });
  }

  deleteExistingSquadPlayer(roomId: string, hostToken: string, playerId: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.status !== 'LOBBY') {
        throw new AuctionError('Cannot modify existing squad lists after the auction has started.');
      }
      this.db.prepare('DELETE FROM existing_squad_players WHERE id = ? AND room_id = ?').run(playerId, roomId);
      return this.getSnapshotById(roomId);
    });
  }

  addAuctionPlayer(
    roomId: string,
    hostToken: string,
    input: {
      playerName: string;
      imageUrl?: string;
      role: string;
      nationality: string;
      isOverseas: boolean;
      basePriceLakhs: number;
      auctionSet?: string;
      stats?: PlayerStats;
      approved?: boolean;
    }
  ): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.pool_locked) {
        throw new AuctionError('Auction player pool is locked. Unlock the pool to add players.');
      }
      this.insertAuctionPlayerRow(roomId, input);
      this.logEvent(
        roomId,
        'POOL_PLAYER_ADDED',
        room.host_name as string,
        `Added ${input.playerName.trim()} to the auction pool.`
      );
      return this.getSnapshotById(roomId);
    });
  }

  bulkAddAuctionPlayers(
    roomId: string,
    hostToken: string,
    players: Array<{
      playerName: string;
      imageUrl?: string;
      role: string;
      nationality: string;
      isOverseas: boolean;
      basePriceLakhs: number;
      auctionSet?: string;
      stats?: PlayerStats;
      approved?: boolean;
    }>
  ): { added: number; snapshot: RoomSnapshot } {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.pool_locked) {
        throw new AuctionError('Auction player pool is locked. Unlock the pool before uploading players.');
      }
      if (!Array.isArray(players) || players.length === 0) {
        throw new AuctionError('No valid player rows found to upload.');
      }

      let added = 0;
      for (const p of players) {
        this.insertAuctionPlayerRow(roomId, p);
        added++;
      }

      this.logEvent(
        roomId,
        'POOL_BULK_UPLOADED',
        room.host_name as string,
        `Uploaded ${added} player(s) to the auction pool.`
      );
      return { added, snapshot: this.getSnapshotById(roomId) };
    });
  }

  private insertAuctionPlayerRow(
    roomId: string,
    input: {
      playerName: string;
      imageUrl?: string;
      role: string;
      nationality: string;
      isOverseas: boolean;
      basePriceLakhs: number;
      auctionSet?: string;
      stats?: PlayerStats;
      approved?: boolean;
    }
  ): void {
    const cleanName = input.playerName.trim();
    if (!cleanName) throw new AuctionError('Player name is required.');
    const normalized = normalizePlayerName(cleanName);

    const existingSquadMatch = this.db
      .prepare('SELECT team_code FROM existing_squad_players WHERE room_id = ? AND normalized_name = ?')
      .get(roomId, normalized) as { team_code: string } | undefined;
    if (existingSquadMatch) {
      throw new AuctionError(
        `Duplicate/Owned player: "${cleanName}" already belongs to ${existingSquadMatch.team_code}'s existing squad and cannot enter the auction.`,
        409,
        'EXISTING_SQUAD_PLAYER'
      );
    }

    const duplicatePool = this.db
      .prepare('SELECT id FROM auction_players WHERE room_id = ? AND normalized_name = ?')
      .get(roomId, normalized);
    if (duplicatePool) {
      throw new AuctionError(`Duplicate player entry: "${cleanName}" is already in the auction pool.`, 409, 'DUPLICATE_PLAYER');
    }

    const basePriceLakhs = Math.round(input.basePriceLakhs);
    if (!Number.isFinite(basePriceLakhs) || basePriceLakhs <= 0) {
      throw new AuctionError(`Invalid base price for "${cleanName}". Base price must be greater than ₹0.`, 400, 'INVALID_BASE_PRICE');
    }

    const role = parsePlayerRole(input.role);
    const nationality = (input.nationality || 'India').trim() || 'India';
    const isOverseas = Boolean(input.isOverseas);

    const maxSortRow = this.db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM auction_players WHERE room_id = ?')
      .get(roomId) as { max_sort: number };

    this.db
      .prepare(
        `INSERT INTO auction_players (
          id, room_id, player_name, normalized_name, image_url, role, nationality, is_overseas,
          base_price_lakhs, auction_set, stats_json, sort_order, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        generateId(),
        roomId,
        cleanName,
        normalized,
        (input.imageUrl || '').trim(),
        role,
        nationality,
        isOverseas ? 1 : 0,
        basePriceLakhs,
        (input.auctionSet || 'Pool 1').trim() || 'Pool 1',
        JSON.stringify(input.stats || {}),
        maxSortRow.max_sort + 1,
        input.approved === false ? 'PENDING' : 'APPROVED',
        Date.now()
      );
  }

  updateAuctionPlayer(
    roomId: string,
    hostToken: string,
    playerId: string,
    updates: Partial<{
      playerName: string;
      imageUrl: string;
      role: string;
      nationality: string;
      isOverseas: boolean;
      basePriceLakhs: number;
      auctionSet: string;
      stats: PlayerStats;
      status: 'PENDING' | 'APPROVED';
    }>
  ): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.pool_locked) {
        throw new AuctionError('Unlock the auction pool before editing players.');
      }

      const current = this.db
        .prepare('SELECT * FROM auction_players WHERE id = ? AND room_id = ?')
        .get(playerId, roomId) as Record<string, unknown> | undefined;
      if (!current) throw new AuctionError('Player not found in auction pool.', 404);
      if (current.status === 'SOLD' || current.status === 'IN_AUCTION') {
        throw new AuctionError('Cannot edit a player who is currently in auction or already sold.');
      }

      const playerName = updates.playerName !== undefined ? updates.playerName.trim() : (current.player_name as string);
      if (!playerName) throw new AuctionError('Player name cannot be empty.');
      const normalized = normalizePlayerName(playerName);

      if (normalized !== current.normalized_name) {
        const dupPool = this.db
          .prepare('SELECT id FROM auction_players WHERE room_id = ? AND normalized_name = ? AND id != ?')
          .get(roomId, normalized, playerId);
        if (dupPool) throw new AuctionError(`Another player named "${playerName}" already exists in the pool.`, 409);

        const existingMatch = this.db
          .prepare('SELECT team_code FROM existing_squad_players WHERE room_id = ? AND normalized_name = ?')
          .get(roomId, normalized) as { team_code: string } | undefined;
        if (existingMatch) {
          throw new AuctionError(`"${playerName}" belongs to ${existingMatch.team_code}'s existing squad.`, 409);
        }
      }

      const role = updates.role !== undefined ? parsePlayerRole(updates.role) : (current.role as PlayerRole);
      const basePriceLakhs =
        updates.basePriceLakhs !== undefined ? Math.round(updates.basePriceLakhs) : (current.base_price_lakhs as number);
      if (!Number.isFinite(basePriceLakhs) || basePriceLakhs <= 0) {
        throw new AuctionError('Base price must be greater than ₹0.', 400, 'INVALID_BASE_PRICE');
      }

      const nationality =
        updates.nationality !== undefined ? updates.nationality.trim() : (current.nationality as string);
      const isOverseas =
        updates.isOverseas !== undefined ? (updates.isOverseas ? 1 : 0) : (current.is_overseas as number);
      const imageUrl = updates.imageUrl !== undefined ? updates.imageUrl.trim() : (current.image_url as string);
      const auctionSet =
        updates.auctionSet !== undefined ? updates.auctionSet.trim() || 'Pool 1' : (current.auction_set as string);
      const statsJson =
        updates.stats !== undefined ? JSON.stringify(updates.stats) : (current.stats_json as string);
      const status = updates.status ?? (current.status as string);

      this.db
        .prepare(
          `UPDATE auction_players SET
            player_name = ?, normalized_name = ?, image_url = ?, role = ?, nationality = ?,
            is_overseas = ?, base_price_lakhs = ?, auction_set = ?, stats_json = ?, status = ?
          WHERE id = ? AND room_id = ?`
        )
        .run(
          playerName,
          normalized,
          imageUrl,
          role,
          nationality,
          isOverseas,
          basePriceLakhs,
          auctionSet,
          statsJson,
          status,
          playerId,
          roomId
        );

      return this.getSnapshotById(roomId);
    });
  }

  deleteAuctionPlayer(roomId: string, hostToken: string, playerId: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.pool_locked) {
        throw new AuctionError('Unlock the auction pool before deleting players.');
      }
      const row = this.db
        .prepare('SELECT player_name, status FROM auction_players WHERE id = ? AND room_id = ?')
        .get(playerId, roomId) as { player_name: string; status: string } | undefined;
      if (!row) throw new AuctionError('Player not found.', 404);
      if (row.status === 'SOLD' || row.status === 'IN_AUCTION') {
        throw new AuctionError('Cannot delete a sold or active player.');
      }
      this.db.prepare('DELETE FROM auction_players WHERE id = ? AND room_id = ?').run(playerId, roomId);
      this.logEvent(roomId, 'POOL_PLAYER_DELETED', room.host_name as string, `Removed ${row.player_name} from pool.`);
      return this.getSnapshotById(roomId);
    });
  }

  approveAllPendingPlayers(roomId: string, hostToken: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      this.db
        .prepare("UPDATE auction_players SET status = 'APPROVED' WHERE room_id = ? AND status = 'PENDING'")
        .run(roomId);
      this.logEvent(roomId, 'POOL_APPROVED', room.host_name as string, 'Approved all pending auction players.');
      return this.getSnapshotById(roomId);
    });
  }

  setPoolLock(roomId: string, hostToken: string, locked: boolean): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.status !== 'LOBBY' && !locked) {
        throw new AuctionError('Cannot unlock the pool while the auction is active.');
      }
      if (locked) {
        const approvedCount = (
          this.db
            .prepare("SELECT COUNT(*) AS cnt FROM auction_players WHERE room_id = ? AND status = 'APPROVED'")
            .get(roomId) as { cnt: number }
        ).cnt;
        if (approvedCount === 0) {
          throw new AuctionError('Approve at least 1 player before locking the auction pool.');
        }
      }
      this.db
        .prepare('UPDATE auction_rooms SET pool_locked = ?, updated_at = ? WHERE id = ?')
        .run(locked ? 1 : 0, Date.now(), roomId);
      this.logEvent(
        roomId,
        locked ? 'POOL_LOCKED' : 'POOL_UNLOCKED',
        room.host_name as string,
        locked ? 'Locked the approved auction player pool.' : 'Unlocked the auction player pool for editing.'
      );
      return this.getSnapshotById(roomId);
    });
  }

  updateSettings(
    roomId: string,
    hostToken: string,
    updates: Partial<Omit<AuctionSettings, 'room_id'>> & { custom_participant_mode?: boolean }
  ): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      const current = this.db
        .prepare('SELECT * FROM auction_settings WHERE room_id = ?')
        .get(roomId) as Record<string, unknown>;

      const startingTimerSec =
        updates.starting_timer_sec !== undefined
          ? Math.max(5, Math.min(180, Math.round(updates.starting_timer_sec)))
          : (current.starting_timer_sec as number);
      const timerExtendSec =
        updates.timer_extend_sec !== undefined
          ? Math.max(3, Math.min(60, Math.round(updates.timer_extend_sec)))
          : (current.timer_extend_sec as number);
      const minBidIncrementLakhs =
        updates.min_bid_increment_lakhs !== undefined
          ? Math.max(5, Math.round(updates.min_bid_increment_lakhs))
          : (current.min_bid_increment_lakhs as number);
      const autoAdvanceSec =
        updates.auto_advance_sec !== undefined
          ? Math.max(0, Math.min(30, Math.round(updates.auto_advance_sec)))
          : (current.auto_advance_sec as number);

      this.db
        .prepare(
          `UPDATE auction_settings SET
            starting_timer_sec = ?,
            timer_reset_rule = ?,
            timer_extend_sec = ?,
            min_bid_increment_lakhs = ?,
            increment_mode = ?,
            presentation_order = ?,
            auto_advance_sec = ?,
            custom_rules_note = ?
          WHERE room_id = ?`
        )
        .run(
          startingTimerSec,
          updates.timer_reset_rule ?? (current.timer_reset_rule as string),
          timerExtendSec,
          minBidIncrementLakhs,
          updates.increment_mode ?? (current.increment_mode as string),
          updates.presentation_order ?? (current.presentation_order as string),
          autoAdvanceSec,
          updates.custom_rules_note ?? (current.custom_rules_note as string),
          roomId
        );

      if (updates.custom_participant_mode !== undefined) {
        this.db
          .prepare('UPDATE auction_rooms SET custom_participant_mode = ?, updated_at = ? WHERE id = ?')
          .run(updates.custom_participant_mode ? 1 : 0, Date.now(), roomId);
      }

      this.logEvent(roomId, 'SETTINGS_UPDATED', room.host_name as string, 'Host updated auction settings.');
      return this.getSnapshotById(roomId);
    });
  }

  startAuction(roomId: string, hostToken: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.status !== 'LOBBY') {
        throw new AuctionError('Auction has already started.');
      }
      if (!room.pool_locked) {
        throw new AuctionError('Please approve and lock the player pool before starting the auction.');
      }

      const teamsWithoutOwner = (
        this.db
          .prepare('SELECT team_code FROM teams WHERE room_id = ? AND owner_participant_id IS NULL')
          .all(roomId) as Array<{ team_code: string }>
      ).map((r) => r.team_code);

      if (!room.custom_participant_mode && teamsWithoutOwner.length > 0) {
        throw new AuctionError(
          `Waiting for all 10 teams to be claimed (${teamsWithoutOwner.join(', ')} unclaimed). Or enable Custom Participant Mode to start early.`,
          400,
          'TEAMS_INCOMPLETE'
        );
      }

      const claimedCount = 10 - teamsWithoutOwner.length;
      if (claimedCount === 0) {
        throw new AuctionError('At least 1 participant must select a team before starting the auction.');
      }

      const approvedCount = (
        this.db
          .prepare("SELECT COUNT(*) AS cnt FROM auction_players WHERE room_id = ? AND status = 'APPROVED'")
          .get(roomId) as { cnt: number }
      ).cnt;
      if (approvedCount === 0) {
        throw new AuctionError('No approved players available to auction.');
      }

      this.db
        .prepare("UPDATE auction_rooms SET status = 'LIVE', last_result_json = NULL, updated_at = ? WHERE id = ?")
        .run(Date.now(), roomId);

      this.logEvent(roomId, 'AUCTION_STARTED', room.host_name as string, 'Live auction started!');
      this.presentNextPlayerInternal(roomId);
      return this.getSnapshotById(roomId);
    });
  }

  private presentNextPlayerInternal(roomId: string, specificPlayerId?: string): boolean {
    const room = this.getRoomByIdOrThrow(roomId);
    const settings = this.db
      .prepare('SELECT * FROM auction_settings WHERE room_id = ?')
      .get(roomId) as Record<string, unknown>;

    let nextPlayer: Record<string, unknown> | undefined;
    if (specificPlayerId) {
      nextPlayer = this.db
        .prepare("SELECT * FROM auction_players WHERE id = ? AND room_id = ? AND status = 'APPROVED'")
        .get(specificPlayerId, roomId) as Record<string, unknown> | undefined;
    } else {
      const order = settings.presentation_order as string;
      let orderBy = 'auction_set ASC, sort_order ASC';
      if (order === 'BASE_PRICE_DESC') orderBy = 'base_price_lakhs DESC, sort_order ASC';
      if (order === 'RANDOM') orderBy = 'RANDOM()';
      nextPlayer = this.db
        .prepare(`SELECT * FROM auction_players WHERE room_id = ? AND status = 'APPROVED' ORDER BY ${orderBy} LIMIT 1`)
        .get(roomId) as Record<string, unknown> | undefined;
    }

    const now = Date.now();
    if (!nextPlayer) {
      this.db
        .prepare(
          `UPDATE auction_rooms SET
            current_player_id = NULL,
            current_bid_lakhs = 0,
            highest_bidder_team_code = NULL,
            highest_bidder_participant_id = NULL,
            timer_ends_at = NULL,
            timer_remaining_ms = NULL,
            updated_at = ?
          WHERE id = ?`
        )
        .run(now, roomId);
      return false;
    }

    const startingTimerMs = (settings.starting_timer_sec as number) * 1000;
    this.db.prepare("UPDATE auction_players SET status = 'IN_AUCTION' WHERE id = ?").run(nextPlayer.id as string);
    this.db
      .prepare(
        `UPDATE auction_rooms SET
          current_player_id = ?,
          current_bid_lakhs = ?,
          highest_bidder_team_code = NULL,
          highest_bidder_participant_id = NULL,
          timer_ends_at = ?,
          timer_remaining_ms = NULL,
          last_result_json = NULL,
          updated_at = ?
        WHERE id = ?`
      )
      .run(nextPlayer.id as string, nextPlayer.base_price_lakhs as number, now + startingTimerMs, now, roomId);

    this.logEvent(
      roomId,
      'PLAYER_PRESENTED',
      room.host_name as string,
      `Now on the block: ${nextPlayer.player_name} (${nextPlayer.role}, Base ₹${nextPlayer.base_price_lakhs}L).`,
      { playerId: nextPlayer.id }
    );
    return true;
  }

  presentNextPlayer(roomId: string, hostToken: string, specificPlayerId?: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.status !== 'LIVE' && room.status !== 'PAUSED') {
        throw new AuctionError('Auction must be LIVE or PAUSED to present the next player.');
      }
      if (room.current_player_id) {
        throw new AuctionError('Settle or skip the current player before presenting the next player.');
      }
      const found = this.presentNextPlayerInternal(roomId, specificPlayerId);
      if (!found) {
        throw new AuctionError('No more approved players waiting in the queue.');
      }
      return this.getSnapshotById(roomId);
    });
  }

  placeBid(
    roomId: string,
    participantToken: string,
    requestedAmountLakhs?: number
  ): { snapshot: RoomSnapshot; bid: BidRecord } {
    return withImmediateTransaction(this.db, () => {
      const now = Date.now();
      const room = this.getRoomByIdOrThrow(roomId);
      if (room.status !== 'LIVE') {
        throw new AuctionError(
          room.status === 'PAUSED' ? 'Auction is currently paused.' : 'Auction is not accepting bids right now.',
          400,
          'AUCTION_NOT_LIVE'
        );
      }

      if (!room.current_player_id) {
        throw new AuctionError('No player is currently on the block.', 400, 'NO_ACTIVE_PLAYER');
      }

      if (room.timer_ends_at !== null && now > (room.timer_ends_at as number)) {
        throw new AuctionError('Bidding timer has expired for this player.', 400, 'TIMER_EXPIRED');
      }

      const participant = this.requireParticipant(roomId, participantToken);
      if (!participant.team_code) {
        throw new AuctionError('You must own an IPL team to place bids.', 403, 'NO_TEAM');
      }

      const team = this.db
        .prepare('SELECT * FROM teams WHERE room_id = ? AND team_code = ?')
        .get(roomId, participant.team_code as string) as Record<string, unknown> | undefined;
      if (!team || team.owner_participant_id !== participant.id) {
        throw new AuctionError('You are not the authorized owner of this team.', 403, 'NOT_TEAM_OWNER');
      }

      const player = this.db
        .prepare('SELECT * FROM auction_players WHERE id = ? AND room_id = ?')
        .get(room.current_player_id as string, roomId) as Record<string, unknown> | undefined;
      if (!player || player.status !== 'IN_AUCTION') {
        throw new AuctionError('This player is no longer in auction.', 400, 'PLAYER_CLOSED');
      }

      const activePurchase = this.db
        .prepare('SELECT id FROM purchases WHERE room_id = ? AND auction_player_id = ? AND is_reversed = 0')
        .get(roomId, player.id as string);
      if (activePurchase) {
        throw new AuctionError('Player is already owned by a team.', 409, 'ALREADY_SOLD');
      }

      if (room.highest_bidder_team_code === team.team_code) {
        throw new AuctionError(`${team.team_code} already holds the highest bid.`, 400, 'ALREADY_HIGHEST_BIDDER');
      }

      // Check squad slot availability
      const availableSlots =
        (team.max_squad_size as number) -
        (team.existing_squad_count as number) -
        (team.purchased_count as number);
      if (availableSlots <= 0) {
        throw new AuctionError(
          `${team.team_code} has no available squad slots remaining (Max ${team.max_squad_size}).`,
          400,
          'NO_SQUAD_SLOTS'
        );
      }

      // Check overseas slot availability
      if (player.is_overseas) {
        const availableOverseas =
          (team.max_overseas as number) -
          (team.existing_overseas_count as number) -
          (team.purchased_overseas_count as number);
        if (availableOverseas <= 0) {
          throw new AuctionError(
            `${team.team_code} has reached its overseas player limit (0 overseas slots left).`,
            400,
            'NO_OVERSEAS_SLOTS'
          );
        }
      }

      const settings = this.db
        .prepare('SELECT * FROM auction_settings WHERE room_id = ?')
        .get(roomId) as Record<string, unknown>;

      const hasHighestBidder = room.highest_bidder_team_code !== null;
      const minBidLakhs = getMinimumNextBidLakhs(
        player.base_price_lakhs as number,
        room.current_bid_lakhs as number,
        hasHighestBidder,
        settings.increment_mode as 'FIXED' | 'IPL_SLABS',
        settings.min_bid_increment_lakhs as number
      );

      const bidAmount =
        requestedAmountLakhs !== undefined ? Math.round(requestedAmountLakhs) : minBidLakhs;

      if (!Number.isFinite(bidAmount) || bidAmount < minBidLakhs) {
        throw new AuctionError(
          `Invalid bid increment: Minimum next bid is ₹${minBidLakhs} L.`,
          400,
          'INVALID_BID_INCREMENT'
        );
      }

      // Check remaining purse
      if ((team.remaining_purse_lakhs as number) < bidAmount) {
        throw new AuctionError(
          `Insufficient purse: ${team.team_code} has ₹${team.remaining_purse_lakhs} L remaining, cannot bid ₹${bidAmount} L.`,
          400,
          'INSUFFICIENT_PURSE'
        );
      }

      const seqRow = this.db
        .prepare('SELECT COALESCE(MAX(bid_sequence), 0) AS max_seq FROM bids WHERE room_id = ? AND auction_player_id = ?')
        .get(roomId, player.id as string) as { max_seq: number };
      const bidSequence = seqRow.max_seq + 1;
      const bidId = generateId();

      this.db
        .prepare(
          `INSERT INTO bids (id, room_id, auction_player_id, team_code, participant_id, amount_lakhs, bid_sequence, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          bidId,
          roomId,
          player.id as string,
          team.team_code as string,
          participant.id as string,
          bidAmount,
          bidSequence,
          now
        );

      // Timer reset rules
      const rule = settings.timer_reset_rule as string;
      const startMs = (settings.starting_timer_sec as number) * 1000;
      const extendMs = (settings.timer_extend_sec as number) * 1000;
      let nextTimerEndsAt = room.timer_ends_at as number | null;
      if (rule === 'RESET_FULL') {
        nextTimerEndsAt = now + startMs;
      } else if (rule === 'EXTEND_BY_X') {
        nextTimerEndsAt = Math.max(nextTimerEndsAt ?? now, now + extendMs);
      }

      this.db
        .prepare(
          `UPDATE auction_rooms SET
            current_bid_lakhs = ?,
            highest_bidder_team_code = ?,
            highest_bidder_participant_id = ?,
            timer_ends_at = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(bidAmount, team.team_code as string, participant.id as string, nextTimerEndsAt, now, roomId);

      this.logEvent(
        roomId,
        'BID_PLACED',
        participant.display_name as string,
        `${team.team_code} (${participant.display_name}) bid ₹${bidAmount} L for ${player.player_name}.`,
        { teamCode: team.team_code, amountLakhs: bidAmount, playerId: player.id }
      );

      const snapshot = this.getSnapshotById(roomId);
      const bid: BidRecord = {
        id: bidId,
        room_id: roomId,
        auction_player_id: player.id as string,
        team_code: team.team_code as TeamCode,
        participant_id: participant.id as string,
        participant_name: participant.display_name as string,
        amount_lakhs: bidAmount,
        bid_sequence: bidSequence,
        created_at: now,
      };
      return { snapshot, bid };
    });
  }

  settleCurrentPlayer(
    roomId: string,
    opts: { hostToken?: string; forceOutcome?: 'SOLD' | 'UNSOLD' | 'SKIPPED' } = {}
  ): { snapshot: RoomSnapshot; settled: LastAuctionResult } {
    return withImmediateTransaction(this.db, () => {
      const room = opts.hostToken
        ? this.requireHost(roomId, opts.hostToken)
        : this.getRoomByIdOrThrow(roomId);

      if (!room.current_player_id) {
        throw new AuctionError('No active player to settle.', 400, 'NO_ACTIVE_PLAYER');
      }

      const player = this.db
        .prepare('SELECT * FROM auction_players WHERE id = ? AND room_id = ?')
        .get(room.current_player_id as string, roomId) as Record<string, unknown> | undefined;
      if (!player || player.status !== 'IN_AUCTION') {
        throw new AuctionError('Player already settled.', 409, 'ALREADY_SETTLED');
      }

      const now = Date.now();
      let result: LastAuctionResult;

      if (opts.forceOutcome === 'SKIPPED') {
        this.db.prepare("UPDATE auction_players SET status = 'SKIPPED' WHERE id = ?").run(player.id as string);
        result = {
          type: 'SKIPPED',
          player_id: player.id as string,
          player_name: player.player_name as string,
          team_code: null,
          team_name: null,
          participant_name: null,
          price_lakhs: 0,
          timestamp: now,
        };
        this.logEvent(roomId, 'PLAYER_SKIPPED', room.host_name as string, `Skipped ${player.player_name}.`);
      } else if (opts.forceOutcome !== 'UNSOLD' && room.highest_bidder_team_code) {
        const winningTeamCode = room.highest_bidder_team_code as TeamCode;
        const winningPrice = room.current_bid_lakhs as number;
        const team = this.db
          .prepare('SELECT * FROM teams WHERE room_id = ? AND team_code = ?')
          .get(roomId, winningTeamCode) as Record<string, unknown>;

        if ((team.remaining_purse_lakhs as number) < winningPrice) {
          throw new AuctionError('Winning team no longer has sufficient purse.', 409);
        }

        const winnerParticipant = room.highest_bidder_participant_id
          ? (this.db
              .prepare('SELECT display_name FROM participants WHERE id = ?')
              .get(room.highest_bidder_participant_id as string) as { display_name: string } | undefined)
          : undefined;

        this.db
          .prepare(
            `UPDATE teams SET
              remaining_purse_lakhs = remaining_purse_lakhs - ?,
              purchased_count = purchased_count + 1,
              purchased_overseas_count = purchased_overseas_count + ?
            WHERE id = ?`
          )
          .run(winningPrice, player.is_overseas ? 1 : 0, team.id as string);

        this.db
          .prepare(
            "UPDATE auction_players SET status = 'SOLD', sold_to_team_code = ?, sold_price_lakhs = ? WHERE id = ?"
          )
          .run(winningTeamCode, winningPrice, player.id as string);

        this.db
          .prepare(
            `INSERT INTO purchases (
              id, room_id, auction_player_id, team_code, participant_id, purchase_price_lakhs, is_reversed, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
          )
          .run(
            generateId(),
            roomId,
            player.id as string,
            winningTeamCode,
            (room.highest_bidder_participant_id as string) || null,
            winningPrice,
            now
          );

        result = {
          type: 'SOLD',
          player_id: player.id as string,
          player_name: player.player_name as string,
          team_code: winningTeamCode,
          team_name: team.team_name as string,
          participant_name: winnerParticipant?.display_name || null,
          price_lakhs: winningPrice,
          timestamp: now,
        };
        this.logEvent(
          roomId,
          'PLAYER_SOLD',
          winnerParticipant?.display_name || (room.host_name as string),
          `SOLD! ${player.player_name} sold to ${winningTeamCode} for ₹${winningPrice} L.`,
          { teamCode: winningTeamCode, priceLakhs: winningPrice, playerId: player.id }
        );
      } else {
        if (opts.forceOutcome === 'SOLD' && !room.highest_bidder_team_code) {
          throw new AuctionError('Cannot mark SOLD when no bids have been placed.');
        }
        this.db.prepare("UPDATE auction_players SET status = 'UNSOLD' WHERE id = ?").run(player.id as string);
        result = {
          type: 'UNSOLD',
          player_id: player.id as string,
          player_name: player.player_name as string,
          team_code: null,
          team_name: null,
          participant_name: null,
          price_lakhs: 0,
          timestamp: now,
        };
        this.logEvent(
          roomId,
          'PLAYER_UNSOLD',
          room.host_name as string,
          `UNSOLD: ${player.player_name} received no valid bids.`,
          { playerId: player.id }
        );
      }

      this.db
        .prepare(
          `UPDATE auction_rooms SET
            current_player_id = NULL,
            current_bid_lakhs = 0,
            highest_bidder_team_code = NULL,
            highest_bidder_participant_id = NULL,
            timer_ends_at = NULL,
            timer_remaining_ms = NULL,
            last_result_json = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(JSON.stringify(result), now, roomId);

      return { snapshot: this.getSnapshotById(roomId), settled: result };
    });
  }

  pauseAuction(roomId: string, hostToken: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.status !== 'LIVE') {
        throw new AuctionError('Only a LIVE auction can be paused.');
      }
      const now = Date.now();
      const remainingMs =
        room.timer_ends_at !== null ? Math.max(0, (room.timer_ends_at as number) - now) : null;

      this.db
        .prepare(
          `UPDATE auction_rooms SET
            status = 'PAUSED',
            timer_remaining_ms = ?,
            timer_ends_at = NULL,
            updated_at = ?
          WHERE id = ?`
        )
        .run(remainingMs, now, roomId);

      this.logEvent(roomId, 'AUCTION_PAUSED', room.host_name as string, 'Host paused the auction.');
      return this.getSnapshotById(roomId);
    });
  }

  resumeAuction(roomId: string, hostToken: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.status !== 'PAUSED') {
        throw new AuctionError('Auction is not paused.');
      }
      const now = Date.now();
      const remainingMs = room.timer_remaining_ms as number | null;
      const nextEndsAt = remainingMs !== null ? now + Math.max(3000, remainingMs) : null;

      this.db
        .prepare(
          `UPDATE auction_rooms SET
            status = 'LIVE',
            timer_ends_at = ?,
            timer_remaining_ms = NULL,
            updated_at = ?
          WHERE id = ?`
        )
        .run(nextEndsAt, now, roomId);

      this.logEvent(roomId, 'AUCTION_RESUMED', room.host_name as string, 'Host resumed the auction.');
      return this.getSnapshotById(roomId);
    });
  }

  reAuctionPlayer(roomId: string, hostToken: string, playerId: string, presentNow = false): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      const player = this.db
        .prepare('SELECT * FROM auction_players WHERE id = ? AND room_id = ?')
        .get(playerId, roomId) as Record<string, unknown> | undefined;
      if (!player) throw new AuctionError('Player not found.', 404);
      if (player.status !== 'UNSOLD' && player.status !== 'SKIPPED') {
        throw new AuctionError('Only UNSOLD or SKIPPED players can be queued for re-auction.');
      }

      this.db
        .prepare("UPDATE auction_players SET status = 'APPROVED' WHERE id = ?")
        .run(playerId);

      if (room.status === 'COMPLETED') {
        this.db.prepare("UPDATE auction_rooms SET status = 'LIVE', updated_at = ? WHERE id = ?").run(Date.now(), roomId);
      }

      this.logEvent(
        roomId,
        'PLAYER_REAUCTIONED',
        room.host_name as string,
        `Re-queued ${player.player_name} for auction.`
      );

      if (presentNow && !room.current_player_id) {
        this.presentNextPlayerInternal(roomId, playerId);
      }
      return this.getSnapshotById(roomId);
    });
  }

  reversePurchase(roomId: string, hostToken: string, purchaseId: string, reason: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      const cleanReason = reason.trim();
      if (!cleanReason) {
        throw new AuctionError('A reversal reason is required for the audit log.');
      }

      const purchase = this.db
        .prepare('SELECT * FROM purchases WHERE id = ? AND room_id = ?')
        .get(purchaseId, roomId) as Record<string, unknown> | undefined;
      if (!purchase) throw new AuctionError('Purchase record not found.', 404);
      if (purchase.is_reversed) {
        throw new AuctionError('This purchase has already been reversed.');
      }

      const player = this.db
        .prepare('SELECT * FROM auction_players WHERE id = ?')
        .get(purchase.auction_player_id as string) as Record<string, unknown>;
      const now = Date.now();

      this.db
        .prepare(
          'UPDATE purchases SET is_reversed = 1, reversal_reason = ?, reversed_at = ? WHERE id = ?'
        )
        .run(cleanReason, now, purchaseId);

      this.db
        .prepare(
          `UPDATE teams SET
            remaining_purse_lakhs = remaining_purse_lakhs + ?,
            purchased_count = MAX(0, purchased_count - 1),
            purchased_overseas_count = MAX(0, purchased_overseas_count - ?)
          WHERE room_id = ? AND team_code = ?`
        )
        .run(
          purchase.purchase_price_lakhs as number,
          player.is_overseas ? 1 : 0,
          roomId,
          purchase.team_code as string
        );

      this.db
        .prepare(
          "UPDATE auction_players SET status = 'APPROVED', sold_to_team_code = NULL, sold_price_lakhs = NULL WHERE id = ?"
        )
        .run(player.id as string);

      // Clear stale bids for this player so re-auction starts cleanly (events retain full bid history)
      this.db
        .prepare('DELETE FROM bids WHERE room_id = ? AND auction_player_id = ?')
        .run(roomId, player.id as string);

      const reversedResult: LastAuctionResult = {
        type: 'REVERSED',
        player_id: player.id as string,
        player_name: player.player_name as string,
        team_code: purchase.team_code as TeamCode,
        team_name: null,
        participant_name: null,
        price_lakhs: purchase.purchase_price_lakhs as number,
        timestamp: now,
      };

      this.db
        .prepare('UPDATE auction_rooms SET last_result_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(reversedResult), now, roomId);

      this.logEvent(
        roomId,
        'RESULT_REVERSED',
        room.host_name as string,
        `REVERSED SALE: ${player.player_name} (${purchase.team_code}, ₹${purchase.purchase_price_lakhs} L). Reason: ${cleanReason}`,
        { purchaseId, playerId: player.id, reason: cleanReason }
      );

      return this.getSnapshotById(roomId);
    });
  }

  completeAuction(roomId: string, hostToken: string): RoomSnapshot {
    return withImmediateTransaction(this.db, () => {
      const room = this.requireHost(roomId, hostToken);
      if (room.current_player_id) {
        throw new AuctionError('Settle or skip the current player before ending the auction.');
      }
      this.db
        .prepare(
          `UPDATE auction_rooms SET
            status = 'COMPLETED',
            timer_ends_at = NULL,
            timer_remaining_ms = NULL,
            updated_at = ?
          WHERE id = ?`
        )
        .run(Date.now(), roomId);
      this.logEvent(roomId, 'AUCTION_COMPLETED', room.host_name as string, 'Auction completed! Final squads and reports ready.');
      return this.getSnapshotById(roomId);
    });
  }

  getExpiredLiveRoomIds(now = Date.now()): string[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM auction_rooms
         WHERE status = 'LIVE' AND current_player_id IS NOT NULL AND timer_ends_at IS NOT NULL AND timer_ends_at <= ?`
      )
      .all(now) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  getAutoAdvanceReadyRoomIds(now = Date.now()): string[] {
    const rows = this.db
      .prepare(
        `SELECT r.id, r.updated_at, s.auto_advance_sec
         FROM auction_rooms r
         JOIN auction_settings s ON s.room_id = r.id
         WHERE r.status = 'LIVE' AND r.current_player_id IS NULL AND s.auto_advance_sec > 0`
      )
      .all() as Array<{ id: string; updated_at: number; auto_advance_sec: number }>;

    return rows
      .filter((r) => now - r.updated_at >= r.auto_advance_sec * 1000)
      .map((r) => r.id);
  }

  tryAutoAdvanceRoom(roomId: string): { changed: boolean; completed: boolean; snapshot?: RoomSnapshot } {
    return withImmediateTransaction(this.db, () => {
      const room = this.getRoomByIdOrThrow(roomId);
      if (room.status !== 'LIVE' || room.current_player_id !== null) {
        return { changed: false, completed: false };
      }
      const presented = this.presentNextPlayerInternal(roomId);
      if (!presented) {
        this.db
          .prepare("UPDATE auction_rooms SET status = 'COMPLETED', updated_at = ? WHERE id = ?")
          .run(Date.now(), roomId);
        this.logEvent(
          roomId,
          'AUCTION_COMPLETED',
          'System',
          'All approved players have been auctioned. Auction completed!'
        );
        return { changed: true, completed: true, snapshot: this.getSnapshotById(roomId) };
      }
      return { changed: true, completed: false, snapshot: this.getSnapshotById(roomId) };
    });
  }

  getTeamSquad(roomId: string, teamCode: TeamCode) {
    const snapshot = this.getSnapshotById(roomId);
    const team = snapshot.teams.find((t) => t.team_code === teamCode);
    if (!team) {
      throw new AuctionError(`Team "${teamCode}" not found in this room.`, 404, 'TEAM_NOT_FOUND');
    }
    const retained_players = snapshot.existing_squad_players.filter((p) => p.team_code === teamCode);
    const purchased_players = snapshot.purchases.filter((p) => !p.is_reversed && p.team_code === teamCode);
    const total_auction_spending_lakhs = team.initial_purse_lakhs - team.remaining_purse_lakhs;
    const overseas_count = team.existing_overseas_count + team.purchased_overseas_count;

    return {
      room_id: roomId,
      team,
      retained_players,
      purchased_players,
      summary: {
        total_players: team.total_squad_size,
        retained_count: retained_players.length || team.existing_squad_count,
        purchased_count: purchased_players.length,
        overseas_count,
        indian_count: Math.max(0, team.total_squad_size - overseas_count),
        total_auction_spending_lakhs,
        remaining_purse_lakhs: team.remaining_purse_lakhs,
        available_slots: team.available_slots,
        available_overseas_slots: team.available_overseas_slots,
      },
    };
  }

  getSnapshotById(roomId: string): RoomSnapshot {
    const r = this.getRoomByIdOrThrow(roomId);
    const s = this.db
      .prepare('SELECT * FROM auction_settings WHERE room_id = ?')
      .get(roomId) as Record<string, unknown>;

    const teamRows = this.db
      .prepare(
        `SELECT t.*, p.display_name AS owner_display_name
         FROM teams t
         LEFT JOIN participants p ON p.id = t.owner_participant_id
         WHERE t.room_id = ?
         ORDER BY t.team_code ASC`
      )
      .all(roomId) as Array<Record<string, unknown>>;

    const participantRows = this.db
      .prepare('SELECT * FROM participants WHERE room_id = ? ORDER BY created_at ASC')
      .all(roomId) as Array<Record<string, unknown>>;

    const existingRows = this.db
      .prepare('SELECT * FROM existing_squad_players WHERE room_id = ? ORDER BY team_code ASC, player_name ASC')
      .all(roomId) as Array<Record<string, unknown>>;

    const poolRows = this.db
      .prepare('SELECT * FROM auction_players WHERE room_id = ? ORDER BY sort_order ASC, created_at ASC')
      .all(roomId) as Array<Record<string, unknown>>;

    const currentBidsRows = r.current_player_id
      ? (this.db
          .prepare(
            `SELECT b.*, p.display_name AS participant_name
             FROM bids b
             JOIN participants p ON p.id = b.participant_id
             WHERE b.room_id = ? AND b.auction_player_id = ?
             ORDER BY b.bid_sequence DESC`
          )
          .all(roomId, r.current_player_id as string) as Array<Record<string, unknown>>)
      : [];

    const purchaseRows = this.db
      .prepare(
        `SELECT pu.*, ap.player_name, ap.role AS player_role, ap.is_overseas, ap.nationality, ap.base_price_lakhs,
                p.display_name AS participant_name
         FROM purchases pu
         JOIN auction_players ap ON ap.id = pu.auction_player_id
         LEFT JOIN participants p ON p.id = pu.participant_id
         WHERE pu.room_id = ?
         ORDER BY pu.created_at DESC`
      )
      .all(roomId) as Array<Record<string, unknown>>;

    const eventRows = this.db
      .prepare('SELECT * FROM auction_events WHERE room_id = ? ORDER BY created_at DESC LIMIT 80')
      .all(roomId) as Array<Record<string, unknown>>;

    const room: AuctionRoom = {
      id: r.id as string,
      room_code: r.room_code as string,
      room_name: r.room_name as string,
      host_name: r.host_name as string,
      status: r.status as AuctionRoom['status'],
      pool_locked: Boolean(r.pool_locked),
      custom_participant_mode: Boolean(r.custom_participant_mode),
      current_player_id: (r.current_player_id as string) || null,
      current_bid_lakhs: r.current_bid_lakhs as number,
      highest_bidder_team_code: (r.highest_bidder_team_code as TeamCode) || null,
      highest_bidder_participant_id: (r.highest_bidder_participant_id as string) || null,
      timer_ends_at: (r.timer_ends_at as number) || null,
      timer_remaining_ms: (r.timer_remaining_ms as number) || null,
      last_result: r.last_result_json ? (JSON.parse(r.last_result_json as string) as LastAuctionResult) : null,
      created_at: r.created_at as number,
      updated_at: r.updated_at as number,
    };

    const settings: AuctionSettings = {
      room_id: s.room_id as string,
      starting_timer_sec: s.starting_timer_sec as number,
      timer_reset_rule: s.timer_reset_rule as AuctionSettings['timer_reset_rule'],
      timer_extend_sec: s.timer_extend_sec as number,
      min_bid_increment_lakhs: s.min_bid_increment_lakhs as number,
      increment_mode: s.increment_mode as AuctionSettings['increment_mode'],
      presentation_order: s.presentation_order as AuctionSettings['presentation_order'],
      max_squad_size: s.max_squad_size as number,
      max_overseas: s.max_overseas as number,
      auto_advance_sec: s.auto_advance_sec as number,
      custom_rules_note: (s.custom_rules_note as string) || '',
    };

    const teams: TeamState[] = teamRows.map((t) => {
      const totalSquadSize = (t.existing_squad_count as number) + (t.purchased_count as number);
      const totalOverseas = (t.existing_overseas_count as number) + (t.purchased_overseas_count as number);
      return {
        id: t.id as string,
        room_id: t.room_id as string,
        team_code: t.team_code as TeamCode,
        team_name: t.team_name as string,
        short_name: t.team_code as TeamCode,
        primary_color: t.primary_color as string,
        secondary_color: t.secondary_color as string,
        initial_purse_lakhs: t.initial_purse_lakhs as number,
        remaining_purse_lakhs: t.remaining_purse_lakhs as number,
        existing_squad_count: t.existing_squad_count as number,
        existing_overseas_count: t.existing_overseas_count as number,
        max_squad_size: t.max_squad_size as number,
        max_overseas: t.max_overseas as number,
        purchased_count: t.purchased_count as number,
        purchased_overseas_count: t.purchased_overseas_count as number,
        available_slots: Math.max(0, (t.max_squad_size as number) - totalSquadSize),
        available_overseas_slots: Math.max(0, (t.max_overseas as number) - totalOverseas),
        total_squad_size: totalSquadSize,
        owner_participant_id: (t.owner_participant_id as string) || null,
        owner_display_name: (t.owner_display_name as string) || null,
      };
    });

    const participants: Participant[] = participantRows.map((p) => ({
      id: p.id as string,
      room_id: p.room_id as string,
      display_name: p.display_name as string,
      role: p.role as Participant['role'],
      team_code: (p.team_code as TeamCode) || null,
      is_connected: Boolean(p.is_connected),
      last_seen_at: p.last_seen_at as number,
      created_at: p.created_at as number,
    }));

    const existing_squad_players: ExistingSquadPlayer[] = existingRows.map((e) => ({
      id: e.id as string,
      room_id: e.room_id as string,
      team_code: e.team_code as TeamCode,
      player_name: e.player_name as string,
      is_overseas: Boolean(e.is_overseas),
      is_traded: Boolean(e.is_traded),
      role: (e.role as string) || null,
      nationality: (e.nationality as string) || '',
      salary_lakhs: (e.salary_lakhs as number) ?? null,
      status: (e.status as string) || 'RETAINED',
      notes: (e.notes as string) || '',
      created_at: e.created_at as number,
    }));

    const auction_players: AuctionPlayer[] = poolRows.map((ap) => ({
      id: ap.id as string,
      room_id: ap.room_id as string,
      player_name: ap.player_name as string,
      image_url: (ap.image_url as string) || '',
      role: ap.role as PlayerRole,
      nationality: ap.nationality as string,
      is_overseas: Boolean(ap.is_overseas),
      base_price_lakhs: ap.base_price_lakhs as number,
      auction_set: ap.auction_set as string,
      stats: ap.stats_json ? (JSON.parse(ap.stats_json as string) as PlayerStats) : {},
      sort_order: ap.sort_order as number,
      status: ap.status as AuctionPlayer['status'],
      sold_to_team_code: (ap.sold_to_team_code as TeamCode) || null,
      sold_price_lakhs: (ap.sold_price_lakhs as number) ?? null,
      created_at: ap.created_at as number,
    }));

    const current_bids: BidRecord[] = currentBidsRows.map((b) => ({
      id: b.id as string,
      room_id: b.room_id as string,
      auction_player_id: b.auction_player_id as string,
      team_code: b.team_code as TeamCode,
      participant_id: b.participant_id as string,
      participant_name: b.participant_name as string,
      amount_lakhs: b.amount_lakhs as number,
      bid_sequence: b.bid_sequence as number,
      created_at: b.created_at as number,
    }));

    const purchases: PurchaseRecord[] = purchaseRows.map((pu) => ({
      id: pu.id as string,
      room_id: pu.room_id as string,
      auction_player_id: pu.auction_player_id as string,
      player_name: pu.player_name as string,
      player_role: pu.player_role as PlayerRole,
      is_overseas: Boolean(pu.is_overseas),
      nationality: pu.nationality as string,
      base_price_lakhs: pu.base_price_lakhs as number,
      team_code: pu.team_code as TeamCode,
      participant_id: (pu.participant_id as string) || null,
      participant_name: (pu.participant_name as string) || null,
      purchase_price_lakhs: pu.purchase_price_lakhs as number,
      is_reversed: Boolean(pu.is_reversed),
      reversal_reason: (pu.reversal_reason as string) || null,
      reversed_at: (pu.reversed_at as number) || null,
      created_at: pu.created_at as number,
    }));

    const events: AuctionEvent[] = eventRows.map((ev) => ({
      id: ev.id as string,
      room_id: ev.room_id as string,
      event_type: ev.event_type as string,
      actor_name: ev.actor_name as string,
      message: ev.message as string,
      metadata_json: ev.metadata_json as string,
      created_at: ev.created_at as number,
    }));

    return {
      room,
      settings,
      teams,
      participants,
      existing_squad_players,
      auction_players,
      current_bids,
      purchases,
      events,
      server_time_ms: Date.now(),
    };
  }
}
