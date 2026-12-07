import net from 'node:net';
import { validateEnv } from './config/env';
import { createAuctionServer } from './app';

function checkPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const tester = net
      .createServer()
      .once('error', () => resolve(false))
      .once('listening', () => {
        tester.close(() => resolve(true));
      })
      .listen(port, '0.0.0.0');
  });
}

async function main(): Promise<void> {
  const config = validateEnv();

  const available = await checkPortAvailable(config.port);
  if (!available) {
    console.error(`\n[ERROR] Backend port ${config.port} is already in use (EADDRINUSE).`);
    console.error(`Another backend instance or service is already listening on port ${config.port}.`);
    console.error(`\nTo identify and stop the existing process safely on Windows PowerShell:`);
    console.error(`  1. Find PID:  netstat -ano | findstr :${config.port}`);
    console.error(`  2. Inspect:   Get-Process -Id <PID>`);
    console.error(`  3. Stop:      Stop-Process -Id <PID>\n`);
    process.exit(1);
  }

  const server = createAuctionServer({
    dbPath: config.databasePath,
    serveStatic: config.nodeEnv === 'production',
  });

  server.httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[ERROR] Port ${config.port} became occupied while starting the backend.`);
      process.exit(1);
    }
    console.error('[ERROR] Backend server error:', err);
    process.exit(1);
  });

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.httpServer.listen(config.port, '0.0.0.0', () => {
    console.log(`[Backend] IPL Mock Auction API & Socket.IO listening on http://localhost:${config.port}`);
    console.log(`[Backend] Active storage backend: ${server.service.backendName} (${config.nodeEnv})`);
    if (server.service.backendName === 'sqlite') {
      console.log(`[Backend] SQLite path: ${config.databasePath}`);
    }
  });
}

main().catch((err) => {
  console.error('[FATAL] Failed to start backend:', err);
  process.exit(1);
});
