/**
 * Users service (T024) — business logic for the users module. Controllers
 * validate input and call this layer; repositories are the only DB access.
 * Cross-module consumers must use this service's public methods (Principle I).
 */
import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import type { AppConfig } from '../../../lib/config/config.js';
import { ttlToMs } from '../../../lib/config/config.js';
import { validationError } from '../../../lib/error/app-error.js';
import {
  checkPasswordPolicy,
  hashPassword,
  verifyPassword,
} from '../../../lib/auth/password.js';
import { generateNumericCode, generateOpaqueToken, hashAuthCode, hashToken } from '../../../lib/auth/tokens.js';
import { logger } from '../../../lib/logger/logger.js';
import type { Mailer } from '../../../pkg/mailer/mailer.js';
import type { AuthTokensRepository } from './auth-tokens.repository.js';
import type { SessionsRepository } from './sessions.repository.js';
import type { TokenPurpose } from './users.enums.js';
import type { UsersRepository } from './users.repository.js';
import {
  accountDisabled,
  emailAlreadyUsed,
  emailNotVerified,
  invalidCredentials,
  sessionExpired,
  sessionReuseDetected,
  tokenAlreadyUsed,
  tokenInvalidOrExpired,
} from './users.errors.js';
import { toPublicUser, type PublicUser, type User } from './user.entity.js';
import { signAccessToken } from '../../../lib/auth/jwt.js';

export type UsersServiceDeps = {
  config: AppConfig;
  db: Knex;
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

export type LoginInput = {
  email: string;
  password: string;
};

export type LoginResult = {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
};

export type RefreshResult = {
  accessToken: string;
  refreshToken: string;
  userId: string;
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
   * Sends a transactional email without turning a delivery failure into a 500:
   * the account/token is already committed and the user can always resend.
   * Failures are logged (mail.delivery_failed) for diagnosis.
   */
  private async deliver(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      logger.warn({ err: error }, 'mail.delivery_failed');
    }
  }

  /**
   * Issues a fresh one-time code for a user. The code is emailed in plain
   * text; only a per-row salted hash is stored. Issuing invalidates any
   * previous code of the same purpose.
   */
  private async issueCode(userId: string, purpose: TokenPurpose): Promise<string> {
    const id = randomUUID();
    const code = generateNumericCode(6);
    await this.deps.authTokensRepository.issue({
      id,
      userId,
      purpose,
      tokenHash: hashAuthCode(id, code),
      expiresAt: new Date(Date.now() + ttlToMs(this.deps.config.auth.codeTtl)),
    });
    return code;
  }

  /**
   * US1: validates the password policy server-side, creates a pending-
   * verification customer with a UUID id, issues a single-use 6-digit
   * verification code, and emails it. Returns the public user shape.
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

    const code = await this.issueCode(created.id, 'email_verification');
    await this.deliver(() => this.deps.mailer.sendVerificationEmail(created, code));

    return toPublicUser(created);
  }

  /**
   * US2: consumes a single-use email-verification CODE. The code is looked up
   * by account (never globally — 6 digits are not unique), compared against
   * the stored salted hash, and burned after the configured number of wrong
   * guesses. The state change (user verified) and consumption are atomic.
   */
  async verifyEmail(email: string, code: string): Promise<{ verified: true }> {
    const purpose: TokenPurpose = 'email_verification';
    const user = await this.deps.usersRepository.findByEmail(email);
    if (user === null) throw tokenInvalidOrExpired();
    if (user.emailVerifiedAt !== null) throw tokenAlreadyUsed();

    const token = await this.deps.authTokensRepository.findLatestActiveByUser(user.id, purpose);
    if (token === null) throw tokenInvalidOrExpired();

    if (hashAuthCode(token.id, code) !== token.token_hash) {
      await this.deps.authTokensRepository.registerFailedAttempt(
        token.id,
        this.deps.config.auth.codeMaxAttempts,
      );
      throw tokenInvalidOrExpired();
    }

    await this.deps.db.transaction(async (trx) => {
      await this.deps.usersRepository.markVerified(user.id, trx);
      await this.deps.authTokensRepository.consume(token.id, trx);
    });
    return { verified: true };
  }

  /**
   * US2: always-202 semantics (FR: no account-existence leak). Sends a fresh
   * code ONLY for existing unverified accounts; issuing invalidates the
   * previous code (T019 issue()).
   */
  async resendVerification(email: string): Promise<{ sent: true }> {
    const user = await this.deps.usersRepository.findByEmail(email);
    if (user?.emailVerifiedAt !== null) return { sent: true };

    const code = await this.issueCode(user.id, 'email_verification');
    await this.deliver(() => this.deps.mailer.sendVerificationEmail(user, code));
    return { sent: true };
  }

  /**
   * US3: credential check is ALWAYS first and generic (unknown email and bad
   * password are indistinguishable — FR-008); only after the password verifies
   * do unverified/disabled blocks surface with their specific 403s. Success
   * creates a session (new rotation family) and issues both tokens.
   */
  async login(input: LoginInput): Promise<LoginResult> {
    const user = await this.deps.usersRepository.findByEmail(input.email);
    if (!user) throw invalidCredentials();
    const passwordOk = await verifyPassword(input.password, user.passwordHash);
    if (!passwordOk) throw invalidCredentials();
    if (user.emailVerifiedAt === null) throw emailNotVerified();
    if (!user.isActive) throw accountDisabled();

    const sessionId = randomUUID();
    const rawRefreshToken = generateOpaqueToken();
    await this.deps.sessionsRepository.create({
      id: sessionId,
      userId: user.id,
      familyId: randomUUID(),
      refreshTokenHash: hashToken(rawRefreshToken),
      expiresAt: new Date(Date.now() + ttlToMs(this.deps.config.auth.refreshTokenTtl)),
    });

    const accessToken = await signAccessToken(
      { sub: user.id, role: user.role, sid: sessionId },
      this.deps.config.auth.jwtSecret,
      this.deps.config.auth.accessTokenTtl,
    );
    return { user: toPublicUser(user), accessToken, refreshToken: rawRefreshToken };
  }

  /**
   * US4: rotate a session. Valid token → new generation in the SAME family
   * (old row marked 'rotated'). Presenting an already-ROTATED token is theft
   * evidence → the entire family is revoked and SESSION_REUSE_DETECTED fires.
   * Tokens swept by family/user revocation are NOT replays — they surface as
   * plain SESSION_EXPIRED. Unknown/expired → SESSION_EXPIRED.
   */
  async refresh(rawRefreshToken: string): Promise<RefreshResult> {
    const tokenHash = hashToken(rawRefreshToken);

    const session = await this.deps.sessionsRepository.findValidByHash(tokenHash);
    if (session) {
      const user = await this.deps.usersRepository.findById(session.user_id);
      if (!user?.isActive) throw sessionExpired();

      const newSessionId = randomUUID();
      const rawRefreshToken = generateOpaqueToken();
      const rotated = await this.deps.sessionsRepository.rotate(session, {
        id: newSessionId,
        refreshTokenHash: hashToken(rawRefreshToken),
        expiresAt: new Date(Date.now() + ttlToMs(this.deps.config.auth.refreshTokenTtl)),
      });

      const accessToken = await signAccessToken(
        { sub: user.id, role: user.role, sid: rotated.id },
        this.deps.config.auth.jwtSecret,
        this.deps.config.auth.accessTokenTtl,
      );
      return { accessToken, refreshToken: rawRefreshToken, userId: user.id };
    }

    // Replay detection: the hash belongs to an already-rotated generation.
    const replayed = await this.deps.sessionsRepository.findRevokedByHash(tokenHash);
    if (replayed?.revoked_reason === 'rotated') {
      await this.deps.sessionsRepository.revokeFamily(replayed.family_id, 'reuse');
      throw sessionReuseDetected();
    }
    throw sessionExpired();
  }

  /**
   * Logout: revokes ONLY the caller's current session (reason 'logout') so
   * other devices stay signed in. The access token dies immediately through
   * the guard's session re-check; the cookie is cleared by the controller.
   */
  async logout(sessionId: string): Promise<void> {
    await this.deps.sessionsRepository.revokeById(sessionId, 'logout');
  }

  /**
   * US6: the caller's public user. The guard has already verified session and
   * user state; a null here means the user vanished mid-request (race) —
   * surfaced as SESSION_EXPIRED, never an empty 200.
   */
  async me(userId: string): Promise<PublicUser> {
    const user = await this.deps.usersRepository.findById(userId);
    if (user?.isActive !== true) throw sessionExpired();
    return toPublicUser(user);
  }

  /**
   * US5: always-202 semantics (no account-existence leak). Issues a reset
   * CODE ONLY for existing VERIFIED accounts (an unverified account cannot
   * log in, so a password reset would be meaningless — and an attack vector).
   */
  async forgotPassword(email: string): Promise<{ sent: true }> {
    const user = await this.deps.usersRepository.findByEmail(email);
    if (user === null) return { sent: true };
    if (user.emailVerifiedAt === null) return { sent: true };

    const code = await this.issueCode(user.id, 'password_reset');
    await this.deliver(() => this.deps.mailer.sendPasswordResetEmail(user, code));
    return { sent: true };
  }

  /**
   * US5: consume a single-use reset CODE and set the new password. Wrong
   * guesses are counted and the code is burned at the configured ceiling. The
   * state change (password), user-wide session revocation, and code
   * consumption are atomic — a stolen session dies the moment the password
   * changes.
   */
  async resetPassword(email: string, code: string, newPassword: string): Promise<{ reset: true }> {
    const violations = checkPasswordPolicy(
      newPassword,
      this.deps.config.auth.passwordMinLength,
    );
    if (violations.length > 0) {
      throw validationError(violations.map((message) => ({ field: 'password', message })));
    }

    const purpose: TokenPurpose = 'password_reset';
    const user = await this.deps.usersRepository.findByEmail(email);
    if (user === null) throw tokenInvalidOrExpired();
    if (user.emailVerifiedAt === null) throw tokenInvalidOrExpired();

    const token = await this.deps.authTokensRepository.findLatestActiveByUser(user.id, purpose);
    if (token === null) throw tokenInvalidOrExpired();

    if (hashAuthCode(token.id, code) !== token.token_hash) {
      await this.deps.authTokensRepository.registerFailedAttempt(
        token.id,
        this.deps.config.auth.codeMaxAttempts,
      );
      throw tokenInvalidOrExpired();
    }

    const passwordHash = await hashPassword(newPassword);
    await this.deps.db.transaction(async (trx) => {
      await this.deps.usersRepository.setPassword(user.id, passwordHash, trx);
      await this.deps.sessionsRepository.revokeAllForUser(user.id, 'password_reset', trx);
      await this.deps.authTokensRepository.consume(token.id, trx);
    });
    return { reset: true };
  }
}
