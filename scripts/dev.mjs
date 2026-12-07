import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const SESSION_FILE = path.resolve(import.meta.dirname, '..', '.dev-session.json');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function runPortCheck(port, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, 'check-port.mjs'), String(port), label], {
      stdio: 'inherit',
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label} port ${port} is occupied.`));
    });
  });
}

async function main() {
  const backendPort = Number(process.env.PORT || 3001);
  await runPortCheck(backendPort, 'backend');
  await runPortCheck(5173, 'frontend');

  const backend = spawn(npmCmd, ['run', 'dev:backend'], { stdio: 'inherit', shell: isWin });
  const frontend = spawn(npmCmd, ['run', 'dev:frontend'], { stdio: 'inherit', shell: isWin });

  const session = {
    startedAt: new Date().toISOString(),
    pids: [backend.pid, frontend.pid].filter(Boolean),
  };
  fs.writeFileSync(SESSION_FILE, JSON.stringify(session, null, 2));

  const cleanup = () => {
    if (fs.existsSync(SESSION_FILE)) {
      try {
        fs.unlinkSync(SESSION_FILE);
      } catch {
        // ignore
      }
    }
  };

  const shutdown = () => {
    for (const child of [backend, frontend]) {
      if (!child.killed && child.pid) {
        try {
          if (isWin) {
            spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
          } else {
            child.kill('SIGTERM');
          }
        } catch {
          // ignore
        }
      }
    }
    cleanup();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  backend.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[dev] Backend exited with code ${code}. Stopping session.`);
      shutdown();
    }
  });
  frontend.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[dev] Frontend exited with code ${code}. Stopping session.`);
      shutdown();
    }
  });
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
