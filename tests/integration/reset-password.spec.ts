/**
 * Integration tests: password reset flows (US5). TDD: written BEFORE the
 * implementation; must FAIL first. Covers always-202 no-leak semantics, the
 * full reset cycle (new password works, old credentials/sessions die, token
 * consumed), policy validation, and the expired-token path, per
 * contracts/auth-api.md. (Old ACCESS-token rejection via session re-check is
 * proven in Phase 8 once the auth guard exists.)
 */
import type { Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOrdersApp } from '../../src/app/app.js';
import { mailOutbox } from '../../src/pkg/mailer/mailer.js';
import { buildTestConfig, closeDb, createTestDb, truncateAll } from '../helpers/test-env.js';

type ApiErrorBody = {
  error: { code: string; message: string; details: { field: string; message: string }[] };
};
type TokenPair = { accessToken: string; refreshToken: string; userId: string };

let app: Express;
let db: Knex;

beforeAll(async () => {
  const config = buildTestConfig();
  db = await createTestDb(config);
});

beforeEach(async () => {
  app = createOrdersApp(buildTestConfig(), { db });
  await truncateAll(db);
  mailOutbox.length = 0;
});

afterAll(async () => {
  await closeDb(db);
});

function codeFromOutbox(index = 0): string {
  const code = mailOutbox[index]?.code;
  if (!code) throw new Error('Expected a code in the mail outbox entry.');
  return code;
}

async function registerAndVerify(email: string): Promise<void> {
  const reg = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Abdullah', email, password: 'passw0rd123' });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${reg.text}`);
  const code = codeFromOutbox();
  mailOutbox.length = 0;
  const verify = await request(app)
    .post('/api/auth/verify-email')
    .send({ email, code });
  if (verify.status !== 200) throw new Error(`verify failed: ${verify.status}`);
}

async function login(email: string, password: string): Promise<TokenPair> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.text}`);
  const body = res.body as { user: { id: string }; accessToken: string; refreshToken: string };
  return { ...body, userId: body.user.id };
}

describe('POST /api/auth/forgot-password', () => {
  it('answers an IDENTICAL 202 envelope for registered and unregistered emails', async () => {
    await registerAndVerify('known@example.com');
    mailOutbox.length = 0;

    const known = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'known@example.com' });
    const unknown = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'ghost@example.com' });

    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(JSON.stringify(known.body)).toBe(JSON.stringify(unknown.body));
    expect(known.body).toEqual({ sent: true });

    // Only the registered account actually receives an email.
    expect(mailOutbox.length).toBe(1);
    expect(mailOutbox[0]?.subject).toMatch(/reset/i);
  });

  it('sends NO email for an existing but UNVERIFIED account', async () => {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Pending', email: 'pending@example.com', password: 'passw0rd123' });
    expect(reg.status).toBe(201);
    mailOutbox.length = 0;

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'pending@example.com' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ sent: true });
    expect(mailOutbox.length).toBe(0);
  });

  it('rejects a malformed body with field details (400 VALIDATION_ERROR)', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'nope' });

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field)).toContain('email');
  });
});

describe('POST /api/auth/reset-password', () => {
  it('full reset: 200, new password works, old password/refresh dead, token consumed', async () => {
    await registerAndVerify('reset@example.com');
    const oldTokens = await login('reset@example.com', 'passw0rd123');
    mailOutbox.length = 0;

    const forgot = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'reset@example.com' });
    expect(forgot.status).toBe(202);
    const code = codeFromOutbox();

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: 'reset@example.com', code, password: 'newPassw0rd999' });

    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({ reset: true });

    // DB proof: every session that existed BEFORE the reset is now revoked.
    const sessions = (await db('sessions').where({ user_id: oldTokens.userId }).select('*')) as {
      revoked_reason: string | null;
      revoked_at: string | null;
    }[];
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((s) => s.revoked_at !== null && s.revoked_reason === 'password_reset'))
      .toBe(true);

    // New password logs in...
    const newLogin = await login('reset@example.com', 'newPassw0rd999');
    expect(newLogin.userId).toBe(oldTokens.userId);
    // ...old password is rejected...
    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'reset@example.com', password: 'passw0rd123' });
    expect(oldLogin.status).toBe(401);
    // ...and the pre-reset refresh token is dead (ALL sessions revoked).
    const oldRefresh = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: oldTokens.refreshToken });
    expect(oldRefresh.status).toBe(401);
    expect((oldRefresh.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');

    // The reset token is single-use.
    const reuse = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: 'reset@example.com', code, password: 'anotherPass1' });
    expect(reuse.status).toBe(400);
    expect((reuse.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('rejects a weak new password with policy details (400 VALIDATION_ERROR)', async () => {
    await registerAndVerify('weak@example.com');
    mailOutbox.length = 0;
    await request(app).post('/api/auth/forgot-password').send({ email: 'weak@example.com' });
    const code = codeFromOutbox();

    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: 'weak@example.com', code, password: '12345678' });

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.message).some((m) => m.includes('letter'))).toBe(true);
  });

  it('rejects an expired token (400 TOKEN_INVALID_OR_EXPIRED)', async () => {
    await registerAndVerify('expired@example.com');
    mailOutbox.length = 0;
    await request(app).post('/api/auth/forgot-password').send({ email: 'expired@example.com' });
    const code = codeFromOutbox();
    await db('auth_tokens').update({
      expires_at: new Date(Date.now() - 1_000),
    });

    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: 'expired@example.com', code, password: 'newPassw0rd999' });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('rejects an unknown email/code (400 TOKEN_INVALID_OR_EXPIRED)', async () => {
    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: 'ghost@example.com', code: '123456', password: 'newPassw0rd999' });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('rejects a malformed body with field details (400 VALIDATION_ERROR)', async () => {
    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ code: '123456' }); // email and password missing

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field)).toEqual(
      expect.arrayContaining(['email', 'password']),
    );
  });
});
