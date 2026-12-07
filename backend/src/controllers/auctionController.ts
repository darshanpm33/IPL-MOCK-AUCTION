import type { Request, Response } from 'express';
import type { IAuctionService } from '../services/auctionServiceTypes';
import { getHostToken, getParticipantToken } from '../middleware/authMiddleware';

export function createAuctionController(service: IAuctionService, broadcastRoom: (roomId: string) => void | Promise<void>) {
  return {
    startAuction: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const snapshot = await service.startAuction(roomId, getHostToken(req));
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    pauseAuction: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const snapshot = await service.pauseAuction(roomId, getHostToken(req));
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    resumeAuction: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const snapshot = await service.resumeAuction(roomId, getHostToken(req));
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    nextPlayer: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const snapshot = await service.presentNextPlayer(roomId, getHostToken(req), req.body?.playerId);
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    placeBid: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const amount = req.body?.amountLakhs !== undefined ? Number(req.body.amountLakhs) : undefined;
      const result = await service.placeBid(roomId, getParticipantToken(req), amount);
      await broadcastRoom(roomId);
      res.json(result);
    },

    settlePlayer: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const forceOutcome = req.body?.outcome as 'SOLD' | 'UNSOLD' | 'SKIPPED' | undefined;
      const result = await service.settleCurrentPlayer(roomId, { hostToken: getHostToken(req), forceOutcome });
      await broadcastRoom(roomId);
      res.json(result);
    },

    reAuctionPlayer: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const presentNow = Boolean(req.body?.presentNow);
      const snapshot = await service.reAuctionPlayer(roomId, getHostToken(req), String(req.params.playerId), presentNow);
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    reversePurchase: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const reason = String(req.body?.reason ?? '');
      const snapshot = await service.reversePurchase(roomId, getHostToken(req), String(req.params.purchaseId), reason);
      await broadcastRoom(roomId);
      res.json(snapshot);
    },

    completeAuction: async (req: Request, res: Response) => {
      const roomId = String(req.params.roomId);
      const snapshot = await service.completeAuction(roomId, getHostToken(req));
      await broadcastRoom(roomId);
      res.json(snapshot);
    },
  };
}
