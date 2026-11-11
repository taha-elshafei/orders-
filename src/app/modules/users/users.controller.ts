/**
 * Users module HTTP controllers (T025). Controllers are thin: parse/validate
 * the request at the boundary (Principle V), call the service, shape the
 * response exactly as contracts/auth-api.md dictates, and log security events
 * without secrets.
 */
import type { Request, Response } from 'express';
import type { AppConfig } from '../../../lib/config/config.js';
import { parseBody } from '../../../lib/validation/validate.js';
import {
  makeRegisterSchema,
  resendVerificationSchema,
  verifyEmailSchema,
} from './users.dto.js';
import type { UsersService } from './users.service.js';

export type UsersControllerDeps = {
  config: AppConfig;
  usersService: UsersService;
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
    await this.deps.usersService.verifyEmail(input.token);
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
}
