/**
 * Users module route wiring (T018) + endpoint composition. Controllers are
 * thin; this is the module's composition root: repositories → service →
 * controller → routes. Mounted at BOTH /api/auth and /api/users by src/app/app.ts.
 */
import { Router, type RequestHandler } from 'express';
import type { AppConfig } from '../../../lib/config/config.js';
import type { Db } from '../../../lib/db/db.js';
import { requireAuth, requireRole } from '../../../lib/auth/guard.js';
import { rateLimit, SlidingWindowRateLimiter } from '../../../lib/http/rate-limiter.js';
import { createMailer } from '../../../pkg/mailer/mailer.js';
import { AuthTokensRepository } from './auth-tokens.repository.js';
import { SessionsRepository } from './sessions.repository.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

export type UsersModuleDeps = {
  config: AppConfig;
  db: Db;
};

/**
 * Public auth surface for OTHER modules (constitution I): the only way
 * another module protects its routes with the session-backed JWT guard.
 * Lives here because the users module owns session/user validation — other
 * modules never touch users/sessions tables (003-cart-ordering, T014).
 */
export function createRequireAuthGuard(deps: UsersModuleDeps): RequestHandler {
  const usersRepository = new UsersRepository(deps.db);
  const sessionsRepository = new SessionsRepository(deps.db);
  return requireAuth({
    jwtSecret: deps.config.auth.jwtSecret,
    isSessionValid: async (sessionId) =>
      (await sessionsRepository.findValidById(sessionId)) !== null,
    isUserActive: async (userId) => {
      const user = await usersRepository.findById(userId);
      return user?.isActive === true;
    },
  });
}

export function createUsersRouter(deps: UsersModuleDeps): Router {
  const router = Router();

  // Module composition (single place — Principle I).
  const usersRepository = new UsersRepository(deps.db);
  const sessionsRepository = new SessionsRepository(deps.db);
  const authTokensRepository = new AuthTokensRepository(deps.db);
  const mailer = createMailer(deps.config);
  const usersService = new UsersService({
    config: deps.config,
    db: deps.db,
    usersRepository,
    sessionsRepository,
    authTokensRepository,
    mailer,
  });
  const usersController = new UsersController({
    config: deps.config,
    usersService,
    loginLimiter: new SlidingWindowRateLimiter(deps.config.rate.login),
  });

  // US1: POST /api/auth/register (rate-limited per IP — FR-014)
  router.post(
    '/register',
    rateLimit({ ...deps.config.rate.generic, keyGenerator: (req) => req.ip ?? 'unknown' }),
    usersController.register,
  );

  // US2: POST /api/auth/verify-email (public — consuming the emailed link)
  router.post('/verify-email', usersController.verifyEmail);

  // US2: POST /api/auth/resend-verification (rate-limited — FR-014)
  router.post(
    '/resend-verification',
    rateLimit({ ...deps.config.rate.generic, keyGenerator: (req) => req.ip ?? 'unknown' }),
    usersController.resendVerification,
  );

  // US3: POST /api/auth/login (failure-threshold rate limiting inside the
  // controller — only failed attempts count, keyed email+IP, FR-014)
  router.post('/login', usersController.login);

  // US4: POST /api/auth/refresh (rotation; no rate limit per contract —
  // replays are handled by family-wide revocation, not 429s)
  router.post('/refresh', usersController.refresh);

  // US5: POST /api/auth/forgot-password (rate-limited — FR-014)
  router.post(
    '/forgot-password',
    rateLimit({ ...deps.config.rate.generic, keyGenerator: (req) => req.ip ?? 'unknown' }),
    usersController.forgotPassword,
  );

  // US5: POST /api/auth/reset-password (rate-limited — FR-014)
  router.post(
    '/reset-password',
    rateLimit({ ...deps.config.rate.generic, keyGenerator: (req) => req.ip ?? 'unknown' }),
    usersController.resetPassword,
  );

  // US6: every protected route requires a live session behind a valid JWT.
  const requireAuthGuard = createRequireAuthGuard(deps);

  // US6: GET /api/users/me (router is mounted at /api/users too)
  router.get('/me', requireAuthGuard, usersController.me);

  // Logout: revokes the caller's CURRENT session (other devices stay signed
  // in) and clears the refresh cookie. Auth first — no session, no logout.
  router.post('/logout', requireAuthGuard, usersController.logout);

  // US7: GET /api/admin/ping — admin-only RBAC proof (mounted at /api/admin).
  // Auth first (401), THEN permission (403) — never the other way around.
  router.get('/ping', requireAuthGuard, requireRole('admin'), usersController.adminPing);

  // Later story endpoints land here (verify T030, login T033, refresh T036,
  // forgot/reset T039, /me T042, /admin/ping T045).

  return router;
}
