import type { Request, Response } from 'express';
import type { IAuctionService } from '../services/auctionServiceTypes';
import { getHostToken } from '../middleware/authMiddleware';

export function createPlayerController(service: IAuctionService, broadcastRoom: (roomId: string) => void | Promise<void>) {
  return {
    updateTeamInitials: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const snapshot = await service.updateTeamInitials(roomId, hostToken, String(req.params.teamCode) as never, {
        remainingPurseLakhs: Number(req.body?.remainingPurseLakhs),
        existingSquadCount: Number(req.body?.existingSquadCount),
        openSlots: Number(req.body?.openSlots),
        overseasSlots: Number(req.body?.overseasSlots),
      });
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    importExistingSquad: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
      const replaceTeamExisting = Boolean(req.body?.replaceTeamExisting);
      const snapshot = await service.importExistingSquadPlayers(
        roomId,
        hostToken,
        String(req.params.teamCode) as never,
        entries,
        replaceTeamExisting
      );
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    deleteExistingSquadPlayer: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const snapshot = await service.deleteExistingSquadPlayer(roomId, hostToken, String(req.params.playerId));
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    addPlayer: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const snapshot = await service.addAuctionPlayer(roomId, hostToken, req.body);
      await broadcastRoom(roomId);
      res.status(201).json(snapshot);
    },

    bulkAddPlayers: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const result = await service.bulkAddAuctionPlayers(roomId, hostToken, req.body?.players ?? []);
      await broadcastRoom(roomId);
      res.status(201).json(result);
    },

    updatePlayer: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const snapshot = await service.updateAuctionPlayer(roomId, hostToken, String(req.params.playerId), req.body);
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    deletePlayer: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const snapshot = await service.deleteAuctionPlayer(roomId, hostToken, String(req.params.playerId));
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    approveAllPlayers: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const snapshot = await service.approveAllPendingPlayers(roomId, hostToken);
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    setPoolLock: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const hostToken = getHostToken(req);
      const snapshot = await service.setPoolLock(roomId, hostToken, Boolean(req.body?.locked));
      await broadcastRoom(roomId);
      res.json(snapshot);
    },
  };
}
