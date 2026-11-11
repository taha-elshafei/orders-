/**
 * In-memory sliding-window rate limiter (T026, research R7). Single-node
 * monolith: per-key counters with a sliding time window, thresholds/windows
 * from config. Exceeding the limit throws 429 AUTH_RATE_LIMITED (FR-014).
 * A pure `check()` API plus injectable clock keeps it unit-testable.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { rateLimited } from '../error/app-error.js';

export type RateLimitRule = {
  max: number;
  windowMs: number;
  now?: () => number;
};

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly rule: RateLimitRule) {}

  /** Timestamps for the key inside the current window (prunes expired ones). */
  private windowHits(key: string): number[] {
    const now = (this.rule.now ?? Date.now)();
    const windowStart = now - this.rule.windowMs;
    return (this.hits.get(key) ?? []).filter((t) => t > windowStart);
  }

  /** Reports whether the key may proceed WITHOUT recording a hit. */
  isAllowed(key: string): boolean {
    return this.windowHits(key).length < this.rule.max;
  }

  /** Records a hit for the key (call after failed attempts). */
  record(key: string): void {
    const timestamps = this.windowHits(key);
    timestamps.push((this.rule.now ?? Date.now)());
    this.hits.set(key, timestamps);
  }

  /** Convenience: records a hit and reports whether the key may proceed. */
  check(key: string): boolean {
    const timestamps = this.windowHits(key);
    if (timestamps.length >= this.rule.max) {
      this.hits.set(key, timestamps);
      return false;
    }
    timestamps.push((this.rule.now ?? Date.now)());
    this.hits.set(key, timestamps);
    return true;
  }
}

export type RateLimitOptions = RateLimitRule & {
  /** Builds the bucket key (default: client IP). */
  keyGenerator?: (req: Request) => string;
};

export function rateLimit(options: RateLimitOptions): RequestHandler {
  const limiter = new SlidingWindowRateLimiter(options);
  const keyOf = options.keyGenerator ?? ((req: Request) => req.ip ?? 'unknown');
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!limiter.check(keyOf(req))) {
      throw rateLimited();
    }
    next();
  };
}
