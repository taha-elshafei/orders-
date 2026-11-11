/**
 * Integration tests: role-based access control (US7). TDD: written BEFORE the
 * implementation; must FAIL first. Authorization is enforced server-side from
 * the verified token's role; unauthenticated requests get 401 BEFORE any
 * permission decision, per contracts/auth-api.md.
 */
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOrdersApp } from '../../src/app/app.js';
import { hashPassword } from '../../src/lib/auth/password.js';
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

async function login(email: string, password: string): Promise<TokenPair> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.text}`);
  const body = res.body as { user: { id: string }; accessToken: string; refreshToken: string };
  return { ...body, userId: body.user.id };
}

/** Inserts an admin user directly (same rules the seed script applies). */
async function createAdmin(email: string): Promise<TokenPair> {
  const id = randomUUID();
  await db('users').insert({
    id,
    name: 'Admin User',
    email: email.toLowerCase(),
    password_hash: await hashPassword('adminPassw0rd1'),
    role: 'admin',
    email_verified_at: new Date(),
  });
  return login(email, 'adminPassw0rd1');
}

describe('GET /api/admin/ping — RBAC', () => {
  it('200 { "pong": true } for an admin-role token', async () => {
    const admin = await createAdmin('admin@example.com');

    const res = await request(app)
      .get('/api/admin/ping')
      .set('Authorization', `Bearer ${admin.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pong: true });
  });

  it('403 AUTH_PERMISSION_DENIED for a customer-role token', async () => {
    await registerAndVerify('customer@example.com');
    const customer = await login('customer@example.com', 'passw0rd123');

    const res = await request(app)
      .get('/api/admin/ping')
      .set('Authorization', `Bearer ${customer.accessToken}`);

    expect(res.status).toBe(403);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_PERMISSION_DENIED');
  });

  it('401 AUTH_TOKEN_REQUIRED without a token (auth before permissions)', async () => {
    const res = await request(app).get('/api/admin/ping');

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_TOKEN_REQUIRED');
  });

  it('401 SESSION_EXPIRED for a revoked session even with an admin token', async () => {
    const admin = await createAdmin('admin2@example.com');
    await db('sessions').where({ user_id: admin.userId }).update({
      revoked_at: new Date(),
      revoked_reason: 'reuse',
    });

    const res = await request(app)
      .get('/api/admin/ping')
      .set('Authorization', `Bearer ${admin.accessToken}`);

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');
  });
});
