import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  INITIAL_IPL_TEAMS,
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
import { AuctionError, parsePlayerRole } from './auctionService';
import type {
  CreateRoomResult,
  IAuctionService,
  JoinRoomResult,
  ReconnectResult,
  TeamSquadResult,
} from './auctionServiceTypes';

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

function mapRpcError(err: { message?: string; code?: string }): never {
  const msg = err.message || 'Database transaction failed.';
  const lower = msg.toLowerCase();
  if (lower.includes('insufficient purse')) throw new AuctionError(msg, 400, 'INSUFFICIENT_PURSE');
  if (lower.includes('overseas')) throw new AuctionError(msg, 400, 'NO_OVERSEAS_SLOTS');
  if (lower.includes('squad slots')) throw new AuctionError(msg, 400, 'NO_SQUAD_SLOTS');
  if (lower.includes('expired')) throw new AuctionError(msg, 400, 'TIMER_EXPIRED');
  if (lower.includes('already purchased') || lower.includes('already reversed')) {
    throw new AuctionError(msg, 409, 'ALREADY_SETTLED');
  }
  if (lower.includes('below minimum')) throw new AuctionError(msg, 400, 'INVALID_BID_INCREMENT');
  if (lower.includes('no active player')) throw new AuctionError(msg, 400, 'NO_ACTIVE_PLAYER');
  throw new AuctionError(msg, 400, 'SUPABASE_RPC_ERROR');
}

export class SupabaseAuctionService implements IAuctionService {
  readonly backendName = 'supabase' as const;

  constructor(private supabase: SupabaseClient) {}

  private async logEvent(
    roomId: string,
    action: string,
    actorName: string,
    details: string,
    opts?: { playerId?: string | null; teamId?: string | null; amount?: number }
  ): Promise<void> {
    await this.supabase.from('auction_history').insert({
      room_id: roomId,
      player_id: opts?.playerId ?? null,
      team_id: opts?.teamId ?? null,
      action,
      amount: opts?.amount ?? 0,
      details: `${actorName}: ${details}`,
    });
  }

  private async getRoomByIdOrThrow(roomId: string): Promise<Record<string, unknown>> {
    const { data, error } = await this.supabase
      .from('auction_rooms')
      .select('*')
      .eq('id', roomId)
      .maybeSingle();
    if (error) throw new AuctionError(error.message, 500, 'DB_ERROR');
    if (!data) throw new AuctionError('Auction room not found.', 404, 'ROOM_NOT_FOUND');
    return data as Record<string, unknown>;
  }

  private async getRoomByCodeOrThrow(roomCode: string): Promise<Record<string, unknown>> {
    const code = roomCode.trim().toUpperCase();
    if (!code) throw new AuctionError('Room joining code is required.', 400, 'INVALID_ROOM_CODE');
    const { data, error } = await this.supabase
      .from('auction_rooms')
      .select('*')
      .eq('room_code', code)
      .maybeSingle();
    if (error) throw new AuctionError(error.message, 500, 'DB_ERROR');
    if (!data) {
      throw new AuctionError(`Invalid room code "${code}". No auction room found.`, 404, 'ROOM_NOT_FOUND');
    }
    return data as Record<string, unknown>;
  }

  private async requireHost(roomId: string, hostToken: string): Promise<Record<string, unknown>> {
    const room = await this.getRoomByIdOrThrow(roomId);
    if (!hostToken || room.host_token !== hostToken) {
      throw new AuctionError('Unauthorized: Only the auction host can perform this action.', 403, 'HOST_ONLY');
    }
    return room;
  }

  private async requireParticipant(roomId: string, participantToken: string): Promise<Record<string, unknown>> {
    if (!participantToken) {
      throw new AuctionError('Participant authentication token is required.', 401, 'UNAUTHORIZED');
    }
    const { data, error } = await this.supabase
      .from('room_participants')
      .select('*')
      .eq('room_id', roomId)
      .eq('participant_token', participantToken)
      .maybeSingle();
    if (error) throw new AuctionError(error.message, 500, 'DB_ERROR');
    if (!data) {
      throw new AuctionError('Participant session not found in this room.', 403, 'FORBIDDEN');
    }
    return data as Record<string, unknown>;
  }

  async requireParticipantAccess(roomId: string, participantToken: string): Promise<void> {
    await this.requireParticipant(roomId, participantToken);
  }

  async createRoom(input: { hostName: string; roomName: string }): Promise<CreateRoomResult> {
    const hostName = input.hostName.trim();
    const roomName = input.roomName.trim();
    if (!hostName) throw new AuctionError('Host display name is required.');
    if (!roomName) throw new AuctionError('Auction/room name is required.');

    let roomCode = generateRoomCode();
    for (let i = 0; i < 10; i++) {
      const { data: existing } = await this.supabase
        .from('auction_rooms')
        .select('id')
        .eq('room_code', roomCode)
        .maybeSingle();
      if (!existing) break;
      roomCode = generateRoomCode();
    }

    const roomId = crypto.randomUUID();
    const hostToken = crypto.randomBytes(24).toString('hex');
    const participantToken = crypto.randomBytes(24).toString('hex');
    const participantId = crypto.randomUUID();

    const { error: roomErr } = await this.supabase.from('auction_rooms').insert({
      id: roomId,
      room_code: roomCode,
      host_name: hostName,
      host_token: hostToken,
      room_name: roomName,
      status: 'LOBBY',
      pool_locked: false,
      custom_participant_mode: false,
    });
    if (roomErr) throw new AuctionError(roomErr.message, 500, 'DB_ERROR');

    const rollbackPartialRoom = async () => {
      await this.supabase.from('auction_rooms').delete().eq('id', roomId);
    };

    const { error: settingsErr } = await this.supabase.from('auction_settings').insert({
      room_id: roomId,
      starting_timer_sec: 30,
      timer_reset_rule: 'RESET_FULL',
      timer_extend_sec: 10,
      min_bid_increment_lakhs: 20,
      increment_mode: 'IPL_SLABS',
      presentation_order: 'SET_ORDER',
      max_squad_size: 25,
      max_overseas: 8,
      auto_advance_sec: 4,
      custom_rules_note: '',
    });
    if (settingsErr) {
      await rollbackPartialRoom();
      throw new AuctionError(`Failed to initialize auction settings: ${settingsErr.message}`, 500, 'DB_ERROR');
    }

    const { error: stateErr } = await this.supabase.from('auction_state').insert({
      room_id: roomId,
      auction_status: 'LOBBY',
      highest_bid: 0,
    });
    if (stateErr) {
      await rollbackPartialRoom();
      throw new AuctionError(`Failed to initialize auction state: ${stateErr.message}`, 500, 'DB_ERROR');
    }

    const { error: partErr } = await this.supabase.from('room_participants').insert({
      id: participantId,
      room_id: roomId,
      participant_name: hostName,
      participant_token: participantToken,
      role: 'HOST',
      connection_status: 'CONNECTED',
    });
    if (partErr) {
      await rollbackPartialRoom();
      throw new AuctionError(`Failed to create host participant: ${partErr.message}`, 500, 'DB_ERROR');
    }

    const teamRows = INITIAL_IPL_TEAMS.map((t) => ({
      id: crypto.randomUUID(),
      room_id: roomId,
      team_code: t.team_code,
      team_name: t.team_name,
      primary_color: t.primary_color,
      secondary_color: t.secondary_color,
      initial_purse: t.remaining_purse_lakhs,
      remaining_purse: t.remaining_purse_lakhs,
      total_spent: 0,
      existing_squad_count: t.existing_squad_count,
      existing_overseas_count: t.existing_overseas_count,
      max_squad_size: t.max_squad_size,
      max_overseas: t.max_overseas,
      purchased_count: 0,
      purchased_overseas_count: 0,
    }));
    const { error: teamsErr } = await this.supabase.from('teams').insert(teamRows);
    if (teamsErr) {
      await rollbackPartialRoom();
      throw new AuctionError(`Failed to initialize teams: ${teamsErr.message}`, 500, 'DB_ERROR');
    }

    const teamIdByCode = new Map(teamRows.map((t) => [t.team_code, t.id]));

    const { data: templates, error: tplErr } = await this.supabase
      .from('retained_squad_templates')
      .select('*');
    if (tplErr) {
      await rollbackPartialRoom();
      throw new AuctionError(`Failed to load retained squad templates: ${tplErr.message}`, 500, 'DB_ERROR');
    }

    if (templates && templates.length > 0) {
      const retainedRows = templates
        .map((tpl: Record<string, unknown>) => {
          const teamId = teamIdByCode.get(tpl.team_code as TeamCode);
          if (!teamId) return null;
          return {
            room_id: roomId,
            team_id: teamId,
            player_name: tpl.player_name,
            normalized_name: tpl.normalized_name,
            is_overseas: Boolean(tpl.is_overseas),
            is_traded: Boolean(tpl.is_traded),
            role: tpl.role ?? null,
            nationality: '',
            salary_lakhs: tpl.salary_lakhs,
            status: tpl.status || 'RETAINED',
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      if (retainedRows.length > 0) {
        const { error: retainedErr } = await this.supabase.from('existing_squad_players').insert(retainedRows);
        if (retainedErr) {
          await rollbackPartialRoom();
          throw new AuctionError(`Failed to seed existing squad players: ${retainedErr.message}`, 500, 'DB_ERROR');
        }
      }
    }

    await this.logEvent(roomId, 'ROOM_CREATED', hostName, `Created auction room "${roomName}" (${roomCode}).`);

    return {
      roomCode,
      roomId,
      hostToken,
      participantToken,
      participantId,
      snapshot: await this.getSnapshotById(roomId),
    };
  }

  async joinRoom(input: {
    roomCode: string;
    displayName: string;
    existingParticipantToken?: string;
  }): Promise<JoinRoomResult> {
    const displayName = input.displayName.trim();
    if (!displayName && !input.existingParticipantToken) {
      throw new AuctionError('Display name is required.');
    }

    const room = await this.getRoomByCodeOrThrow(input.roomCode);
    const roomId = room.id as string;

    if (input.existingParticipantToken) {
      const { data: existing } = await this.supabase
        .from('room_participants')
        .select('*')
        .eq('room_id', roomId)
        .eq('participant_token', input.existingParticipantToken)
        .maybeSingle();
      if (existing) {
        await this.supabase
          .from('room_participants')
          .update({ connection_status: 'CONNECTED' })
          .eq('id', existing.id);
        return {
          roomId,
          roomCode: room.room_code as string,
          participantId: existing.id as string,
          participantToken: existing.participant_token as string,
          role: existing.role as 'HOST' | 'PARTICIPANT',
          hostToken: existing.role === 'HOST' ? (room.host_token as string) : undefined,
          snapshot: await this.getSnapshotById(roomId),
        };
      }
    }

    const { data: dupName } = await this.supabase
      .from('room_participants')
      .select('id')
      .eq('room_id', roomId)
      .ilike('participant_name', displayName)
      .maybeSingle();
    if (dupName) {
      throw new AuctionError(
        `Display name "${displayName}" is already taken in this room. Please choose another name.`,
        409,
        'DUPLICATE_NAME'
      );
    }

    const participantId = crypto.randomUUID();
    const participantToken = crypto.randomBytes(24).toString('hex');

    const { error } = await this.supabase.from('room_participants').insert({
      id: participantId,
      room_id: roomId,
      participant_name: displayName,
      participant_token: participantToken,
      role: 'PARTICIPANT',
      connection_status: 'CONNECTED',
    });
    if (error) throw new AuctionError(error.message, 500, 'DB_ERROR');

    await this.logEvent(roomId, 'PARTICIPANT_JOINED', displayName, `${displayName} joined the waiting lobby.`);

    return {
      roomId,
      roomCode: room.room_code as string,
      participantId,
      participantToken,
      role: 'PARTICIPANT',
      snapshot: await this.getSnapshotById(roomId),
    };
  }

  async reconnectSession(roomCode: string, participantToken: string): Promise<ReconnectResult> {
    const room = await this.getRoomByCodeOrThrow(roomCode);
    const roomId = room.id as string;
    const partRow = await this.requireParticipant(roomId, participantToken);

    await this.supabase
      .from('room_participants')
      .update({ connection_status: 'CONNECTED' })
      .eq('id', partRow.id);

    const snapshot = await this.getSnapshotById(roomId);
    const participant = snapshot.participants.find((p) => p.id === partRow.id)!;

    return {
      roomId,
      participant,
      hostToken: participant.role === 'HOST' ? (room.host_token as string) : undefined,
      snapshot,
    };
  }

  async setParticipantConnection(participantToken: string, connected: boolean): Promise<string | null> {
    const { data } = await this.supabase
      .from('room_participants')
      .select('id, room_id')
      .eq('participant_token', participantToken)
      .maybeSingle();
    if (!data) return null;
    await this.supabase
      .from('room_participants')
      .update({ connection_status: connected ? 'CONNECTED' : 'DISCONNECTED' })
      .eq('id', data.id);
    return data.room_id as string;
  }

  async selectTeam(roomId: string, participantToken: string, teamCode: TeamCode | null): Promise<RoomSnapshot> {
    const room = await this.getRoomByIdOrThrow(roomId);
    if (room.status !== 'LOBBY') {
      throw new AuctionError('Team selection is locked once the auction has started.', 400, 'AUCTION_STARTED');
    }
    const participant = await this.requireParticipant(roomId, participantToken);
    const participantId = participant.id as string;

    if (teamCode === null) {
      await this.supabase
        .from('teams')
        .update({ owner_participant_id: null })
        .eq('room_id', roomId)
        .eq('owner_participant_id', participantId);
      await this.supabase
        .from('room_participants')
        .update({ team_id: null })
        .eq('id', participantId);
      return this.getSnapshotById(roomId);
    }

    const { data: targetTeam } = await this.supabase
      .from('teams')
      .select('*')
      .eq('room_id', roomId)
      .eq('team_code', teamCode)
      .maybeSingle();
    if (!targetTeam) throw new AuctionError(`Team "${teamCode}" not found.`, 404, 'TEAM_NOT_FOUND');

    if (targetTeam.owner_participant_id && targetTeam.owner_participant_id !== participantId) {
      throw new AuctionError(
        `${targetTeam.team_name} (${teamCode}) is already taken by another participant.`,
        409,
        'TEAM_TAKEN'
      );
    }

    await this.supabase
      .from('teams')
      .update({ owner_participant_id: null })
      .eq('room_id', roomId)
      .eq('owner_participant_id', participantId);

    await this.supabase
      .from('teams')
      .update({ owner_participant_id: participantId })
      .eq('id', targetTeam.id);

    await this.supabase
      .from('room_participants')
      .update({ team_id: targetTeam.id })
      .eq('id', participantId);

    await this.logEvent(
      roomId,
      'TEAM_SELECTED',
      participant.participant_name as string,
      `Selected ${targetTeam.team_name} (${teamCode}).`,
      { teamId: targetTeam.id as string }
    );

    return this.getSnapshotById(roomId);
  }

  async updateTeamInitials(
    roomId: string,
    hostToken: string,
    teamCode: TeamCode,
    updates: {
      remainingPurseLakhs: number;
      existingSquadCount: number;
      openSlots: number;
      overseasSlots: number;
    }
  ): Promise<RoomSnapshot> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.status !== 'LOBBY') {
      throw new AuctionError('Cannot modify initial team values after the auction has started.');
    }
    const maxSquadSize = updates.existingSquadCount + updates.openSlots;
    const maxOverseas = Math.max(8, updates.overseasSlots);
    const existingOverseasCount = Math.max(0, maxOverseas - updates.overseasSlots);

    await this.supabase
      .from('teams')
      .update({
        initial_purse: updates.remainingPurseLakhs,
        remaining_purse: updates.remainingPurseLakhs,
        existing_squad_count: updates.existingSquadCount,
        existing_overseas_count: existingOverseasCount,
        max_squad_size: maxSquadSize,
        max_overseas: maxOverseas,
      })
      .eq('room_id', roomId)
      .eq('team_code', teamCode);

    return this.getSnapshotById(roomId);
  }

  async importExistingSquadPlayers(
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
  ): Promise<RoomSnapshot> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.status !== 'LOBBY') {
      throw new AuctionError('Cannot modify existing squad lists after the auction has started.');
    }

    const { data: team } = await this.supabase
      .from('teams')
      .select('id')
      .eq('room_id', roomId)
      .eq('team_code', teamCode)
      .maybeSingle();
    if (!team) throw new AuctionError(`Team "${teamCode}" not found.`, 404);

    if (replaceTeamExisting) {
      await this.supabase
        .from('existing_squad_players')
        .delete()
        .eq('room_id', roomId)
        .eq('team_id', team.id);
    }

    for (const raw of entries) {
      const rawName = raw.playerName.trim();
      if (!rawName) continue;
      const hasStar = rawName.includes('*');
      const hasTraded = /\(T\)/i.test(rawName);
      const cleanName = rawName.replace(/\*/g, '').replace(/\(T\)/gi, '').replace(/\s+/g, ' ').trim();
      const normalized = normalizePlayerName(cleanName);
      if (!normalized) continue;

      const { data: dup } = await this.supabase
        .from('existing_squad_players')
        .select('id')
        .eq('room_id', roomId)
        .eq('normalized_name', normalized)
        .maybeSingle();
      if (dup) {
        throw new AuctionError(`Player "${cleanName}" is already in an existing squad in this room.`, 409);
      }

      await this.supabase.from('existing_squad_players').insert({
        room_id: roomId,
        team_id: team.id,
        player_name: cleanName,
        normalized_name: normalized,
        is_overseas: Boolean(raw.isOverseas || hasStar),
        is_traded: Boolean(raw.isTraded || hasTraded),
        role: raw.role?.trim() || null,
        nationality: raw.nationality?.trim() || '',
        status: 'RETAINED',
      });
    }

    await this.logEvent(roomId, 'EXISTING_SQUAD_IMPORTED', room.host_name as string, `Imported existing squad for ${teamCode}.`);
    return this.getSnapshotById(roomId);
  }

  async deleteExistingSquadPlayer(roomId: string, hostToken: string, playerId: string): Promise<RoomSnapshot> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.status !== 'LOBBY') {
      throw new AuctionError('Cannot modify existing squad lists after the auction has started.');
    }
    await this.supabase.from('existing_squad_players').delete().eq('id', playerId).eq('room_id', roomId);
    return this.getSnapshotById(roomId);
  }

  private async upsertPoolPlayer(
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
    },
    sortOrder: number
  ): Promise<void> {
    const cleanName = input.playerName.trim();
    if (!cleanName) throw new AuctionError('Player name is required.');
    const normalized = normalizePlayerName(cleanName);

    const { data: existingMatch } = await this.supabase
      .from('existing_squad_players')
      .select('team_id')
      .eq('room_id', roomId)
      .eq('normalized_name', normalized)
      .maybeSingle();
    if (existingMatch) {
      throw new AuctionError(
        `Duplicate/Owned player: "${cleanName}" already belongs to an existing squad and cannot enter the auction.`,
        409,
        'EXISTING_SQUAD_PLAYER'
      );
    }

    const basePriceLakhs = Math.round(input.basePriceLakhs);
    if (!Number.isFinite(basePriceLakhs) || basePriceLakhs <= 0) {
      throw new AuctionError(`Invalid base price for "${cleanName}".`, 400, 'INVALID_BASE_PRICE');
    }
    const role = parsePlayerRole(input.role);

    const { data: existingMaster } = await this.supabase
      .from('players')
      .select('id')
      .eq('normalized_name', normalized)
      .maybeSingle();

    let playerId = existingMaster?.id as string | undefined;
    if (!playerId) {
      const { data: inserted, error } = await this.supabase
        .from('players')
        .insert({
          player_name: cleanName,
          normalized_name: normalized,
          country: (input.nationality || 'India').trim() || 'India',
          category: role,
          base_price: basePriceLakhs,
          is_overseas: Boolean(input.isOverseas),
          image_url: (input.imageUrl || '').trim(),
          stats_json: input.stats || {},
        })
        .select('id')
        .single();
      if (error) throw new AuctionError(error.message, 500, 'DB_ERROR');
      playerId = inserted.id as string;
    }

    const { data: dupInRoom } = await this.supabase
      .from('auction_players')
      .select('id')
      .eq('room_id', roomId)
      .eq('player_id', playerId)
      .maybeSingle();
    if (dupInRoom) {
      throw new AuctionError(`Duplicate player entry: "${cleanName}" is already in the auction pool.`, 409, 'DUPLICATE_PLAYER');
    }

    const { error: apErr } = await this.supabase.from('auction_players').insert({
      room_id: roomId,
      player_id: playerId,
      auction_set: (input.auctionSet || 'Pool 1').trim() || 'Pool 1',
      status: input.approved === false ? 'PENDING' : 'APPROVED',
      auction_order: sortOrder,
    });
    if (apErr) throw new AuctionError(apErr.message, 500, 'DB_ERROR');
  }

  async addAuctionPlayer(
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
  ): Promise<RoomSnapshot> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.pool_locked) throw new AuctionError('Auction player pool is locked.');
    const { count } = await this.supabase
      .from('auction_players')
      .select('*', { count: 'exact', head: true })
      .eq('room_id', roomId);
    await this.upsertPoolPlayer(roomId, input, (count ?? 0) + 1);
    return this.getSnapshotById(roomId);
  }

  async bulkAddAuctionPlayers(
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
  ): Promise<{ added: number; snapshot: RoomSnapshot }> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.pool_locked) throw new AuctionError('Auction player pool is locked.');
    if (!Array.isArray(players) || players.length === 0) {
      throw new AuctionError('No valid player rows found to upload.');
    }
    const { count } = await this.supabase
      .from('auction_players')
      .select('*', { count: 'exact', head: true })
      .eq('room_id', roomId);
    let order = (count ?? 0) + 1;
    let added = 0;
    for (const p of players) {
      await this.upsertPoolPlayer(roomId, p, order++);
      added++;
    }
    return { added, snapshot: await this.getSnapshotById(roomId) };
  }

  async updateAuctionPlayer(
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
  ): Promise<RoomSnapshot> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.pool_locked) throw new AuctionError('Unlock the auction pool before editing players.');

    const { data: ap } = await this.supabase
      .from('auction_players')
      .select('*')
      .eq('room_id', roomId)
      .eq('player_id', playerId)
      .maybeSingle();
    if (!ap) throw new AuctionError('Player not found in auction pool.', 404);

    if (updates.basePriceLakhs !== undefined || updates.role !== undefined || updates.playerName !== undefined) {
      const playerPatch: Record<string, unknown> = {};
      if (updates.playerName !== undefined) {
        playerPatch.player_name = updates.playerName.trim();
        playerPatch.normalized_name = normalizePlayerName(updates.playerName);
      }
      if (updates.role !== undefined) playerPatch.category = parsePlayerRole(updates.role);
      if (updates.nationality !== undefined) playerPatch.country = updates.nationality.trim();
      if (updates.isOverseas !== undefined) playerPatch.is_overseas = Boolean(updates.isOverseas);
      if (updates.basePriceLakhs !== undefined) playerPatch.base_price = Math.round(updates.basePriceLakhs);
      if (updates.imageUrl !== undefined) playerPatch.image_url = updates.imageUrl.trim();
      if (updates.stats !== undefined) playerPatch.stats_json = updates.stats;
      await this.supabase.from('players').update(playerPatch).eq('id', playerId);
    }

    const apPatch: Record<string, unknown> = {};
    if (updates.auctionSet !== undefined) apPatch.auction_set = updates.auctionSet.trim();
    if (updates.status !== undefined) apPatch.status = updates.status;
    if (Object.keys(apPatch).length > 0) {
      await this.supabase.from('auction_players').update(apPatch).eq('id', ap.id);
    }

    return this.getSnapshotById(roomId);
  }

  async deleteAuctionPlayer(roomId: string, hostToken: string, playerId: string): Promise<RoomSnapshot> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.pool_locked) throw new AuctionError('Unlock the auction pool before deleting players.');
    await this.supabase.from('auction_players').delete().eq('room_id', roomId).eq('player_id', playerId);
    return this.getSnapshotById(roomId);
  }

  async approveAllPendingPlayers(roomId: string, hostToken: string): Promise<RoomSnapshot> {
    await this.requireHost(roomId, hostToken);
    await this.supabase
      .from('auction_players')
      .update({ status: 'APPROVED' })
      .eq('room_id', roomId)
      .eq('status', 'PENDING');
    return this.getSnapshotById(roomId);
  }

  async setPoolLock(roomId: string, hostToken: string, locked: boolean): Promise<RoomSnapshot> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.status !== 'LOBBY' && !locked) {
      throw new AuctionError('Cannot unlock the pool while the auction is active.');
    }
    if (locked) {
      const { count } = await this.supabase
        .from('auction_players')
        .select('*', { count: 'exact', head: true })
        .eq('room_id', roomId)
        .eq('status', 'APPROVED');
      if (!count) throw new AuctionError('Approve at least 1 player before locking the auction pool.');
    }
    await this.supabase.from('auction_rooms').update({ pool_locked: locked }).eq('id', roomId);
    return this.getSnapshotById(roomId);
  }

  async updateSettings(
    roomId: string,
    hostToken: string,
    updates: Partial<Omit<AuctionSettings, 'room_id'>> & { custom_participant_mode?: boolean }
  ): Promise<RoomSnapshot> {
    await this.requireHost(roomId, hostToken);
    const { custom_participant_mode, ...settingsPatch } = updates;
    if (Object.keys(settingsPatch).length > 0) {
      await this.supabase.from('auction_settings').update(settingsPatch).eq('room_id', roomId);
    }
    if (custom_participant_mode !== undefined) {
      await this.supabase
        .from('auction_rooms')
        .update({ custom_participant_mode: Boolean(custom_participant_mode) })
        .eq('id', roomId);
    }
    if (settingsPatch.starting_timer_sec !== undefined) {
      await this.supabase
        .from('auction_rooms')
        .update({ auction_timer_seconds: settingsPatch.starting_timer_sec })
        .eq('id', roomId);
    }
    return this.getSnapshotById(roomId);
  }

  async startAuction(roomId: string, hostToken: string): Promise<RoomSnapshot> {
    const room = await this.requireHost(roomId, hostToken);
    if (room.status !== 'LOBBY') throw new AuctionError('Auction has already started.');
    if (!room.pool_locked) throw new AuctionError('Please approve and lock the player pool before starting.');

    const { data: teams } = await this.supabase.from('teams').select('team_code, owner_participant_id').eq('room_id', roomId);
    const unclaimed = (teams || []).filter((t) => !t.owner_participant_id);
    if (!room.custom_participant_mode && unclaimed.length > 0) {
      throw new AuctionError('Waiting for all 10 teams to be claimed, or enable Custom Participant Mode.', 400, 'TEAMS_INCOMPLETE');
    }
    if ((teams || []).length - unclaimed.length === 0) {
      throw new AuctionError('At least 1 participant must select a team before starting.');
    }

    await this.supabase.from('auction_rooms').update({ status: 'LIVE' }).eq('id', roomId);
    await this.supabase.from('auction_state').update({ auction_status: 'LIVE', last_result_json: null }).eq('room_id', roomId);
    await this.presentNextPlayerInternal(roomId);
    return this.getSnapshotById(roomId);
  }

  private async presentNextPlayerInternal(roomId: string, specificPlayerId?: string): Promise<boolean> {
    const { data: settings } = await this.supabase
      .from('auction_settings')
      .select('*')
      .eq('room_id', roomId)
      .maybeSingle();

    let query = this.supabase
      .from('auction_players')
      .select('*, players(*)')
      .eq('room_id', roomId)
      .eq('status', 'APPROVED');

    if (specificPlayerId) {
      query = query.eq('player_id', specificPlayerId);
    } else {
      query = query.order('auction_order', { ascending: true }).limit(1);
    }

    const { data: rows } = await query;
    const nextAp = rows?.[0] as Record<string, unknown> | undefined;
    if (!nextAp) {
      await this.supabase.from('auction_rooms').update({ current_player_id: null }).eq('id', roomId);
      await this.supabase
        .from('auction_state')
        .update({
          current_player_id: null,
          highest_bid: 0,
          highest_bidder_team_id: null,
          timer_end_at: null,
          timer_remaining_ms: null,
          updated_at: new Date().toISOString(),
        })
        .eq('room_id', roomId);
      return false;
    }

    const player = nextAp.players as Record<string, unknown>;
    const timerSec = (settings?.starting_timer_sec as number) ?? 30;
    const endsAt = new Date(Date.now() + timerSec * 1000).toISOString();

    await this.supabase.from('auction_players').update({ status: 'IN_AUCTION', current_bid: player.base_price }).eq('id', nextAp.id);
    await this.supabase.from('auction_rooms').update({ current_player_id: nextAp.player_id }).eq('id', roomId);
    await this.supabase
      .from('auction_state')
      .update({
        current_player_id: nextAp.player_id,
        highest_bid: player.base_price,
        highest_bidder_team_id: null,
        timer_end_at: endsAt,
        timer_remaining_ms: null,
        last_result_json: null,
        updated_at: new Date().toISOString(),
      })
      .eq('room_id', roomId);

    return true;
  }

  async presentNextPlayer(roomId: string, hostToken: string, specificPlayerId?: string): Promise<RoomSnapshot> {
    await this.requireHost(roomId, hostToken);
    const { data: state } = await this.supabase.from('auction_state').select('current_player_id').eq('room_id', roomId).single();
    if (state?.current_player_id) throw new AuctionError('Settle or skip the current player first.');
    const found = await this.presentNextPlayerInternal(roomId, specificPlayerId);
    if (!found) throw new AuctionError('No more approved players waiting in the queue.');
    return this.getSnapshotById(roomId);
  }

  async placeBid(
    roomId: string,
    participantToken: string,
    requestedAmountLakhs?: number
  ): Promise<{ snapshot: RoomSnapshot; bid: BidRecord }> {
    const participant = await this.requireParticipant(roomId, participantToken);

    const { data, error } = await this.supabase.rpc('place_bid_atomic', {
      p_room_id: roomId,
      p_participant_id: participant.id,
      p_requested_amount: requestedAmountLakhs ?? null,
      p_participant_token: participantToken,
    });
    if (error) mapRpcError(error);

    const snapshot = await this.getSnapshotById(roomId);
    const latestBid = snapshot.current_bids[0] ?? {
      id: crypto.randomUUID(),
      room_id: roomId,
      auction_player_id: snapshot.room.current_player_id || '',
      team_code: (data?.team_code as TeamCode) || 'CSK',
      participant_id: participant.id as string,
      participant_name: participant.participant_name as string,
      amount_lakhs: Number(data?.bid_amount ?? snapshot.room.current_bid_lakhs),
      bid_sequence: 1,
      created_at: Date.now(),
    };

    return { snapshot, bid: latestBid };
  }

  async settleCurrentPlayer(
    roomId: string,
    opts: { hostToken?: string; forceOutcome?: 'SOLD' | 'UNSOLD' | 'SKIPPED' } = {}
  ): Promise<{ snapshot: RoomSnapshot; settled: LastAuctionResult }> {
    if (opts.hostToken) await this.requireHost(roomId, opts.hostToken);

    const { data, error } = await this.supabase.rpc('settle_player_atomic', {
      p_room_id: roomId,
      p_force_outcome: opts.forceOutcome ?? null,
      p_host_token: opts.hostToken ?? null,
    });
    if (error) mapRpcError(error);

    const snapshot = await this.getSnapshotById(roomId);
    const settled: LastAuctionResult = {
      type: (data?.outcome as LastAuctionResult['type']) || 'UNSOLD',
      player_id: (data?.player_id as string) || '',
      player_name: (data?.player_name as string) || '',
      team_code: (data?.team_code as TeamCode) || null,
      team_name: (data?.team_name as string) || null,
      participant_name: null,
      price_lakhs: Number(data?.price_lakhs ?? 0),
      timestamp: Date.now(),
    };
    return { snapshot, settled };
  }

  async pauseAuction(roomId: string, hostToken: string): Promise<RoomSnapshot> {
    await this.requireHost(roomId, hostToken);
    const { data: state } = await this.supabase.from('auction_state').select('*').eq('room_id', roomId).single();
    if (state.auction_status !== 'LIVE') throw new AuctionError('Only a LIVE auction can be paused.');
    const remainingMs = state.timer_end_at ? Math.max(0, new Date(state.timer_end_at).getTime() - Date.now()) : null;

    await this.supabase.from('auction_rooms').update({ status: 'PAUSED' }).eq('id', roomId);
    await this.supabase
      .from('auction_state')
      .update({ auction_status: 'PAUSED', timer_remaining_ms: remainingMs, timer_end_at: null })
      .eq('room_id', roomId);
    return this.getSnapshotById(roomId);
  }

  async resumeAuction(roomId: string, hostToken: string): Promise<RoomSnapshot> {
    await this.requireHost(roomId, hostToken);
    const { data: state } = await this.supabase.from('auction_state').select('*').eq('room_id', roomId).single();
    if (state.auction_status !== 'PAUSED') throw new AuctionError('Auction is not paused.');
    const nextEndsAt =
      state.timer_remaining_ms !== null
        ? new Date(Date.now() + Math.max(3000, state.timer_remaining_ms)).toISOString()
        : null;

    await this.supabase.from('auction_rooms').update({ status: 'LIVE' }).eq('id', roomId);
    await this.supabase
      .from('auction_state')
      .update({ auction_status: 'LIVE', timer_end_at: nextEndsAt, timer_remaining_ms: null })
      .eq('room_id', roomId);
    return this.getSnapshotById(roomId);
  }

  async reAuctionPlayer(roomId: string, hostToken: string, playerId: string, presentNow = false): Promise<RoomSnapshot> {
    await this.requireHost(roomId, hostToken);
    await this.supabase
      .from('auction_players')
      .update({ status: 'APPROVED' })
      .eq('room_id', roomId)
      .eq('player_id', playerId);

    if (presentNow) {
      await this.presentNextPlayerInternal(roomId, playerId);
    }
    return this.getSnapshotById(roomId);
  }

  async reversePurchase(roomId: string, hostToken: string, purchaseId: string, reason: string): Promise<RoomSnapshot> {
    await this.requireHost(roomId, hostToken);
    const { error } = await this.supabase.rpc('reverse_purchase_atomic', {
      p_room_id: roomId,
      p_purchase_id: purchaseId,
      p_reason: reason,
      p_host_token: hostToken,
    });
    if (error) mapRpcError(error);
    return this.getSnapshotById(roomId);
  }

  async completeAuction(roomId: string, hostToken: string): Promise<RoomSnapshot> {
    await this.requireHost(roomId, hostToken);
    await this.supabase.from('auction_rooms').update({ status: 'COMPLETED' }).eq('id', roomId);
    await this.supabase
      .from('auction_state')
      .update({ auction_status: 'COMPLETED', timer_end_at: null, timer_remaining_ms: null })
      .eq('room_id', roomId);
    return this.getSnapshotById(roomId);
  }

  async getExpiredLiveRoomIds(now = Date.now()): Promise<string[]> {
    const { data } = await this.supabase
      .from('auction_state')
      .select('room_id')
      .eq('auction_status', 'LIVE')
      .not('current_player_id', 'is', null)
      .lte('timer_end_at', new Date(now).toISOString());
    return (data || []).map((r) => r.room_id as string);
  }

  async getAutoAdvanceReadyRoomIds(now = Date.now()): Promise<string[]> {
    const { data } = await this.supabase
      .from('auction_state')
      .select('room_id, updated_at')
      .eq('auction_status', 'LIVE')
      .is('current_player_id', null);
    if (!data || data.length === 0) return [];
    const ready: string[] = [];
    for (const r of data) {
      const { data: settings } = await this.supabase
        .from('auction_settings')
        .select('auto_advance_sec')
        .eq('room_id', r.room_id)
        .maybeSingle();
      const autoSec = (settings?.auto_advance_sec as number) ?? 4;
      if (autoSec > 0 && now - new Date(r.updated_at as string).getTime() >= autoSec * 1000) {
        ready.push(r.room_id as string);
      }
    }
    return ready;
  }

  async tryAutoAdvanceRoom(roomId: string): Promise<{ changed: boolean; completed: boolean; snapshot?: RoomSnapshot }> {
    const { data: state } = await this.supabase.from('auction_state').select('*').eq('room_id', roomId).maybeSingle();
    if (!state || state.auction_status !== 'LIVE' || state.current_player_id !== null) {
      return { changed: false, completed: false };
    }
    const presented = await this.presentNextPlayerInternal(roomId);
    if (!presented) {
      await this.supabase.from('auction_rooms').update({ status: 'COMPLETED' }).eq('id', roomId);
      await this.supabase.from('auction_state').update({ auction_status: 'COMPLETED' }).eq('room_id', roomId);
      return { changed: true, completed: true, snapshot: await this.getSnapshotById(roomId) };
    }
    return { changed: true, completed: false, snapshot: await this.getSnapshotById(roomId) };
  }

  async getTeamSquad(roomId: string, teamCode: TeamCode): Promise<TeamSquadResult> {
    const snapshot = await this.getSnapshotById(roomId);
    const team = snapshot.teams.find((t) => t.team_code === teamCode);
    if (!team) throw new AuctionError(`Team "${teamCode}" not found in this room.`, 404, 'TEAM_NOT_FOUND');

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

  async getSnapshotById(roomId: string): Promise<RoomSnapshot> {
    const r = await this.getRoomByIdOrThrow(roomId);

    const [
      { data: stateRow },
      { data: settingsRow },
      { data: teamRows },
      { data: participantRows },
      { data: existingRows },
      { data: poolRows },
      { data: purchaseRows },
      { data: eventRows },
    ] = await Promise.all([
      this.supabase.from('auction_state').select('*').eq('room_id', roomId).maybeSingle(),
      this.supabase.from('auction_settings').select('*').eq('room_id', roomId).maybeSingle(),
      this.supabase.from('teams').select('*').eq('room_id', roomId).order('team_code', { ascending: true }),
      this.supabase.from('room_participants').select('*').eq('room_id', roomId).order('joined_at', { ascending: true }),
      this.supabase.from('existing_squad_players').select('*').eq('room_id', roomId).order('player_name', { ascending: true }),
      this.supabase.from('auction_players').select('*, players(*)').eq('room_id', roomId).order('auction_order', { ascending: true }),
      this.supabase.from('team_players').select('*, players(*)').eq('room_id', roomId).order('created_at', { ascending: false }),
      this.supabase.from('auction_history').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(80),
    ]);

    const partMap = new Map((participantRows || []).map((p) => [p.id as string, p]));
    const teamById = new Map((teamRows || []).map((t) => [t.id as string, t]));

    const currentPlayerId = (stateRow?.current_player_id as string) || null;
    const { data: bidRows } = currentPlayerId
      ? await this.supabase
          .from('bids')
          .select('*')
          .eq('room_id', roomId)
          .eq('player_id', currentPlayerId)
          .order('bid_amount', { ascending: false })
      : { data: [] };

    const highestTeam = stateRow?.highest_bidder_team_id
      ? teamById.get(stateRow.highest_bidder_team_id as string)
      : undefined;

    const room: AuctionRoom = {
      id: r.id as string,
      room_code: r.room_code as string,
      room_name: r.room_name as string,
      host_name: (r.host_name as string) || '',
      status: ((stateRow?.auction_status as string) || (r.status as string)) as AuctionRoom['status'],
      pool_locked: Boolean(r.pool_locked),
      custom_participant_mode: Boolean(r.custom_participant_mode),
      current_player_id: currentPlayerId,
      current_bid_lakhs: (stateRow?.highest_bid as number) ?? 0,
      highest_bidder_team_code: (highestTeam?.team_code as TeamCode) || null,
      highest_bidder_participant_id: null,
      timer_ends_at: stateRow?.timer_end_at ? new Date(stateRow.timer_end_at as string).getTime() : null,
      timer_remaining_ms: (stateRow?.timer_remaining_ms as number) ?? null,
      last_result: (stateRow?.last_result_json as LastAuctionResult) || null,
      created_at: new Date(r.created_at as string).getTime(),
      updated_at: stateRow?.updated_at ? new Date(stateRow.updated_at as string).getTime() : Date.now(),
    };

    const settings: AuctionSettings = {
      room_id: roomId,
      starting_timer_sec: (settingsRow?.starting_timer_sec as number) ?? 30,
      timer_reset_rule: (settingsRow?.timer_reset_rule as AuctionSettings['timer_reset_rule']) ?? 'RESET_FULL',
      timer_extend_sec: (settingsRow?.timer_extend_sec as number) ?? 10,
      min_bid_increment_lakhs: (settingsRow?.min_bid_increment_lakhs as number) ?? 20,
      increment_mode: (settingsRow?.increment_mode as AuctionSettings['increment_mode']) ?? 'IPL_SLABS',
      presentation_order: (settingsRow?.presentation_order as AuctionSettings['presentation_order']) ?? 'SET_ORDER',
      max_squad_size: (settingsRow?.max_squad_size as number) ?? 25,
      max_overseas: (settingsRow?.max_overseas as number) ?? 8,
      auto_advance_sec: (settingsRow?.auto_advance_sec as number) ?? 4,
      custom_rules_note: (settingsRow?.custom_rules_note as string) ?? '',
    };

    const teams: TeamState[] = (teamRows || []).map((t) => {
      const totalSquadSize = (t.existing_squad_count as number) + (t.purchased_count as number);
      const totalOverseas = (t.existing_overseas_count as number) + (t.purchased_overseas_count as number);
      const owner = t.owner_participant_id ? partMap.get(t.owner_participant_id as string) : undefined;
      return {
        id: t.id as string,
        room_id: roomId,
        team_code: t.team_code as TeamCode,
        team_name: t.team_name as string,
        short_name: t.team_code as TeamCode,
        primary_color: t.primary_color as string,
        secondary_color: t.secondary_color as string,
        initial_purse_lakhs: t.initial_purse as number,
        remaining_purse_lakhs: t.remaining_purse as number,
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
        owner_display_name: (owner?.participant_name as string) || null,
      };
    });

    const participants: Participant[] = (participantRows || []).map((p) => {
      const team = p.team_id ? teamById.get(p.team_id as string) : undefined;
      return {
        id: p.id as string,
        room_id: roomId,
        display_name: p.participant_name as string,
        role: p.role as Participant['role'],
        team_code: (team?.team_code as TeamCode) || null,
        is_connected: p.connection_status === 'CONNECTED',
        last_seen_at: Date.now(),
        created_at: new Date(p.joined_at as string).getTime(),
      };
    });

    const existing_squad_players: ExistingSquadPlayer[] = (existingRows || []).map((e) => {
      const team = teamById.get(e.team_id as string);
      return {
        id: e.id as string,
        room_id: roomId,
        team_code: (team?.team_code as TeamCode) || 'CSK',
        player_name: e.player_name as string,
        is_overseas: Boolean(e.is_overseas),
        is_traded: Boolean(e.is_traded),
        role: (e.role as string) || null,
        nationality: (e.nationality as string) || '',
        salary_lakhs: (e.salary_lakhs as number) ?? null,
        status: (e.status as string) || 'RETAINED',
        notes: '',
        created_at: new Date(e.created_at as string).getTime(),
      };
    });

    const auction_players: AuctionPlayer[] = (poolRows || []).map((ap) => {
      const p = ap.players as Record<string, unknown>;
      const soldTeam = ap.sold_team_id ? teamById.get(ap.sold_team_id as string) : undefined;
      return {
        id: p.id as string,
        room_id: roomId,
        player_name: p.player_name as string,
        image_url: (p.image_url as string) || '',
        role: p.category as PlayerRole,
        nationality: p.country as string,
        is_overseas: Boolean(p.is_overseas),
        base_price_lakhs: p.base_price as number,
        auction_set: (ap.auction_set as string) || 'Pool 1',
        stats: (p.stats_json as PlayerStats) || {},
        sort_order: (ap.auction_order as number) ?? 0,
        status: ap.status as AuctionPlayer['status'],
        sold_to_team_code: (soldTeam?.team_code as TeamCode) || null,
        sold_price_lakhs: (ap.sold_price as number) ?? null,
        created_at: new Date(p.created_at as string).getTime(),
      };
    });

    const current_bids: BidRecord[] = (bidRows || []).map((b, idx, arr) => {
      const team = teamById.get(b.team_id as string);
      const part = partMap.get(b.participant_id as string);
      return {
        id: b.id as string,
        room_id: roomId,
        auction_player_id: b.player_id as string,
        team_code: (team?.team_code as TeamCode) || 'CSK',
        participant_id: b.participant_id as string,
        participant_name: (part?.participant_name as string) || 'Bidder',
        amount_lakhs: b.bid_amount as number,
        bid_sequence: arr.length - idx,
        created_at: new Date(b.created_at as string).getTime(),
      };
    });

    const purchases: PurchaseRecord[] = (purchaseRows || []).map((pu) => {
      const p = pu.players as Record<string, unknown>;
      const team = teamById.get(pu.team_id as string);
      return {
        id: pu.id as string,
        room_id: roomId,
        auction_player_id: pu.player_id as string,
        player_name: p.player_name as string,
        player_role: p.category as PlayerRole,
        is_overseas: Boolean(p.is_overseas),
        nationality: p.country as string,
        base_price_lakhs: p.base_price as number,
        team_code: (team?.team_code as TeamCode) || 'CSK',
        participant_id: null,
        participant_name: null,
        purchase_price_lakhs: pu.purchase_price as number,
        is_reversed: Boolean(pu.is_reversed),
        reversal_reason: (pu.reversal_reason as string) || null,
        reversed_at: pu.reversed_at ? new Date(pu.reversed_at as string).getTime() : null,
        created_at: new Date(pu.created_at as string).getTime(),
      };
    });

    const events: AuctionEvent[] = (eventRows || []).map((ev) => ({
      id: ev.id as string,
      room_id: roomId,
      event_type: ev.action as string,
      actor_name: '',
      message: (ev.details as string) || (ev.action as string),
      metadata_json: '{}',
      created_at: new Date(ev.created_at as string).getTime(),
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
