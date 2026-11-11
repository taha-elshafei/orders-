/**
 * Integration tests: refresh-token rotation flows (US4). TDD: written BEFORE
 * the implementation; must FAIL first. Covers rotation (old dead, new works,
 * same family), replay detection (family-wide revocation), expired/unknown
 * tokens, and rotation bookkeeping, per contracts/auth-api.md.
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

type SessionRow = {
  id: string;
  family_id: string;
  refresh_token_hash: string;
  revoked_reason: string | null;
  revoked_at: string | null;
  expires_at: string;
};

async function sessionsOf(userId: string): Promise<SessionRow[]> {
  return (await db('sessions').where({ user_id: userId }).select('*')) as SessionRow[];
}

describe('POST /api/auth/refresh', () => {
  it('rotates: 200 with a NEW pair, old refresh dead, same family, new sid', async () => {
    await registerAndVerify('rotate@example.com');
    const first = await login('rotate@example.com');

    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: first.refreshToken });

    expect(res.status).toBe(200);
    const second = res.body as { accessToken: string; refreshToken: string };
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.refreshToken.length).toBeGreaterThan(20);

    // Two rows now — the previous one rotated (revoked), the new one active,
    // both in the SAME rotation family.
    const rows = await sessionsOf(first.userId);
    expect(rows.length).toBe(2);
    expect(new Set(rows.map((r) => r.family_id)).size).toBe(1);
    const rotated = rows.find((r) => r.revoked_reason === 'rotated');
    const active = rows.find((r) => r.revoked_at === null);
    expect(rotated?.refresh_token_hash).toBe(hashToken(first.refreshToken));
    expect(active?.refresh_token_hash).toBe(hashToken(second.refreshToken));
    expect(active?.expires_at).toBeTruthy();

    // The new access token carries the NEW session id.
    const claims = decodeJwt(second.accessToken);
    expect(claims.sub).toBe(first.userId);
    expect(claims.sid).toBe(active?.id);

    // And the NEW refresh token works for the next rotation.
    const again = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: second.refreshToken });
    expect(again.status).toBe(200);
  });

  it('detects replay: old token → 401 SESSION_REUSE_DETECTED and the NEW token dies too', async () => {
    await registerAndVerify('replay@example.com');
    const first = await login('replay@example.com');

    const rotate = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: first.refreshToken });
    expect(rotate.status).toBe(200);
    const second = rotate.body as { refreshToken: string };

    // Presenting the ALREADY-ROTATED token again is theft evidence:
    const replay = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: first.refreshToken });
    expect(replay.status).toBe(401);
    expect((replay.body as ApiErrorBody).error.code).toBe('SESSION_REUSE_DETECTED');

    // ...and the ENTIRE family is revoked: the not-yet-used NEW token is dead.
    const swept = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: second.refreshToken });
    expect(swept.status).toBe(401);
    expect((swept.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');

    // Every session row of the family is revoked ('rotated' + 'reuse').
    const rows = await sessionsOf(first.userId);
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.revoked_at !== null)).toBe(true);
    expect(rows.map((r) => r.revoked_reason).sort()).toEqual(['reuse', 'rotated']);
  });

  it('rejects an expired refresh token (401 SESSION_EXPIRED)', async () => {
    await registerAndVerify('expired@example.com');
    const first = await login('expired@example.com');
    await db('sessions').where({ user_id: first.userId }).update({
      expires_at: new Date(Date.now() - 1_000),
    });

    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: first.refreshToken });

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');
  });

  it('rejects an unknown refresh token (401 SESSION_EXPIRED)', async () => {
    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: 'totally-unknown-opaque-token' });

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('SESSION_EXPIRED');
  });

  it('rejects a malformed body with field details (400 VALIDATION_ERROR)', async () => {
    // NOTE: an EMPTY body is no longer malformed — it means "cookie
    // transport" (→ 401 SESSION_EXPIRED). A malformed body is a present but
    // invalid refreshToken field.
    const res = await request(app).post('/api/auth/refresh').send({ refreshToken: '' });

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field)).toContain('refreshToken');
  });
});
