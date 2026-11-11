/**
 * Integration tests: signed-in access-control matrix (US6). TDD: written
 * BEFORE the implementation; must FAIL first. Every protected action must
 * verify the access token AND re-check session/user state from the database
 * before any business logic, per contracts/auth-api.md.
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

async function login(email: string): Promise<TokenPair> {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email, password: 'passw0rd123' });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.text}`);
  const body = res.body as { user: { id: string }; accessToken: string; refreshToken: string };
  return { ...body, userId: body.user.id };
}

describe('GET /api/users/me — access-control matrix', () => {
  it('200 with the caller’s public user for a valid token', async () => {
    await registerAndVerify('me@example.com');
    const tokens = await login('me@example.com');

    const res = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`);

    expect(res.status).toBe(200);
    const body = res.body as {
      user: { id: string; email: string; name: string; role: string; emailVerified: boolean };
    };
    expect(body.user.id).toBe(tokens.userId);
    expect(body.user.email).toBe('me@example.com');
    expect(body.user.emailVerified).toBe(true);
    expect(body.user.role).toBe('customer');
    expect(JSON.stringify(body)).not.toContain('password');
  });

  it('401 AUTH_TOKEN_REQUIRED without the Authorization header', async () => {
    const res = await request(app).get('/api/users/me');

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_TOKEN_REQUIRED');
  });

  it('401 AUTH_TOKEN_REQUIRED for a header without the Bearer scheme', async () => {
    const res = await request(app).get('/api/users/me').set('Authorization', 'Token abc123');

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_TOKEN_REQUIRED');
  });

  it('401 AUTH_TOKEN_INVALID for a garbage bearer token', async () => {
    const res = await request(app)
      .get('/api/users/me')
      .set('Authorization', 'Bearer not-a-real-jwt');

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_TOKEN_INVALID');
  });

  it('401 AUTH_TOKEN_EXPIRED for an expired access token (short TTL config)', async () => {
    // Rebuild the app with a 1-second access-token TTL for this case only.
    app = createOrdersApp(buildTestConfig({ ACCESS_TOKEN_TTL: '1s' }), { db });
    await registerAndVerify('expired@example.com');
    const tokens = await login('expired@example.com');
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    const res = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`);

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_TOKEN_EXPIRED');
  });

  it('401 SESSION_EXPIRED for a valid JWT whose session was revoked (DB re-check)', async () => {
    await registerAndVerify('revoked@example.com');
    const tokens = await login('revoked@example.com');
    await db('sessions').where({ user_id: tokens.userId }).update({
      revoked_at: new Date(),
      revoked_reason: 'reuse',
    });

    const res = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`);

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');
  });

  it('401 SESSION_EXPIRED for a valid JWT whose user was disabled (DB re-check)', async () => {
    await registerAndVerify('disabled@example.com');
    const tokens = await login('disabled@example.com');
    await db('users').where({ id: tokens.userId }).update({ is_active: false });

    const res = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`);

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');
  });
});
