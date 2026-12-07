import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { RoomSnapshot } from '@shared/types';
import { supabase } from '@/lib/supabaseClient';
import {
  API_BASE_URL,
  api,
  clearSession,
  loadSession,
  saveSession,
  type SessionAuth,
} from '@/services/api';

export function useAuctionRoom() {
  const [savedSession, setSavedSession] = useState<SessionAuth | null>(() => loadSession());
  const [session, setSession] = useState<SessionAuth | null>(null);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [landingError, setLandingError] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);

  const applySnapshot = useCallback((snap: RoomSnapshot) => {
    setServerOffsetMs(snap.server_time_ms - Date.now());
    setSnapshot(snap);
  }, []);

  useEffect(() => {
    if (!session) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setIsConnected(false);
      return;
    }

    const socket = API_BASE_URL
      ? io(API_BASE_URL, { transports: ['websocket', 'polling'] })
      : io({ transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    const subscribe = () => {
      socket.emit('room:subscribe', {
        roomId: session.roomId,
        participantToken: session.participantToken,
      });
    };

    socket.on('connect', () => {
      setIsConnected(true);
      subscribe();
    });

    socket.on('disconnect', () => {
      setIsConnected(false);
    });

    socket.on('room:snapshot', (snap: RoomSnapshot) => {
      applySnapshot(snap);
    });

    // Optional Supabase Realtime subscription when VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are configured
    const supaChannel = supabase
      ? supabase
          .channel(`room:${session.roomId}`)
          .on('broadcast', { event: 'room:snapshot' }, ({ payload }) => {
            if (payload) applySnapshot(payload as RoomSnapshot);
          })
          .subscribe()
      : null;

    return () => {
      socket.disconnect();
      socketRef.current = null;
      if (supaChannel && supabase) {
        void supabase.removeChannel(supaChannel);
      }
    };
  }, [session, applySnapshot]);

  const createAuction = async (hostName: string, roomName: string) => {
    setLandingError(null);
    try {
      const res = await api.createRoom(hostName, roomName);
      const nextSession: SessionAuth = {
        roomId: res.roomId,
        roomCode: res.roomCode,
        participantId: res.participantId,
        participantToken: res.participantToken,
        role: 'HOST',
        hostToken: res.hostToken,
        displayName: hostName.trim(),
      };
      saveSession(nextSession);
      setSavedSession(nextSession);
      setSession(nextSession);
      applySnapshot(res.snapshot);
    } catch (err) {
      setLandingError(err instanceof Error ? err.message : 'Failed to create room.');
      throw err;
    }
  };

  const joinAuction = async (roomCode: string, displayName: string) => {
    setLandingError(null);
    try {
      const res = await api.joinRoom(roomCode, displayName);
      const nextSession: SessionAuth = {
        roomId: res.roomId,
        roomCode: res.roomCode,
        participantId: res.participantId,
        participantToken: res.participantToken,
        role: res.role,
        hostToken: res.hostToken,
        displayName: displayName.trim(),
      };
      saveSession(nextSession);
      setSavedSession(nextSession);
      setSession(nextSession);
      applySnapshot(res.snapshot);
    } catch (err) {
      setLandingError(err instanceof Error ? err.message : 'Failed to join room.');
      throw err;
    }
  };

  const resumeSession = async () => {
    if (!savedSession) return;
    setLandingError(null);
    try {
      const res = await api.reconnect(savedSession.roomCode, savedSession.participantToken);
      const refreshed: SessionAuth = {
        ...savedSession,
        hostToken: res.hostToken || savedSession.hostToken,
      };
      saveSession(refreshed);
      setSession(refreshed);
      applySnapshot(res.snapshot);
    } catch (err) {
      clearSession();
      setSavedSession(null);
      setLandingError(err instanceof Error ? err.message : 'Previous session expired.');
    }
  };

  const leaveRoom = () => {
    setSession(null);
    setSnapshot(null);
  };

  const clearSavedSession = () => {
    clearSession();
    setSavedSession(null);
  };

  const placeBidSocket = async (amountLakhs?: number): Promise<void> => {
    if (!session) throw new Error('Not in an active session.');
    const socket = socketRef.current;
    if (socket && socket.connected) {
      await new Promise<void>((resolve, reject) => {
        socket.emit(
          'auction:bid',
          {
            roomId: session.roomId,
            participantToken: session.participantToken,
            amountLakhs,
          },
          (ack: { ok: boolean; error?: string }) => {
            if (ack?.ok) resolve();
            else reject(new Error(ack?.error || 'Bid rejected.'));
          }
        );
      });
    } else {
      const res = await api.placeBid(session.roomId, session.participantToken, amountLakhs);
      applySnapshot(res.snapshot);
    }
  };

  return {
    savedSession,
    session,
    snapshot,
    isConnected,
    serverOffsetMs,
    landingError,
    applySnapshot,
    createAuction,
    joinAuction,
    resumeSession,
    leaveRoom,
    clearSavedSession,
    placeBidSocket,
  };
}
