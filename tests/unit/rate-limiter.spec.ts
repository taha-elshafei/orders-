/**
 * Unit tests: in-memory sliding-window rate limiter (injectable clock).
 */
import { describe, expect, it } from 'vitest';
import { SlidingWindowRateLimiter } from '../../src/lib/http/rate-limiter.js';

describe('SlidingWindowRateLimiter', () => {
  it('allows up to max requests within the window', () => {
    const now = 0;
    const limiter = new SlidingWindowRateLimiter({ max: 3, windowMs: 1000, now: () => now });
    expect(limiter.check('k')).toBe(true);
    expect(limiter.check('k')).toBe(true);
    expect(limiter.check('k')).toBe(true);
    expect(limiter.check('k')).toBe(false);
  });

  it('frees the window as old timestamps slide out', () => {
    let now = 0;
    const limiter = new SlidingWindowRateLimiter({ max: 2, windowMs: 1000, now: () => now });
    limiter.check('k');
    limiter.check('k');
    expect(limiter.check('k')).toBe(false);
    now = 1500; // both old hits are now outside the 1000ms window
    expect(limiter.check('k')).toBe(true);
  });

  it('tracks keys independently', () => {
    const now = 0;
    const limiter = new SlidingWindowRateLimiter({ max: 1, windowMs: 1000, now: () => now });
    expect(limiter.check('a')).toBe(true);
    expect(limiter.check('a')).toBe(false);
    expect(limiter.check('b')).toBe(true);
  });
});
