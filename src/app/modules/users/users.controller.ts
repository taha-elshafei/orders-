/**
 * Users module HTTP controllers (T025). Controllers are thin: parse/validate
 * the request at the boundary (Principle V), call the service, shape the
 * response exactly as contracts/auth-api.md dictates, and log security events
 * without secrets.
 */
import type { Request, Response } from 'express';
import type { AppConfig } from '../../../lib/config/config.js';
import { parseBody } from '../../../lib/validation/validate.js';
import { makeRegisterSchema } from './users.dto.js';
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
}
