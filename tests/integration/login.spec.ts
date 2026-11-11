/**
 * Integration tests: login flows (US3). TDD: written BEFORE the implementation;
 * must FAIL first. Covers success-after-verify (both tokens + session row),
 * generic credential failures (byte-identical envelopes), unverified/disabled
 * blocks, and the failure-threshold rate limit, per contracts/auth-api.md.
 */
import { decodeJwt } from 'jose';
import type { Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOrdersApp } from '../../src/app/app.js';
import { hashToken } from '../../src/lib/auth/tokens.js';
import { mailOutbox } from '../../src/pkg/mailer/mailer.js';
import { buildTestConfig, closeDb, createTestDb, truncateAll } from '../helpers/test-env.js';

type ApiErrorBody = {
  error: { code: string; message: string; details: { field: string; message: string }[] };
};
type LoginSuccessBody = {
  user: { id: string; email: string; role: string; emailVerified: boolean };
  accessToken: string;
  refreshToken: string;
};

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

/** Registers AND verifies a user (the login-eligible state). */
async function registerAndVerify(email: string): Promise<void> {
  const reg = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Abdullah', email, password: 'passw0rd123' });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${reg.text}`);
  const link = mailOutbox[0]?.link;
  if (!link) throw new Error('verification link missing from outbox');
  const token = new URL(link).searchParams.get('token');
  if (!token) throw new Error('token missing from verification link');
  mailOutbox.length = 0;
  const verify = await request(app).post('/api/auth/verify-email').send({ token });
  if (verify.status !== 200) throw new Error(`verify failed: ${verify.status}`);
}

async function userIdOf(email: string): Promise<string> {
  const row = (await db('users').whereRaw('lower(email) = ?', [email]).first()) as
    | { id: string }
    | undefined;
  if (!row) throw new Error(`user ${email} not found`);
  return row.id;
}

describe('POST /api/auth/login', () => {
  it('logs in a verified user: 200 + user + access token (JWT with sub/sid/role) + refresh token', async () => {
    await registerAndVerify('login@example.com');

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'login@example.com', password: 'passw0rd123' });

    expect(res.status).toBe(200);
    const body = res.body as LoginSuccessBody;
    expect(body.user.email).toBe('login@example.com');
    expect(body.user.emailVerified).toBe(true);
    expect(body.user.role).toBe('customer');
    expect(typeof body.accessToken).toBe('string');
    expect(typeof body.refreshToken).toBe('string');
    expect(body.refreshToken.length).toBeGreaterThan(20);

    const claims = decodeJwt(body.accessToken);
    expect(claims.sub).toBe(body.user.id);
    expect(claims.role).toBe('customer');
    expect(typeof claims.sid).toBe('string');

    // A session row exists for this login, holding the hashed refresh token.
    const session = (await db('sessions').where({ user_id: body.user.id }).first()) as
      | { id: string; family_id: string; refresh_token_hash: string; revoked_at: string | null }
      | undefined;
    expect(session).toBeDefined();
    expect(session?.family_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(session?.refresh_token_hash).toBe(hashToken(body.refreshToken));
    expect(session?.revoked_at).toBeNull();
    expect(claims.sid).toBe(session?.id);
  });

  it('rejects a wrong password and an unknown email with IDENTICAL envelopes', async () => {
    await registerAndVerify('creds@example.com');

    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: 'creds@example.com', password: 'wrong-pass-99' });

    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'passw0rd123' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(JSON.stringify(wrongPassword.body)).toBe(JSON.stringify(unknownEmail.body));
    expect((wrongPassword.body as ApiErrorBody).error.code).toBe('AUTH_INVALID_CREDENTIALS');
  });

  it('blocks an unverified account with 403 AUTH_EMAIL_NOT_VERIFIED', async () => {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Pending', email: 'pending@example.com', password: 'passw0rd123' });
    expect(reg.status).toBe(201);

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'pending@example.com', password: 'passw0rd123' });

    expect(res.status).toBe(403);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_EMAIL_NOT_VERIFIED');
  });

  it('blocks a disabled account with 403 AUTH_ACCOUNT_DISABLED', async () => {
    await registerAndVerify('disabled@example.com');
    await db('users')
      .where({ id: await userIdOf('disabled@example.com') })
      .update({ is_active: false });

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'disabled@example.com', password: 'passw0rd123' });

    expect(res.status).toBe(403);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_ACCOUNT_DISABLED');
  });

  it('rate limits after the 5th failed attempt (429 AUTH_RATE_LIMITED)', async () => {
    await registerAndVerify('spam@example.com');

    for (let i = 0; i < 5; i++) {
      const attempt = await request(app)
        .post('/api/auth/login')
        .send({ email: 'spam@example.com', password: `wrong-pass-${i}` });
      expect(attempt.status).toBe(401);
    }

    const sixth = await request(app)
      .post('/api/auth/login')
      .send({ email: 'spam@example.com', password: 'wrong-pass-5' });

    expect(sixth.status).toBe(429);
    expect((sixth.body as ApiErrorBody).error.code).toBe('AUTH_RATE_LIMITED');
  });

  it('does NOT count successes toward the failure threshold', async () => {
    await registerAndVerify('happy@example.com');

    for (let i = 0; i < 7; i++) {
      const attempt = await request(app)
        .post('/api/auth/login')
        .send({ email: 'happy@example.com', password: 'passw0rd123' });
      expect(attempt.status).toBe(200);
    }
  });

  it('rejects a malformed body with field details (400 VALIDATION_ERROR)', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'not-an-email' });

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field)).toContain('email');
    expect(body.error.details.map((d) => d.field)).toContain('password');
  });
});
