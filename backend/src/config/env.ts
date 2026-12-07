import fs from 'node:fs';
import path from 'node:path';

function loadEnvFileIfPresent(): void {
  const envPath = path.resolve(import.meta.dirname, '..', '..', '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvFileIfPresent();

export interface BackendConfig {
  port: number;
  databasePath: string;
  nodeEnv: 'development' | 'production' | 'test';
  corsOrigin: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  isSupabaseConfigured: boolean;
}

export function validateEnv(): BackendConfig {
  const rawPort = process.env.PORT ?? '3001';
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT environment variable "${rawPort}". Must be an integer between 1 and 65535.`);
  }

  const rawDb =
    process.env.DATABASE_PATH ||
    process.env.DB_PATH ||
    path.resolve(import.meta.dirname, '..', '..', '..', 'database', 'data', 'auction.db');
  const databasePath = rawDb === ':memory:' ? ':memory:' : path.resolve(import.meta.dirname, '..', '..', rawDb);

  const rawEnv = process.env.NODE_ENV || 'development';
  if (!['development', 'production', 'test'].includes(rawEnv)) {
    throw new Error(`Invalid NODE_ENV "${rawEnv}". Expected development, production, or test.`);
  }

  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  const supabaseServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const corsOrigin = (process.env.CORS_ORIGIN || '*').trim();

  if ((supabaseUrl && !supabaseServiceRoleKey) || (!supabaseUrl && supabaseServiceRoleKey)) {
    throw new Error('Both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be provided together.');
  }

  return {
    port,
    databasePath,
    nodeEnv: rawEnv as BackendConfig['nodeEnv'],
    corsOrigin,
    supabaseUrl,
    supabaseServiceRoleKey,
    isSupabaseConfigured: Boolean(supabaseUrl && supabaseServiceRoleKey),
  };
}
