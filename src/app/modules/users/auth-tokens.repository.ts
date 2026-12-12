/**
 * Auth-tokens repository (T019) — single-use verification/reset codes.
 * - issue(): invalidates prior same-purpose codes (their expires_at moves to
 *   now, so they read as expired, never reusable) and inserts the new one
 * - findValidByHashAndPurpose(): unused + unexpired lookup (opaque tokens)
 * - findLatestActiveByUser(): the live code for one user + purpose
 * - registerFailedAttempt(): counts a wrong code and burns the row once the
 *   configured ceiling is reached (6-digit codes are guessable without this)
 * - consume(): sets used_at inside the caller's transaction (state change and
 *   consumption are atomic — FR-005/FR-013)
 */
import type { Knex } from 'knex';
import type { TokenPurpose } from './users.enums.js';

export type AuthTokenRow = {
  id: string;
  user_id: string;
  purpose: TokenPurpose;
  token_hash: string;
  expires_at: Date;
  used_at: Date | null;
  attempts: number;
};

export class AuthTokensRepository {
  constructor(private readonly db: Knex) {}

  async issue(data: {
    id: string;
    userId: string;
    purpose: TokenPurpose;
    tokenHash: string;
    expiresAt: Date;
    trx?: Knex.Transaction;
  }): Promise<AuthTokenRow> {
    const executor = data.trx ?? this.db;
    // Invalidate previous same-purpose codes (superseded).
    await executor('auth_tokens')
      .where({ user_id: data.userId, purpose: data.purpose })
      .whereNull('used_at')
      .update({ expires_at: executor.fn.now() });
    const rows = (await executor('auth_tokens')
      .insert({
        id: data.id,
        user_id: data.userId,
        purpose: data.purpose,
        token_hash: data.tokenHash,
        expires_at: data.expiresAt,
      })
      .returning('*')) as AuthTokenRow[];
    const row = rows[0];
    if (!row) throw new Error('Failed to read the inserted auth token row.');
    return row;
  }

  async findValidByHashAndPurpose(
    tokenHash: string,
    purpose: TokenPurpose,
  ): Promise<AuthTokenRow | null> {
    const row = (await this.db('auth_tokens')
      .where({ token_hash: tokenHash, purpose })
      .whereNull('used_at')
      .where('expires_at', '>', this.db.fn.now())
      .first()) as AuthTokenRow | undefined;
    return row ?? null;
  }

  async findAnyByHashAndPurpose(
    tokenHash: string,
    purpose: TokenPurpose,
  ): Promise<AuthTokenRow | null> {
    const row = (await this.db('auth_tokens')
      .where({ token_hash: tokenHash, purpose })
      .first()) as AuthTokenRow | undefined;
    return row ?? null;
  }

  /** The newest usable row for a user + purpose (codes are looked up by user). */
  async findLatestActiveByUser(
    userId: string,
    purpose: TokenPurpose,
  ): Promise<AuthTokenRow | null> {
    const row = (await this.db('auth_tokens')
      .where({ user_id: userId, purpose })
      .whereNull('used_at')
      .where('expires_at', '>', this.db.fn.now())
      .orderBy('expires_at', 'desc')
      .first()) as AuthTokenRow | undefined;
    return row ?? null;
  }

  /** Any row (used or expired) for a user + purpose — for precise 400s. */
  async findAnyByUser(userId: string, purpose: TokenPurpose): Promise<AuthTokenRow | null> {
    const row = (await this.db('auth_tokens')
      .where({ user_id: userId, purpose })
      .orderBy('expires_at', 'desc')
      .first()) as AuthTokenRow | undefined;
    return row ?? null;
  }

  /**
   * Counts one wrong guess. Returns the new count; when it reaches `max` the
   * row is expired immediately so no further guesses are possible.
   */
  async registerFailedAttempt(tokenId: string, max: number): Promise<number> {
    const rows = await this.db('auth_tokens')
      .where({ id: tokenId })
      .increment('attempts', 1)
      .returning<{ attempts: number }[]>('attempts');
    const attempts = rows[0]?.attempts ?? 0;
    if (attempts >= max) {
      await this.db('auth_tokens')
        .where({ id: tokenId })
        .update({ expires_at: this.db.fn.now() });
    }
    return attempts;
  }

  /** Marks the token used. Pass `trx` to consume atomically with a state change. */
  async consume(tokenId: string, trx?: Knex.Transaction): Promise<void> {
    const executor = trx ?? this.db;
    await executor('auth_tokens').where({ id: tokenId }).update({ used_at: executor.fn.now() });
  }
}
