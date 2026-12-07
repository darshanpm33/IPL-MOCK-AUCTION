import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { RoomSnapshot } from '../../../frontend/src/shared/types';

let cachedAdminClient: SupabaseClient | null = null;

export function getSupabaseAdminClient(): SupabaseClient | null {
  const url = (process.env.SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;

  if (!cachedAdminClient) {
    cachedAdminClient = createClient(url, serviceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return cachedAdminClient;
}

export async function broadcastSupabaseRoomSnapshot(roomId: string, snapshot: RoomSnapshot): Promise<void> {
  const client = getSupabaseAdminClient();
  if (!client) return;
  try {
    const channel = client.channel(`room:${roomId}`);
    await channel.send({
      type: 'broadcast',
      event: 'room:snapshot',
      payload: snapshot,
    });
  } catch {
    // Non-fatal: Socket.IO remains active as primary/parallel broadcast
  }
}
