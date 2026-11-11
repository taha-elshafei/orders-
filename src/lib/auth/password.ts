/**
 * Password hashing + policy (T015). Uses Node's built-in scrypt (research R3):
 * no native build tools required on this machine, OWASP-accepted KDF.
 * Format: "<salt hex>:<derived key hex>".
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const KEY_LENGTH = 64;

/** Hashes a plaintext password with a fresh random salt. */
export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(plain, salt, KEY_LENGTH);
  return `${salt.toString('hex')}:${derived.toString('hex')}`;
}

/** Constant-time verification of a plaintext password against a stored hash. */
export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  const [saltHex, keyHex] = parts;
  if (!saltHex || !keyHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(keyHex, 'hex');
  const derived = await scrypt(plain, salt, KEY_LENGTH);
  return timingSafeEqual(derived, expected);
}

/**
 * Server-side password policy (FR-002). Returns the list of violations;
 * an empty list means the password is acceptable.
 */
export function checkPasswordPolicy(plain: string, minLength: number): string[] {
  const violations: string[] = [];
  if (plain.length < minLength) {
    violations.push(`Password must be at least ${minLength} characters long.`);
  }
  if (!/[a-zA-Z]/.test(plain)) {
    violations.push('Password must contain at least one letter.');
  }
  if (!/[0-9]/.test(plain)) {
    violations.push('Password must contain at least one digit.');
  }
  return violations;
}
