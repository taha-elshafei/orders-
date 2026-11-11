/**
 * Sessions repository (T019) — refresh-token state machine per data-model.md:
 * - create():    new session row (new family) at login
 * - rotate():    new row, same family; previous row marked 'rotated'
 * - findValidByHash(): the current (non-revoked, non-expired) token lookup
 * - findRevokedByHash(): replay detection — matches a previously rotated token
 * - revokeFamily()/revokeAllForUser(): family-wide / user-wide revocation
 */
import type { Knex } from 'knex';
import { internalError } from '../../../lib/error/app-error.js';
import type { SessionRevokedReason } from './users.enums.js';

export type SessionRow = {
  id: string;
  user_id: string;
  family_id: string;
  refresh_token_hash: string;
  revoked_reason: string | null;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
  last_used_at: Date;
};

function mapRow(row: SessionRow): SessionRow & { expiresAt: Date } {
  return { ...row, expiresAt: new Date(row.expires_at) };
}

export class SessionsRepository {
  constructor(private readonly db: Knex) {}

  async create(data: {
    id: string;
    userId: string;
    familyId: string;
    refreshTokenHash: string;
    expiresAt: Date;
  }): Promise<SessionRow> {
    const rows = (await this.db('sessions')
      .insert({
        id: data.id,
        user_id: data.userId,
        family_id: data.familyId,
        refresh_token_hash: data.refreshTokenHash,
        expires_at: data.expiresAt,
      })
      .returning('*')) as SessionRow[];
    const row = rows[0];
    if (!row) throw internalError('Failed to read the inserted session row.');
    return mapRow(row);
  }

  /** Issues the next generation: inserts a new row and revokes the old one. */
  async rotate(
    previous: SessionRow,
    data: { id: string; refreshTokenHash: string; expiresAt: Date },
  ): Promise<SessionRow> {
    return this.db.transaction(async (trx) => {
      await trx('sessions')
        .where({ id: previous.id })
        .update({
          revoked_at: trx.fn.now(),
          revoked_reason: 'rotated',
          last_used_at: trx.fn.now(),
        });
      const rows = (await trx('sessions')
        .insert({
          id: data.id,
          user_id: previous.user_id,
          family_id: previous.family_id,
          refresh_token_hash: data.refreshTokenHash,
          expires_at: data.expiresAt,
        })
        .returning('*')) as SessionRow[];
      const row = rows[0];
      if (!row) throw internalError('Failed to read the rotated session row.');
      return mapRow(row);
    });
  }

  async findValidByHash(refreshTokenHash: string): Promise<SessionRow | null> {
    const row = (await this.db('sessions')
      .where({ refresh_token_hash: refreshTokenHash })
      .whereNull('revoked_at')
      .where('expires_at', '>', this.db.fn.now())
      .first()) as SessionRow | undefined;
    return row ? mapRow(row) : null;
  }

  /** Guard re-check: is this session id still active (not revoked, not expired)? */
  async findValidById(id: string): Promise<SessionRow | null> {
    const row = (await this.db('sessions')
      .where({ id })
      .whereNull('revoked_at')
      .where('expires_at', '>', this.db.fn.now())
      .first()) as SessionRow | undefined;
    return row ? mapRow(row) : null;
  }

  /** Replay detection: the hash exists but belongs to an already-rotated row. */
  async findRevokedByHash(refreshTokenHash: string): Promise<SessionRow | null> {
    const row = (await this.db('sessions')
      .where({ refresh_token_hash: refreshTokenHash })
      .whereNotNull('revoked_at')
      .first()) as SessionRow | undefined;
    return row ? mapRow(row) : null;
  }

  /** Revokes ONE session by id (logout — the current session only). */
  async revokeById(id: string, reason: SessionRevokedReason): Promise<void> {
    await this.db('sessions')
      .where({ id })
      .whereNull('revoked_at')
      .update({ revoked_at: this.db.fn.now(), revoked_reason: reason });
  }

  /** FR-011: revoke every session in a rotation family (replay response). */
  async revokeFamily(familyId: string, reason: SessionRevokedReason): Promise<void> {
    await this.db('sessions')
      .where({ family_id: familyId })
      .whereNull('revoked_at')
      .update({ revoked_at: this.db.fn.now(), revoked_reason: reason });
  }

  /** FR-013: revoke every session of a user (password reset). */
  async revokeAllForUser(
    userId: string,
    reason: SessionRevokedReason,
    trx?: Knex.Transaction,
  ): Promise<void> {
    const executor = trx ?? this.db;
    await executor('sessions')
      .where({ user_id: userId })
      .whereNull('revoked_at')
      .update({ revoked_at: executor.fn.now(), revoked_reason: reason });
  }
}
