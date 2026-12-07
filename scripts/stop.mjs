import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const SESSION_FILE = path.resolve(import.meta.dirname, '..', '.dev-session.json');

if (!fs.existsSync(SESSION_FILE)) {
  console.log('[stop] No active development session file (.dev-session.json) found.');
  process.exit(0);
}

const session = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
const pids = Array.isArray(session.pids) ? session.pids : [];

for (const pid of pids) {
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGTERM');
    }
    console.log(`[stop] Stopped development process tree (PID ${pid}).`);
  } catch {
    // Process may already have exited
  }
}

fs.unlinkSync(SESSION_FILE);
console.log('[stop] Development session stopped cleanly.');
