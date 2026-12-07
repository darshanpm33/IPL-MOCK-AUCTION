import { Router } from 'express';
import type { IAuctionService } from '../services/auctionServiceTypes';
import { routeHandler } from '../middleware/errorHandler';
import { createRoomController } from '../controllers/roomController';
import { createPlayerController } from '../controllers/playerController';
import { createAuctionController } from '../controllers/auctionController';

export function createApiRouter(service: IAuctionService, broadcastRoom: (roomId: string) => void | Promise<void>): Router {
  const router = Router();
  const roomCtrl = createRoomController(service, broadcastRoom);
  const playerCtrl = createPlayerController(service, broadcastRoom);
  const auctionCtrl = createAuctionController(service, broadcastRoom);

  router.get('/health', routeHandler(roomCtrl.health));
  router.post('/rooms', routeHandler(roomCtrl.createRoom));
  router.post('/rooms/join', routeHandler(roomCtrl.joinRoom));
  router.post('/rooms/reconnect', routeHandler(roomCtrl.reconnect));
  router.get('/rooms/:roomId/snapshot', routeHandler(roomCtrl.getSnapshot));
  router.get('/rooms/:roomId/teams/:teamCode/squad', routeHandler(roomCtrl.getTeamSquad));
  router.post('/rooms/:roomId/select-team', routeHandler(roomCtrl.selectTeam));
  router.patch('/rooms/:roomId/settings', routeHandler(roomCtrl.updateSettings));

  router.patch('/rooms/:roomId/teams/:teamCode', routeHandler(playerCtrl.updateTeamInitials));
  router.post('/rooms/:roomId/existing-squad/:teamCode', routeHandler(playerCtrl.importExistingSquad));
  router.delete('/rooms/:roomId/existing-squad/:playerId', routeHandler(playerCtrl.deleteExistingSquadPlayer));
  router.post('/rooms/:roomId/players', routeHandler(playerCtrl.addPlayer));
  router.post('/rooms/:roomId/players/bulk', routeHandler(playerCtrl.bulkAddPlayers));
  router.patch('/rooms/:roomId/players/:playerId', routeHandler(playerCtrl.updatePlayer));
  router.delete('/rooms/:roomId/players/:playerId', routeHandler(playerCtrl.deletePlayer));
  router.post('/rooms/:roomId/players/approve-all', routeHandler(playerCtrl.approveAllPlayers));
  router.post('/rooms/:roomId/pool-lock', routeHandler(playerCtrl.setPoolLock));

  router.post('/rooms/:roomId/start', routeHandler(auctionCtrl.startAuction));
  router.post('/rooms/:roomId/pause', routeHandler(auctionCtrl.pauseAuction));
  router.post('/rooms/:roomId/resume', routeHandler(auctionCtrl.resumeAuction));
  router.post('/rooms/:roomId/next-player', routeHandler(auctionCtrl.nextPlayer));
  router.post('/rooms/:roomId/bid', routeHandler(auctionCtrl.placeBid));
  router.post('/rooms/:roomId/settle', routeHandler(auctionCtrl.settlePlayer));
  router.post('/rooms/:roomId/re-auction/:playerId', routeHandler(auctionCtrl.reAuctionPlayer));
  router.post('/rooms/:roomId/reverse-purchase/:purchaseId', routeHandler(auctionCtrl.reversePurchase));
  router.post('/rooms/:roomId/complete', routeHandler(auctionCtrl.completeAuction));

  return router;
}
