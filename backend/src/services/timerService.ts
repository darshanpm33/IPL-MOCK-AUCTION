import type { IAuctionService } from './auctionServiceTypes';

export function startAuctionTimerLoop(
  service: IAuctionService,
  broadcastRoom: (roomId: string) => void | Promise<void>
): NodeJS.Timeout {
  let ticking = false;
  return setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      const now = Date.now();
      const expiredRooms = await service.getExpiredLiveRoomIds(now);
      for (const roomId of expiredRooms) {
        try {
          await service.settleCurrentPlayer(roomId);
          await broadcastRoom(roomId);
        } catch {
          // already settled concurrently
        }
      }

      const readyAdvanceRooms = await service.getAutoAdvanceReadyRoomIds(now);
      for (const roomId of readyAdvanceRooms) {
        try {
          const res = await service.tryAutoAdvanceRoom(roomId);
          if (res.changed) {
            await broadcastRoom(roomId);
          }
        } catch {
          // ignore race
        }
      }
    } finally {
      ticking = false;
    }
  }, 250);
}
