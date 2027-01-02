import type { NextFunction, Request, Response } from 'express';
import type { Database } from '../db/index.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  keyPrefix: string;
  keyGenerator?: (req: Request) => string;
  db?: Database;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 50_000;

function getClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();
  let lastPruneAt = Date.now();

  const prune = (now: number) => {
    if (now - lastPruneAt < Math.min(options.windowMs, 60_000) && buckets.size < MAX_BUCKETS) {
      return;
    }
    lastPruneAt = now;
    for (const [k, v] of buckets) {
      if (v.resetAt <= now) {
        buckets.delete(k);
      }
    }
    while (buckets.size > MAX_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (!oldest) break;
      buckets.delete(oldest);
    }
  };

  const applyMemory = (key: string, now: number): { count: number; resetAt: number } => {
    prune(now);
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    return entry;
  };

  const respond = (
    res: Response,
    next: NextFunction,
    entry: { count: number; resetAt: number },
    now: number
  ) => {
    const remaining = Math.max(0, options.max - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(options.max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(retryAfterSec));

    if (entry.count > options.max) {
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: options.message || 'Too many requests. Please wait a moment and try again.',
      });
    }

    return next();
  };

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const rawKey = options.keyGenerator ? options.keyGenerator(req) : getClientIp(req);
    const key = `${options.keyPrefix}:${rawKey}`;

    if (!options.db) {
      return respond(res, next, applyMemory(key, now), now);
    }

    const db = options.db;
    const nextResetAt = new Date(now + options.windowMs).toISOString();

    if (now - lastPruneAt >= Math.max(options.windowMs, 60_000)) {
      lastPruneAt = now;
      void db.query('DELETE FROM rate_limit_buckets WHERE reset_at <= NOW()').catch(() => {});
    }

    void db
      .query<{ count: number; reset_at: Date | string }>(
        `INSERT INTO rate_limit_buckets (key, count, reset_at)
         VALUES ($1, 1, $2::timestamptz)
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN rate_limit_buckets.reset_at <= NOW() THEN 1 ELSE rate_limit_buckets.count + 1 END,
           reset_at = CASE WHEN rate_limit_buckets.reset_at <= NOW() THEN $2::timestamptz ELSE rate_limit_buckets.reset_at END
         RETURNING count, reset_at`,
        [key, nextResetAt]
      )
      .then((result) => {
        const row = result.rows[0];
        if (!row) {
          return respond(res, next, applyMemory(key, now), now);
        }
        const resetMs =
          row.reset_at instanceof Date ? row.reset_at.getTime() : new Date(String(row.reset_at)).getTime();
        return respond(res, next, { count: Number(row.count || 1), resetAt: resetMs || now + options.windowMs }, now);
      })
      .catch((err) => {
        console.warn('[rate-limit] DB error; falling back to in-memory bucket:', err instanceof Error ? err.message : String(err));
        return respond(res, next, applyMemory(key, now), now);
      });
  };
}
