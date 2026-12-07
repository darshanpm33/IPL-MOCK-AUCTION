import type { Request, Response, NextFunction } from 'express';
import { AuctionError } from '../services/auctionService';

export function routeHandler(fn: (req: Request, res: Response) => void | Promise<void>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err) {
      next(err);
    }
  };
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AuctionError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  console.error('Unhandled API error:', err);
  res.status(500).json({ error: 'Internal server error occurred.', code: 'INTERNAL_ERROR' });
}
