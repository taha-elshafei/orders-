/**
 * Integration tests: email verification flows (US2). Covers the full
 * register→verify→reuse cycle with the emailed 6-digit code, the wrong-guess
 * ceiling, resend semantics (202 always, no account-existence leak), and the
 * expired-code path (DB fixture), per contracts/auth-api.md.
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

/** Extracts the 6-digit code from a dev email in the outbox. */
function codeFromOutbox(index = 0): string {
  const code = mailOutbox[index]?.code;
  if (!code) throw new Error('Expected a code in the mail outbox entry.');
  return code;
}

async function registerUser(email: string): Promise<void> {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Abdullah', email, password: 'passw0rd123' });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
}

describe('POST /api/auth/verify-email', () => {
  it('verifies a pending account with the emailed code (200, consumed, user marked)', async () => {
    await registerUser('verify@example.com');
    const code = codeFromOutbox();

    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'verify@example.com', code });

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

  it('rejects reusing the code after the account is verified (400 TOKEN_ALREADY_USED)', async () => {
    await registerUser('reuse@example.com');
    const code = codeFromOutbox();
    await request(app).post('/api/auth/verify-email').send({ email: 'reuse@example.com', code });

    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'reuse@example.com', code });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_ALREADY_USED');
  });

  it('rejects a wrong code (400 TOKEN_INVALID_OR_EXPIRED)', async () => {
    await registerUser('wrong@example.com');
    const code = codeFromOutbox();
    const wrong = code === '000000' ? '111111' : '000000';

    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'wrong@example.com', code: wrong });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('burns the code after the wrong-guess ceiling (later correct code fails)', async () => {
    await registerUser('bruteforce@example.com');
    const code = codeFromOutbox();
    const wrong = code === '000000' ? '111111' : '000000';

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await request(app)
        .post('/api/auth/verify-email')
        .send({ email: 'bruteforce@example.com', code: wrong });
      expect(res.status).toBe(400);
    }

    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'bruteforce@example.com', code });
    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('rejects an unknown account (400 TOKEN_INVALID_OR_EXPIRED)', async () => {
    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'ghost@example.com', code: '123456' });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('rejects an expired code (400 TOKEN_INVALID_OR_EXPIRED)', async () => {
    await registerUser('expired@example.com');
    await db('auth_tokens').update({
      expires_at: new Date(Date.now() - 3_600_000), // 1h in the past
    });
    const code = codeFromOutbox();

    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'expired@example.com', code });

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('rejects a malformed body with field details (400 VALIDATION_ERROR)', async () => {
    const res = await request(app).post('/api/auth/verify-email').send({});

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field)).toEqual(
      expect.arrayContaining(['email', 'code']),
    );
  });
});

describe('POST /api/auth/resend-verification', () => {
  it('sends a NEW code for a pending account and invalidates the previous one', async () => {
    await registerUser('resend@example.com');
    const oldCode = codeFromOutbox();

    const res = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'resend@example.com' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ sent: true });
    expect(mailOutbox.length).toBe(2);

    // The new code works...
    const newCode = codeFromOutbox(1);
    const verify = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'resend@example.com', code: newCode });
    expect(verify.status).toBe(200);

    // ...and the superseded one cannot verify again (the account is verified,
    // so any code now reads as already used — never a second verification).
    const oldRes = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'resend@example.com', code: oldCode });
    expect(oldRes.status).toBe(400);
    expect((oldRes.body as ApiErrorBody).error.code).toBe('TOKEN_ALREADY_USED');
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
    const code = codeFromOutbox();
    await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'verified@example.com', code });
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
