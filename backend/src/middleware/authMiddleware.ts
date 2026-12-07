import type { Request } from 'express';

export function getHeaderToken(req: Request, headerName: string): string {
  const val = req.headers[headerName.toLowerCase()];
  return typeof val === 'string' ? val : '';
}

export function getHostToken(req: Request): string {
  return getHeaderToken(req, 'x-host-token') || String(req.body?.hostToken ?? '');
}

export function getParticipantToken(req: Request): string {
  return getHeaderToken(req, 'x-participant-token') || String(req.body?.participantToken ?? '');
}
