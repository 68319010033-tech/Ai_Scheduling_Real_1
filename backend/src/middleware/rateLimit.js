import { AppError } from '../lib/errors.js';

/**
 * Lightweight in-memory sliding-window rate limiter per IP + route bucket.
 * Protects auth endpoints and Brevo email quota with zero external dependencies.
 */
export function createRateLimiter({ windowMs = 60_000, max = 20, enabled = true, bucket = 'default' } = {}) {
  const hits = new Map(); // key -> number[] timestamps

  return (req, res, next) => {
    if (!enabled) return next();

    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const cutoff = now - windowMs;

    const prev = hits.get(key) || [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= max) {
      const oldestInWindow = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return next(
        new AppError(429, 'RATE_LIMITED', `Too many requests; retry after ${retryAfterSec}s`, {
          retryAfterSec,
          limit: max,
          windowMs,
        }),
      );
    }

    recent.push(now);
    hits.set(key, recent);

    // Occasional pruning to keep memory bounded
    if (hits.size > 2000) {
      for (const [k, list] of hits.entries()) {
        const filtered = list.filter((ts) => ts > cutoff);
        if (filtered.length === 0) hits.delete(k);
        else hits.set(k, filtered);
      }
    }

    return next();
  };
}
