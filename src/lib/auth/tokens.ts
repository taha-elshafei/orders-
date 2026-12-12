/**
 * Token utilities (T016) — refresh tokens and emailed one-time codes.
 * The raw secret exists ONLY in memory, in the email, or in the emailed link;
 * only a SHA-256 hash is ever persisted (research R8).
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';

/** Generates a cryptographically random opaque token (base64url). */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 hex hash of a token — the only form stored in the database. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Generates a cryptographically random, zero-padded numeric code ("042913"). */
export function generateNumericCode(digits = 6): string {
  return randomInt(0, 10 ** digits)
    .toString()
    .padStart(digits, '0');
}

/**
 * Hash of a one-time code bound to its row id. A bare SHA-256 of a 6-digit
 * code is shared by every row with the same code (and the unique index would
 * reject the second one), so each hash mixes in the row's UUID.
 */
export function hashAuthCode(id: string, code: string): string {
  return createHash('sha256').update(`${id}:${code}`).digest('hex');
}
