/**
 * Access-control guard (T041). Lives in `lib/` and knows NOTHING about the
 * users module (dependency direction: modules → lib): the composition root
 * injects session/user validators. Flow per contract — extract Bearer token
 * (missing → AUTH_TOKEN_REQUIRED) → verify the JWT (expired/invalid → typed
 * 401s from lib/auth/jwt) → RE-CHECK session and user state in the database
 * (revoked/disabled → SESSION_EXPIRED — a live JWT is not enough) → attach
 * the verified identity to the request.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { verifyAccessToken } from './jwt.js';
import { AppError } from '../error/app-error.js';

/** Roles carried in access-token claims (mirrors the DB user_role enum). */
export type AuthenticatedRole = 'customer' | 'admin';

export type AuthenticatedUser = {
  userId: string;
  role: AuthenticatedRole;
  sessionId: string;
};

export type AuthGuardDeps = {
  jwtSecret: string;
  /** True when the session is still active (not revoked, not expired). */
  isSessionValid: (sessionId: string) => Promise<boolean>;
  /** True when the user still exists and is active. */
  isUserActive: (userId: string) => Promise<boolean>;
};

export function tokenRequired(): AppError {
  return new AppError('AUTH_TOKEN_REQUIRED', 401, 'Authentication required.');
}

export function permissionDenied(): AppError {
  return new AppError('AUTH_PERMISSION_DENIED', 403, 'You do not have permission to do this.');
}

export function sessionExpired(): AppError {
  return new AppError('SESSION_EXPIRED', 401, 'Session expired. Please log in again.');
}

export function requireAuth(deps: AuthGuardDeps): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw tokenRequired();
    const token = header.slice('Bearer '.length).trim();
    if (token.length === 0) throw tokenRequired();

    const claims = await verifyAccessToken(token, deps.jwtSecret);

    // Database re-checks: the JWT only proves a past authentication.
    const sessionOk = await deps.isSessionValid(claims.sid);
    if (!sessionOk) throw sessionExpired();
    const userOk = await deps.isUserActive(claims.sub);
    if (!userOk) throw sessionExpired();

    req.auth = { userId: claims.sub, role: claims.role, sessionId: claims.sid };
    next();
  };
}

/**
 * Role check (T045). Composes with requireAuth — stack them on the route:
 * `router.get('/x', requireAuth(deps), requireRole('admin'), handler)`.
 * The role comes from the SERVER-verified token claims (never client input).
 * Defensive: without a preceding requireAuth it answers 401, not 403.
 */
export function requireRole(role: AuthenticatedRole): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) throw tokenRequired();
    if (req.auth.role !== role) throw permissionDenied();
    next();
  };
}
