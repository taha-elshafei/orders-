/**
 * Unit tests: password hashing roundtrip + server-side password policy (US1).
 * TDD: written BEFORE the implementation; must FAIL first.
 */
import { describe, expect, it } from 'vitest';
import {
  checkPasswordPolicy,
  hashPassword,
  verifyPassword,
} from '../../src/lib/auth/password.js';

describe('hashPassword / verifyPassword', () => {
  it('round-trips a plaintext password through hash and verify', async () => {
    const stored = await hashPassword('passw0rd123');
    expect(stored).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(await verifyPassword('passw0rd123', stored)).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const stored = await hashPassword('passw0rd123');
    expect(await verifyPassword('wrong-password', stored)).toBe(false);
  });

  it('produces a different hash for the same password (unique salt)', async () => {
    const a = await hashPassword('same-password1');
    const b = await hashPassword('same-password1');
    expect(a).not.toBe(b);
    expect(await verifyPassword('same-password1', a)).toBe(true);
    expect(await verifyPassword('same-password1', b)).toBe(true);
  });
});

describe('checkPasswordPolicy', () => {
  it('accepts a strong-enough password', () => {
    expect(checkPasswordPolicy('passw0rd123', 8)).toEqual([]);
  });

  it('flags short passwords', () => {
    const violations = checkPasswordPolicy('ab1', 8);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]).toContain('at least 8 characters');
  });

  it('flags missing letters', () => {
    const violations = checkPasswordPolicy('12345678', 8);
    expect(violations.some((v) => v.includes('letter'))).toBe(true);
  });

  it('flags missing digits', () => {
    const violations = checkPasswordPolicy('abcdefgh', 8);
    expect(violations.some((v) => v.includes('digit'))).toBe(true);
  });
});
