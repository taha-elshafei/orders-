/**
 * Refresh-token cookie transport (frontend prerequisite). The opaque refresh
 * token ALSO travels as an httpOnly cookie so a browser SPA never has to hold
 * it in JS-reachable storage (XSS-safe). The JSON body keeps working for
 * non-browser clients — both transports carry the same token value.
 *
 * Lives in `lib/http` (shared HTTP machinery) and knows nothing about modules.
 * Express provides `res.cookie`/`res.clearCookie` natively — no extra package.
 */
import type { Request, Response } from 'express';
import { config } from '../config/config.js';

/** Cookie name carrying the opaque refresh token (contract: auth-api.md). */
export const REFRESH_COOKIE = 'orders_rt';

/** Path scoping: only auth endpoints ever receive/send the cookie. */
export const REFRESH_COOKIE_PATH = '/api/auth';

/** Parses a `Cookie` header into a flat name→value map (best effort). */
export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name.length === 0) continue;
    cookies[name] = decodeURIComponent(value);
  }
  return cookies;
}

/** Reads the refresh token from the incoming cookie, if any. */
export function readRefreshCookie(req: Request): string | null {
  const value = parseCookies(req.headers.cookie)[REFRESH_COOKIE];
  return value === undefined || value.length === 0 ? null : value;
}

/**
 * Sets the refresh cookie: httpOnly, scoped to /api/auth, and matching the
 * refresh-token TTL so browser and DB expiry agree. Rotation re-sets it;
 * logout clears it.
 *
 * Site context decides the attributes: local dev runs the SPA and API on the
 * same site (localhost), so SameSite=Strict is both safe and strongest. The
 * deployed stack is cross-site by design (web on Vercel, API on Railway) and
 * cross-site cookies REQUIRE SameSite=None + Secure — the browser drops
 * anything else, and sessions would die on every reload.
 */
export function setRefreshCookie(res: Response, token: string, maxAgeMs: number): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: config.env === 'production' ? 'none' : 'strict',
    secure: config.env === 'production',
    path: REFRESH_COOKIE_PATH,
    maxAge: maxAgeMs,
  });
}

/** Clears the refresh cookie (logout) — must mirror the set attributes. */
export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    sameSite: config.env === 'production' ? 'none' : 'strict',
    secure: config.env === 'production',
    path: REFRESH_COOKIE_PATH,
  });
}
