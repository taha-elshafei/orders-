/**
 * Integration tests: email verification flows (US2). TDD: written BEFORE the
 * implementation; must FAIL first. Covers the full register→verify→reuse
 * cycle, resend semantics (202 always, no account-existence leak), and the
 * expired-token path (DB fixture), per contracts/auth-api.md.
 */
import type { Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOrdersApp } from '../../src/app/app.js';
import { mailOutbox } from '../../src/pkg/mailer/mailer.js';
import { buildTestConfig, closeDb, createTestDb, truncateAll } from '../helpers/test-env.js';

type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    details: { field: string; message: string }[];
  };
};

let app: Express;
let db: Knex;

beforeAll(async () => {
  const config = buildTestConfig();
  db = await createTestDb(config);
});

beforeEach(async () => {
  // Fresh app per test: resets in-memory state (rate limiter) between cases;
  // truncate resets the database; outbox reset isolates mail assertions.
  app = createOrdersApp(buildTestConfig(), { db });
  await truncateAll(db);
  mailOutbox.length = 0;
});

afterAll(async () => {
  await closeDb(db);
});

/** Extracts the opaque token from a dev-link email in the outbox. */
function tokenFromLink(link: string | undefined): string {
  if (!link) throw new Error('Expected a link in the mail outbox entry.');
  const token = new URL(link).searchParams.get('token');
  if (!token) throw new Error(`Expected a token in link: ${link}`);
  return token;
}

async function registerUser(email: string): Promise<void> {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Abdullah', email, password: 'passw0rd123' });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
}

describe('POST /api/auth/verify-email', () => {
  it('verifies a pending account with the emailed token (200, token consumed, user marked)', async () => {
    await registerUser('verify@example.com');
    const token = tokenFromLink(mailOutbox[0]?.link);

    const res = await request(app).post('/api/auth/verify-email').send({ token });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ verified: true });

    const user = (await db('users').whereRaw('lower(email) = ?', ['verify@example.com']).first()) as
      | { email_verified_at: string | null }
      | undefined;
    expect(user).toBeDefined();
    expect(user?.email_verified_at).not.toBeNull();

    const tokenRow = (await db('auth_tokens')
      .where({ purpose: 'email_verification' })
      .first()) as { used_at: string | null } | undefined;
    expect(tokenRow?.used_at).not.toBeNull();
  });

  it('rejects reusing the same link (400 TOKEN_ALREADY_USED)', async () => {
    await registerUser('reuse@example.com');
    const token = tokenFromLink(mailOutbox[0]?.link);
    await request(app).post('/api/auth/verify-email').send({ token });

    const res = await request(app).post('/api/auth/verify-email').send({ token });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_ALREADY_USED');
  });

  it('rejects an unknown token (400 TOKEN_INVALID_OR_EXPIRED)', async () => {
    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ token: 'not-a-real-token-value' });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('rejects an expired token (400 TOKEN_INVALID_OR_EXPIRED)', async () => {
    await registerUser('expired@example.com');
    await db('auth_tokens').update({
      expires_at: new Date(Date.now() - 3_600_000), // 1h in the past
    });
    const token = tokenFromLink(mailOutbox[0]?.link);

    const res = await request(app).post('/api/auth/verify-email').send({ token });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('rejects a malformed body with field details (400 VALIDATION_ERROR)', async () => {
    const res = await request(app).post('/api/auth/verify-email').send({});

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field)).toContain('token');
  });
});

describe('POST /api/auth/resend-verification', () => {
  it('sends a NEW link for a pending account and invalidates the previous one', async () => {
    await registerUser('resend@example.com');
    const oldToken = tokenFromLink(mailOutbox[0]?.link);

    const res = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'resend@example.com' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ sent: true });
    expect(mailOutbox.length).toBe(2);

    // The new token works...
    const newToken = tokenFromLink(mailOutbox[1]?.link);
    const verify = await request(app).post('/api/auth/verify-email').send({ token: newToken });
    expect(verify.status).toBe(200);

    // ...and the superseded one is dead (issue() invalidates prior tokens).
    const oldRes = await request(app).post('/api/auth/verify-email').send({ token: oldToken });
    expect(oldRes.status).toBe(400);
    expect((oldRes.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('always answers 202 for an unknown email without sending anything (no leak)', async () => {
    const res = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'ghost@example.com' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ sent: true });
    expect(mailOutbox.length).toBe(0);
  });

  it('answers 202 for an already-verified account without a new email', async () => {
    await registerUser('verified@example.com');
    const token = tokenFromLink(mailOutbox[0]?.link);
    await request(app).post('/api/auth/verify-email').send({ token });
    mailOutbox.length = 0;

    const res = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'verified@example.com' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ sent: true });
    expect(mailOutbox.length).toBe(0); // "already verified" semantics: no email
  });

  it('rejects a malformed body with field details (400 VALIDATION_ERROR)', async () => {
    const res = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'not-an-email' });

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field)).toContain('email');
  });
});
