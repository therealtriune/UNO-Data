import type { NextFunction, Request, Response } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  keyPrefix: string;
  keyGenerator?: (req: Request) => string;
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

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    prune(now);

    const rawKey = options.keyGenerator ? options.keyGenerator(req) : getClientIp(req);
    const key = `${options.keyPrefix}:${rawKey}`;
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, entry);
    }

    entry.count += 1;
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
}
