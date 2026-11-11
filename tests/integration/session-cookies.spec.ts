/**
 * Integration tests: cookie-based session transport + CORS + logout (the
 * frontend's prerequisites). TDD: written BEFORE the implementation; must
 * FAIL first. The refresh token ALSO travels as an httpOnly cookie (XSS-safe)
 * while the JSON body keeps working for non-browser clients.
 */
import type { Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOrdersApp } from '../../src/app/app.js';
import { REFRESH_COOKIE } from '../../src/lib/http/cookies.js';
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

function refreshCookies(res: request.Response): string[] {
  const raw = res.headers['set-cookie'] as string | string[] | undefined;
  const list: string[] = Array.isArray(raw) ? [...raw] : raw !== undefined ? [raw] : [];
  return list.filter((c) => c.startsWith(`${REFRESH_COOKIE}=`));
}

describe('refresh-token cookie transport', () => {
  it('login sets an httpOnly SameSite cookie holding the same refresh token', async () => {
    await registerAndVerify('cookie@example.com');

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'cookie@example.com', password: 'passw0rd123' });

    expect(res.status).toBe(200);
    const cookies = refreshCookies(res);
    expect(cookies.length).toBe(1);
    expect(cookies[0]).toContain('HttpOnly');
    expect(cookies[0]).toContain('SameSite=Strict');
    expect(cookies[0]).toContain('Path=/api/auth');
    expect(cookies[0]).toContain((res.body as { refreshToken: string }).refreshToken);
  });

  it('refresh works from the cookie alone (no body) and rotates the cookie', async () => {
    await registerAndVerify('cookierefresh@example.com');
    const first = await login('cookierefresh@example.com');

    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE}=${first.refreshToken}`)
      .send({});

    expect(res.status).toBe(200);
    const newToken = (res.body as { refreshToken?: string }).refreshToken;
    expect(typeof newToken).toBe('string');
    expect(newToken).not.toBe(first.refreshToken);

    const cookies = refreshCookies(res);
    expect(cookies.length).toBe(1);
    expect(cookies[0]).toContain(newToken!);

    // The rotated cookie keeps working; the old one is now a replay.
    const again = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE}=${newToken}`)
      .send({});
    expect(again.status).toBe(200);
  });

  it('refresh without cookie AND without body → 401 SESSION_EXPIRED', async () => {
    const res = await request(app).post('/api/auth/refresh').send({});

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');
  });
});

describe('POST /api/auth/logout', () => {
  it('revokes the CURRENT session, clears the cookie, and kills the access token', async () => {
    await registerAndVerify('bye@example.com');
    const tokens = await login('bye@example.com');

    const res = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({});

    expect(res.status).toBe(204);
    const cookies = refreshCookies(res);
    expect(cookies.length).toBe(1);
    expect(cookies[0]).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/);

    // DB proof: the only session of this single-session user is revoked with
    // the logout reason.
    const rows = (await db('sessions').select('*')) as { revoked_reason: string | null }[];
    expect(rows.length).toBe(1);
    expect(rows[0]?.revoked_reason).toBe('logout');

    // The access token no longer passes the guard (session re-check).
    const me = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`);
    expect(me.status).toBe(401);
    expect((me.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');
  });

  it('401 AUTH_TOKEN_REQUIRED without a token (guard applies)', async () => {
    const res = await request(app).post('/api/auth/logout').send({});

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_TOKEN_REQUIRED');
  });
});

describe('CORS', () => {
  const allowedOrigin = 'http://localhost:5173';

  it('answers preflight for an allowed origin with credentials', async () => {
    const res = await request(app)
      .options('/api/auth/login')
      .set('Origin', allowedOrigin)
      .set('Access-Control-Request-Method', 'POST');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('never echoes a disallowed origin', async () => {
    const res = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('sets allow-origin on real responses for allowed origins', async () => {
    const res = await request(app).get('/api/health').set('Origin', allowedOrigin);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(allowedOrigin);
  });
});
