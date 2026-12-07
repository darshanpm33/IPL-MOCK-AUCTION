import type {
  AuctionSettings,
  BidRecord,
  LastAuctionResult,
  Participant,
  PlayerStats,
  RoomSnapshot,
  TeamCode,
} from '../../../frontend/src/shared/types';

export interface CreateRoomResult {
  roomCode: string;
  roomId: string;
  hostToken: string;
  participantToken: string;
  participantId: string;
  snapshot: RoomSnapshot;
}

export interface JoinRoomResult {
  roomId: string;
  roomCode: string;
  participantId: string;
  participantToken: string;
  role: 'HOST' | 'PARTICIPANT';
  hostToken?: string;
  snapshot: RoomSnapshot;
}

export interface ReconnectResult {
  roomId: string;
  participant: Participant;
  hostToken?: string;
  snapshot: RoomSnapshot;
}

export interface TeamSquadResult {
  room_id: string;
  team: RoomSnapshot['teams'][number];
  retained_players: RoomSnapshot['existing_squad_players'];
  purchased_players: RoomSnapshot['purchases'];
  summary: {
    total_players: number;
    retained_count: number;
    purchased_count: number;
    overseas_count: number;
    indian_count: number;
    total_auction_spending_lakhs: number;
    remaining_purse_lakhs: number;
    available_slots: number;
    available_overseas_slots: number;
  };
}

export interface IAuctionService {
  readonly backendName: 'sqlite' | 'supabase';

  requireParticipantAccess(roomId: string, participantToken: string): Promise<void> | void;

  createRoom(input: { hostName: string; roomName: string }): Promise<CreateRoomResult> | CreateRoomResult;
  joinRoom(input: {
    roomCode: string;
    displayName: string;
    existingParticipantToken?: string;
  }): Promise<JoinRoomResult> | JoinRoomResult;
  reconnectSession(roomCode: string, participantToken: string): Promise<ReconnectResult> | ReconnectResult;
  setParticipantConnection(participantToken: string, connected: boolean): Promise<string | null> | string | null;

  selectTeam(roomId: string, participantToken: string, teamCode: TeamCode | null): Promise<RoomSnapshot> | RoomSnapshot;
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
  ): Promise<RoomSnapshot> | RoomSnapshot;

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
    replaceTeamExisting?: boolean
  ): Promise<RoomSnapshot> | RoomSnapshot;
  deleteExistingSquadPlayer(roomId: string, hostToken: string, playerId: string): Promise<RoomSnapshot> | RoomSnapshot;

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
  ): Promise<RoomSnapshot> | RoomSnapshot;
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
  ): Promise<{ added: number; snapshot: RoomSnapshot }> | { added: number; snapshot: RoomSnapshot };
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
  ): Promise<RoomSnapshot> | RoomSnapshot;
  deleteAuctionPlayer(roomId: string, hostToken: string, playerId: string): Promise<RoomSnapshot> | RoomSnapshot;
  approveAllPendingPlayers(roomId: string, hostToken: string): Promise<RoomSnapshot> | RoomSnapshot;
  setPoolLock(roomId: string, hostToken: string, locked: boolean): Promise<RoomSnapshot> | RoomSnapshot;

  updateSettings(
    roomId: string,
    hostToken: string,
    updates: Partial<Omit<AuctionSettings, 'room_id'>> & { custom_participant_mode?: boolean }
  ): Promise<RoomSnapshot> | RoomSnapshot;

  startAuction(roomId: string, hostToken: string): Promise<RoomSnapshot> | RoomSnapshot;
  presentNextPlayer(roomId: string, hostToken: string, specificPlayerId?: string): Promise<RoomSnapshot> | RoomSnapshot;
  placeBid(
    roomId: string,
    participantToken: string,
    requestedAmountLakhs?: number
  ): Promise<{ snapshot: RoomSnapshot; bid: BidRecord }> | { snapshot: RoomSnapshot; bid: BidRecord };
  settleCurrentPlayer(
    roomId: string,
    opts?: { hostToken?: string; forceOutcome?: 'SOLD' | 'UNSOLD' | 'SKIPPED' }
  ): Promise<{ snapshot: RoomSnapshot; settled: LastAuctionResult }> | { snapshot: RoomSnapshot; settled: LastAuctionResult };

  pauseAuction(roomId: string, hostToken: string): Promise<RoomSnapshot> | RoomSnapshot;
  resumeAuction(roomId: string, hostToken: string): Promise<RoomSnapshot> | RoomSnapshot;
  reAuctionPlayer(
    roomId: string,
    hostToken: string,
    playerId: string,
    presentNow?: boolean
  ): Promise<RoomSnapshot> | RoomSnapshot;
  reversePurchase(
    roomId: string,
    hostToken: string,
    purchaseId: string,
    reason: string
  ): Promise<RoomSnapshot> | RoomSnapshot;
  completeAuction(roomId: string, hostToken: string): Promise<RoomSnapshot> | RoomSnapshot;

  getExpiredLiveRoomIds(now?: number): Promise<string[]> | string[];
  getAutoAdvanceReadyRoomIds(now?: number): Promise<string[]> | string[];
  tryAutoAdvanceRoom(roomId: string): Promise<{ changed: boolean; completed: boolean; snapshot?: RoomSnapshot }> | { changed: boolean; completed: boolean; snapshot?: RoomSnapshot };

  getTeamSquad(roomId: string, teamCode: TeamCode): Promise<TeamSquadResult> | TeamSquadResult;
  getSnapshotById(roomId: string): Promise<RoomSnapshot> | RoomSnapshot;
}
