import type { Request, Response } from 'express';
import type { IAuctionService } from '../services/auctionServiceTypes';
import { getHostToken, getParticipantToken } from '../middleware/authMiddleware';

export function createRoomController(service: IAuctionService, broadcastRoom: (roomId: string) => void | Promise<void>) {
  return {
    health: (_req: Request, res: Response) => {
      res.json({ ok: true, backend: service.backendName, serverTimeMs: Date.now() });
    },

    createRoom: async (req: Request, res: Response) => {
      const { hostName, roomName } = req.body ?? {};
      const result = await service.createRoom({
        hostName: String(hostName ?? ''),
        roomName: String(roomName ?? ''),
      });
      res.status(201).json(result);
    },

    joinRoom: async (req: Request, res: Response) => {
      const { roomCode, displayName, existingParticipantToken } = req.body ?? {};
      const result = await service.joinRoom({
        roomCode: String(roomCode ?? ''),
        displayName: String(displayName ?? ''),
        existingParticipantToken: existingParticipantToken ? String(existingParticipantToken) : undefined,
      });
      await broadcastRoom(result.roomId);
      res.json(result);
    },

    reconnect: async (req: Request, res: Response) => {
      const { roomCode, participantToken } = req.body ?? {};
      const result = await service.reconnectSession(String(roomCode ?? ''), String(participantToken ?? ''));
      await broadcastRoom(result.roomId);
      res.json(result);
    },

    getSnapshot: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      await service.requireParticipantAccess(roomId, getParticipantToken(req));
      const snapshot = await service.getSnapshotById(roomId);
      res.json(snapshot);
    },

    getTeamSquad: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      await service.requireParticipantAccess(roomId, getParticipantToken(req));
      const squad = await service.getTeamSquad(
        roomId,
        String(req.params.teamCode).toUpperCase() as never
      );
      res.json(squad);
    },

    selectTeam: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const token = getParticipantToken(req);
      const teamCode = req.body?.teamCode ?? null;
      const snapshot = await service.selectTeam(roomId, token, teamCode);
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    updateSettings: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const snapshot = await service.updateSettings(roomId, hostToken, req.body ?? {});
      await broadcastRoom(roomId);
      res.json(snapshot);
    },
  };
}
