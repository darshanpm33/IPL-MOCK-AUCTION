import net from 'node:net';

const port = Number(process.argv[2]);
const label = process.argv[3] || 'service';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`[check-port] Invalid port: ${process.argv[2]}`);
  process.exit(1);
}

function isPortListeningOnHost(host) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(400);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, host);
  });
}

async function main() {
  const [v4Busy, v6Busy] = await Promise.all([
    isPortListeningOnHost('127.0.0.1'),
    isPortListeningOnHost('::1'),
  ]);

  if (v4Busy || v6Busy) {
    console.error(`\n[ERROR] Cannot start ${label}: Port ${port} is already occupied.`);
    console.error(`Another ${label} or process is already listening on localhost:${port}.`);
    console.error(`\nTo identify and stop the existing process safely (Windows PowerShell):`);
    console.error(`  1. Find PID:  netstat -ano | findstr :${port}`);
    console.error(`  2. Inspect:   Get-Process -Id <PID>`);
    console.error(`  3. Stop:      Stop-Process -Id <PID>\n`);
    process.exit(1);
  }
}

main();
