import type {
  AuctionSettings,
  RoomSnapshot,
  TeamCode,
  PlayerStats,
} from '@shared/types';

export interface SessionAuth {
  roomId: string;
  roomCode: string;
  participantId: string;
  participantToken: string;
  role: 'HOST' | 'PARTICIPANT';
  hostToken?: string;
  displayName: string;
}

const SESSION_STORAGE_KEY = 'ipl_mock_auction_session_v1';

export function saveSession(session: SessionAuth): void {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function loadSession(): SessionAuth | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SessionAuth;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const fullUrl = url.startsWith('http') ? url : `${API_BASE_URL}${url}`;
  const res = await fetch(fullUrl, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  createRoom(hostName: string, roomName: string) {
    return request<{
      roomCode: string;
      roomId: string;
      hostToken: string;
      participantToken: string;
      participantId: string;
      snapshot: RoomSnapshot;
    }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ hostName, roomName }),
    });
  },

  joinRoom(roomCode: string, displayName: string, existingParticipantToken?: string) {
    return request<{
      roomId: string;
      roomCode: string;
      participantId: string;
      participantToken: string;
      role: 'HOST' | 'PARTICIPANT';
      hostToken?: string;
      snapshot: RoomSnapshot;
    }>('/api/rooms/join', {
      method: 'POST',
      body: JSON.stringify({ roomCode, displayName, existingParticipantToken }),
    });
  },

  reconnect(roomCode: string, participantToken: string) {
    return request<{
      roomId: string;
      hostToken?: string;
      snapshot: RoomSnapshot;
    }>('/api/rooms/reconnect', {
      method: 'POST',
      body: JSON.stringify({ roomCode, participantToken }),
    });
  },

  getTeamSquad(roomId: string, teamCode: TeamCode, participantToken?: string) {
    return request<{
      room_id: string;
      team: import('@shared/types').TeamState;
      retained_players: import('@shared/types').ExistingSquadPlayer[];
      purchased_players: import('@shared/types').PurchaseRecord[];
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
    }>(`/api/rooms/${roomId}/teams/${teamCode}/squad`, {
      headers: participantToken ? { 'x-participant-token': participantToken } : {},
    });
  },

  selectTeam(roomId: string, participantToken: string, teamCode: TeamCode | null) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/select-team`, {
      method: 'POST',
      headers: { 'x-participant-token': participantToken },
      body: JSON.stringify({ teamCode }),
    });
  },

  updateTeamInitials(
    roomId: string,
    hostToken: string,
    teamCode: TeamCode,
    payload: {
      remainingPurseLakhs: number;
      existingSquadCount: number;
      openSlots: number;
      overseasSlots: number;
    }
  ) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/teams/${teamCode}`, {
      method: 'PATCH',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify(payload),
    });
  },

  importExistingSquad(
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
  ) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/existing-squad/${teamCode}`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify({ entries, replaceTeamExisting }),
    });
  },

  deleteExistingSquadPlayer(roomId: string, hostToken: string, playerId: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/existing-squad/${playerId}`, {
      method: 'DELETE',
      headers: { 'x-host-token': hostToken },
    });
  },

  addPlayer(
    roomId: string,
    hostToken: string,
    player: {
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
  ) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/players`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify(player),
    });
  },

  bulkAddPlayers(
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
  ) {
    return request<{ added: number; snapshot: RoomSnapshot }>(`/api/rooms/${roomId}/players/bulk`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify({ players }),
    });
  },

  updatePlayer(
    roomId: string,
    hostToken: string,
    playerId: string,
    updates: Record<string, unknown>
  ) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/players/${playerId}`, {
      method: 'PATCH',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify(updates),
    });
  },

  deletePlayer(roomId: string, hostToken: string, playerId: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/players/${playerId}`, {
      method: 'DELETE',
      headers: { 'x-host-token': hostToken },
    });
  },

  approveAllPlayers(roomId: string, hostToken: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/players/approve-all`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
    });
  },

  setPoolLock(roomId: string, hostToken: string, locked: boolean) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/pool-lock`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify({ locked }),
    });
  },

  updateSettings(
    roomId: string,
    hostToken: string,
    updates: Partial<Omit<AuctionSettings, 'room_id'>> & { custom_participant_mode?: boolean }
  ) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/settings`, {
      method: 'PATCH',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify(updates),
    });
  },

  startAuction(roomId: string, hostToken: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/start`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
    });
  },

  pauseAuction(roomId: string, hostToken: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/pause`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
    });
  },

  resumeAuction(roomId: string, hostToken: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/resume`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
    });
  },

  nextPlayer(roomId: string, hostToken: string, playerId?: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/next-player`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify({ playerId }),
    });
  },

  placeBid(roomId: string, participantToken: string, amountLakhs?: number) {
    return request<{ snapshot: RoomSnapshot }>(`/api/rooms/${roomId}/bid`, {
      method: 'POST',
      headers: { 'x-participant-token': participantToken },
      body: JSON.stringify({ amountLakhs }),
    });
  },

  settlePlayer(roomId: string, hostToken: string, outcome?: 'SOLD' | 'UNSOLD' | 'SKIPPED') {
    return request<{ snapshot: RoomSnapshot }>(`/api/rooms/${roomId}/settle`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify({ outcome }),
    });
  },

  reAuctionPlayer(roomId: string, hostToken: string, playerId: string, presentNow = false) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/re-auction/${playerId}`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify({ presentNow }),
    });
  },

  reversePurchase(roomId: string, hostToken: string, purchaseId: string, reason: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/reverse-purchase/${purchaseId}`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
      body: JSON.stringify({ reason }),
    });
  },

  completeAuction(roomId: string, hostToken: string) {
    return request<RoomSnapshot>(`/api/rooms/${roomId}/complete`, {
      method: 'POST',
      headers: { 'x-host-token': hostToken },
    });
  },
};
