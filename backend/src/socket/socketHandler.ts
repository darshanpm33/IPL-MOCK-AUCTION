import type { Server as SocketIOServer } from 'socket.io';
import { AuctionError } from '../services/auctionService';
import type { IAuctionService } from '../services/auctionServiceTypes';

export function registerSocketHandlers(
  io: SocketIOServer,
  service: IAuctionService,
  broadcastRoom: (roomId: string) => void | Promise<void>
): void {
  io.on('connection', (socket) => {
    socket.on('room:subscribe', async (payload: { roomId?: string; participantToken?: string }) => {
      const roomId = String(payload?.roomId ?? '');
      const participantToken = String(payload?.participantToken ?? '');
      if (!roomId || !participantToken) {
        socket.emit('room:error', {
          code: 'UNAUTHORIZED',
          error: 'Room ID and participant token are required to subscribe.',
        });
        return;
      }
      try {
        await service.requireParticipantAccess(roomId, participantToken);
        socket.data.roomId = roomId;
        socket.data.participantToken = participantToken;
        await service.setParticipantConnection(participantToken, true);
        socket.join(`room:${roomId}`);
        await broadcastRoom(roomId);
      } catch (err) {
        const message = err instanceof AuctionError ? err.message : 'Unauthorized room subscription.';
        const code = err instanceof AuctionError ? err.code : 'FORBIDDEN';
        socket.emit('room:error', { code, error: message });
      }
    });

    socket.on(
      'auction:bid',
      async (
        payload: { roomId?: string; participantToken?: string; amountLakhs?: number },
        ack?: (resp: { ok: boolean; error?: string; code?: string }) => void
      ) => {
        try {
          const roomId = String(payload?.roomId ?? socket.data.roomId ?? '');
          const token = String(payload?.participantToken ?? socket.data.participantToken ?? '');
          await service.placeBid(roomId, token, payload?.amountLakhs);
          await broadcastRoom(roomId);
          ack?.({ ok: true });
        } catch (err) {
          if (err instanceof AuctionError) {
            ack?.({ ok: false, error: err.message, code: err.code });
          } else {
            ack?.({ ok: false, error: 'Failed to place bid.' });
          }
        }
      }
    );

    socket.on('disconnect', async () => {
      const token = socket.data.participantToken as string | undefined;
      if (token) {
        const roomId = await service.setParticipantConnection(token, false);
        if (roomId) await broadcastRoom(roomId);
      }
    });
  });
}
