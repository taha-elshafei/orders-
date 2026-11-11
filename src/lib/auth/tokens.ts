/**
 * Opaque token utilities (T016) — refresh tokens, verification tokens, and
 * password-reset tokens. The raw token exists ONLY in memory or in the emailed
 * link; only its SHA-256 hash is ever persisted (research R8).
 */
import { createHash, randomBytes } from 'node:crypto';

/** Generates a cryptographically random opaque token (base64url). */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 hex hash of a token — the only form stored in the database. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
