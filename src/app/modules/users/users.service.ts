/**
 * Users service (T024) — business logic for the users module. Controllers
 * validate input and call this layer; repositories are the only DB access.
 * Cross-module consumers must use this service's public methods (Principle I).
 */
import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../../../lib/config/config.js';
import { ttlToMs } from '../../../lib/config/config.js';
import { validationError } from '../../../lib/error/app-error.js';
import {
  checkPasswordPolicy,
  hashPassword,
} from '../../../lib/auth/password.js';
import { generateOpaqueToken, hashToken } from '../../../lib/auth/tokens.js';
import type { Mailer } from '../../../pkg/mailer/mailer.js';
import type { AuthTokensRepository } from './auth-tokens.repository.js';
import type { SessionsRepository } from './sessions.repository.js';
import type { UsersRepository } from './users.repository.js';
import { emailAlreadyUsed } from './users.errors.js';
import { toPublicUser, type PublicUser, type User } from './user.entity.js';

export type UsersServiceDeps = {
  config: AppConfig;
  usersRepository: UsersRepository;
  sessionsRepository: SessionsRepository;
  authTokensRepository: AuthTokensRepository;
  mailer: Mailer;
};

export type RegisterInput = {
  name: string;
  email: string;
  password: string;
};

/** Detects PostgreSQL unique-violation errors (race-safe duplicate emails). */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '23505'
  );
}

export class UsersService {
  constructor(private readonly deps: UsersServiceDeps) {}

  /**
   * US1: validates the password policy server-side, creates a pending-
   * verification customer with a UUID id, issues a single-use verification
   * token, and sends the verification email. Returns the public user shape.
   */
  async register(input: RegisterInput): Promise<PublicUser> {
    const violations = checkPasswordPolicy(
      input.password,
      this.deps.config.auth.passwordMinLength,
    );
    if (violations.length > 0) {
      throw validationError(violations.map((message) => ({ field: 'password', message })));
    }

    const existing = await this.deps.usersRepository.findByEmail(input.email);
    if (existing) throw emailAlreadyUsed();

    const passwordHash = await hashPassword(input.password);
    const candidate: User = {
      id: randomUUID(),
      name: input.name,
      email: input.email.toLowerCase(),
      passwordHash,
      role: 'customer',
      emailVerifiedAt: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    let created: User;
    try {
      created = await this.deps.usersRepository.create(candidate);
    } catch (error) {
      if (isUniqueViolation(error)) throw emailAlreadyUsed();
      throw error;
    }

    const rawToken = generateOpaqueToken();
    await this.deps.authTokensRepository.issue({
      id: randomUUID(),
      userId: created.id,
      purpose: 'email_verification',
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + ttlToMs(this.deps.config.auth.verifyTokenTtl)),
    });
    await this.deps.mailer.sendVerificationEmail(created, rawToken);

    return toPublicUser(created);
  }
}
