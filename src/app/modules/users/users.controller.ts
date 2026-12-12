/**
 * Users module HTTP controllers (T025). Controllers are thin: parse/validate
 * the request at the boundary (Principle V), call the service, shape the
 * response exactly as contracts/auth-api.md dictates, and log security events
 * without secrets.
 */
import type { Request, Response } from 'express';
import type { AppConfig } from '../../../lib/config/config.js';
import { AppError, rateLimited } from '../../../lib/error/app-error.js';
import { ttlToMs } from '../../../lib/config/config.js';
import { tokenRequired } from '../../../lib/auth/guard.js';
import {
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
} from '../../../lib/http/cookies.js';
import type { SlidingWindowRateLimiter } from '../../../lib/http/rate-limiter.js';
import { parseBody } from '../../../lib/validation/validate.js';
import {
  forgotPasswordSchema,
  loginSchema,
  makeRegisterSchema,
  refreshSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './users.dto.js';
import type { UsersService } from './users.service.js';
import { sessionExpired } from './users.errors.js';

export type UsersControllerDeps = {
  config: AppConfig;
  usersService: UsersService;
  /** Counts FAILED login attempts per email+IP (threshold from config). */
  loginLimiter: SlidingWindowRateLimiter;
};

export class UsersController {
  constructor(private readonly deps: UsersControllerDeps) {}

  /** POST /api/auth/register → 201 { user } | 400 | 409 | 429 */
  register = async (req: Request, res: Response): Promise<void> => {
    const input = parseBody(makeRegisterSchema(this.deps.config), req.body);
    const user = await this.deps.usersService.register(input);
    req.log.info({ userId: user.id }, 'auth.register');
    res.status(201).json({ user });
  };

  /** POST /api/auth/verify-email → 200 { verified: true } | 400 (contract) */
  verifyEmail = async (req: Request, res: Response): Promise<void> => {
    const input = parseBody(verifyEmailSchema, req.body);
    await this.deps.usersService.verifyEmail(input.email, input.code);
    req.log.info({ code: 'email_verified' }, 'auth.verify_email');
    res.status(200).json({ verified: true });
  };

  /** POST /api/auth/resend-verification → always 202 { sent: true } (no leak) */
  resendVerification = async (req: Request, res: Response): Promise<void> => {
    const input = parseBody(resendVerificationSchema, req.body);
    await this.deps.usersService.resendVerification(input.email);
    req.log.info({ code: 'verification_resent' }, 'auth.resend_verification');
    res.status(202).json({ sent: true });
  };

  /**
   * POST /api/auth/login → 200 { user, accessToken, refreshToken } | 401 | 403 | 429.
   * Only FAILED attempts count toward the brute-force threshold (FR-014).
   */
  login = async (req: Request, res: Response): Promise<void> => {
    const input = parseBody(loginSchema, req.body);
    const key = `${req.ip ?? 'unknown'}|${input.email}`;
    if (!this.deps.loginLimiter.isAllowed(key)) throw rateLimited();
    try {
      const result = await this.deps.usersService.login(input);
      // Browser transport: the refresh token ALSO lands in an httpOnly cookie
      // (the JSON body keeps working for non-browser clients).
      setRefreshCookie(res, result.refreshToken, ttlToMs(this.deps.config.auth.refreshTokenTtl));
      req.log.info({ userId: result.user.id }, 'auth.login.success');
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof AppError && error.code === 'AUTH_INVALID_CREDENTIALS') {
        this.deps.loginLimiter.record(key);
      }
      req.log.warn({ code: 'login_failed' }, 'auth.login.failed');
      throw error;
    }
  };

  /**
   * POST /api/auth/refresh → 200 { accessToken, refreshToken } | 401 (contract).
   * Transport-agnostic: the refresh token comes from the body OR the httpOnly
   * cookie (body wins when both are present). Neither → SESSION_EXPIRED.
   * The response carries ONLY the token pair — userId stays in logs.
   */
  refresh = async (req: Request, res: Response): Promise<void> => {
    // Express 5 leaves req.body UNDEFINED for a body-less POST (the browser's
    // cookie-only refresh sends exactly that) — normalize before parsing so
    // the optional refreshToken schema applies and the cookie fallback runs.
    const input = parseBody(refreshSchema, req.body ?? {});
    const bodyToken = typeof input.refreshToken === 'string' ? input.refreshToken : null;
    const rawToken = bodyToken ?? readRefreshCookie(req);
    if (rawToken === null) throw sessionExpired();
    const result = await this.deps.usersService.refresh(rawToken);
    setRefreshCookie(res, result.refreshToken, ttlToMs(this.deps.config.auth.refreshTokenTtl));
    req.log.info({ userId: result.userId }, 'auth.refresh');
    res.status(200).json({ accessToken: result.accessToken, refreshToken: result.refreshToken });
  };

  /** POST /api/auth/logout → 204 + cleared cookie (guard-protected, current session only) */
  logout = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    await this.deps.usersService.logout(auth.sessionId);
    clearRefreshCookie(res);
    req.log.info({ userId: auth.userId }, 'auth.logout');
    res.status(204).send();
  };

  /** POST /api/auth/forgot-password → always 202 { sent: true } (no leak) */
  forgotPassword = async (req: Request, res: Response): Promise<void> => {
    const input = parseBody(forgotPasswordSchema, req.body);
    await this.deps.usersService.forgotPassword(input.email);
    req.log.info({ code: 'reset_requested' }, 'auth.password_reset.requested');
    res.status(202).json({ sent: true });
  };

  /** POST /api/auth/reset-password → 200 { reset: true } | 400 (contract) */
  resetPassword = async (req: Request, res: Response): Promise<void> => {
    const input = parseBody(resetPasswordSchema, req.body);
    const result = await this.deps.usersService.resetPassword(
      input.email,
      input.code,
      input.password,
    );
    req.log.info({ code: 'reset_completed' }, 'auth.password_reset.completed');
    res.status(200).json({ reset: result.reset });
  };

  /** GET /api/users/me → 200 { user } (guard-protected, session re-checked) */
  me = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const user = await this.deps.usersService.me(auth.userId);
    res.status(200).json({ user });
  };

  /** GET /api/admin/ping → 200 { pong: true } (RBAC proof, admin-only) */
  adminPing = (req: Request, res: Response): void => {
    req.log.info({ userId: req.auth?.userId }, 'auth.admin_ping');
    res.status(200).json({ pong: true });
  };
}
