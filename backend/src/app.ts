import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import type { DatabaseSync } from 'node:sqlite';
import { createDatabase } from './config/db';
import { broadcastSupabaseRoomSnapshot, getSupabaseAdminClient } from './config/supabase';
import { AuctionService } from './services/auctionService';
import { SupabaseAuctionService } from './services/supabaseAuctionService';
import type { IAuctionService } from './services/auctionServiceTypes';
import { startAuctionTimerLoop } from './services/timerService';
import { createApiRouter } from './routes/apiRoutes';
import { registerSocketHandlers } from './socket/socketHandler';
import { errorHandler } from './middleware/errorHandler';

export interface AuctionServerHandle {
  app: express.Express;
  httpServer: http.Server;
  io: SocketIOServer;
  service: IAuctionService;
  close: () => Promise<void>;
}

export function createAuctionServer(options?: {
  dbPath?: string;
  serveStatic?: boolean;
  forceSqlite?: boolean;
  supabaseClient?: ReturnType<typeof getSupabaseAdminClient>;
}): AuctionServerHandle {
  const injectedSupabase = options?.supabaseClient ?? (options?.forceSqlite ? null : getSupabaseAdminClient());

  let db: DatabaseSync | null = null;
  let service: IAuctionService;

  if (injectedSupabase) {
    service = new SupabaseAuctionService(injectedSupabase);
  } else {
    db = createDatabase(options?.dbPath);
    service = new AuctionService(db);
  }

  const app = express();
  const corsOrigin = (process.env.CORS_ORIGIN || '*').trim();
  const isProd = process.env.NODE_ENV === 'production';
  const allowedOrigins =
    corsOrigin === '*' ? [] : corsOrigin.split(',').map((o) => o.trim()).filter(Boolean);

  if (isProd && (corsOrigin === '*' || allowedOrigins.length === 0)) {
    throw new Error('CORS_ORIGIN must be explicitly configured (non-wildcard) in production.');
  }

  const corsOptions: cors.CorsOptions =
    corsOrigin === '*'
      ? { origin: true, credentials: false }
      : { origin: allowedOrigins, credentials: true };

  app.use(cors(corsOptions));
  app.use(express.json({ limit: '5mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: corsOptions,
  });

  const broadcastRoom = async (roomId: string) => {
    try {
      const snapshot = await service.getSnapshotById(roomId);
      io.to(`room:${roomId}`).emit('room:snapshot', snapshot);
      await broadcastSupabaseRoomSnapshot(roomId, snapshot);
    } catch {
      // ignore if room no longer exists
    }
  };

  app.use('/api', createApiRouter(service, broadcastRoom));
  registerSocketHandlers(io, service, broadcastRoom);

  const timerInterval = startAuctionTimerLoop(service, broadcastRoom);

  // Serve built frontend in production if present
  if (options?.serveStatic !== false) {
    const distDir = path.resolve(import.meta.dirname, '..', '..', 'frontend', 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get(/^(?!\/api|\/socket\.io).*/, (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.use(errorHandler);

  return {
    app,
    httpServer,
    io,
    service,
    close: async () => {
      clearInterval(timerInterval);
      await new Promise<void>((resolve) => io.close(() => resolve()));
      if (httpServer.listening) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
      db?.close();
    },
  };
}
