/**
 * Integration tests: POST /api/auth/register (US1). TDD: written BEFORE the
 * implementation; must FAIL first. Runs against the real Express app and the
 * real orders_test database (supertest), per contracts/auth-api.md.
 */
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createOrdersApp } from '../../src/app/app.js';
import { mailOutbox } from '../../src/pkg/mailer/mailer.js';
import { closeDb, createTestDb, buildTestConfig, truncateAll } from '../helpers/test-env.js';

type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    details: { field: string; message: string }[];
  };
};
type RegisterSuccessBody = {
  user: { id: string; email: string; role: string; emailVerified: boolean };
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

describe('POST /api/auth/register', () => {
  it('creates a pending-verification customer and returns a public user', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Abdullah', email: 'abdullah@example.com', password: 'passw0rd123' });

    expect(res.status).toBe(201);
    const body = res.body as RegisterSuccessBody;
    expect(body.user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.user.email).toBe('abdullah@example.com');
    expect(body.user.role).toBe('customer');
    expect(body.user.emailVerified).toBe(false);
    // The raw password or its hash must never appear in the response.
    expect(JSON.stringify(body)).not.toContain('passw0rd123');
    expect(JSON.stringify(body)).not.toContain('password_hash');
    // A verification email was sent (console transport records it in the outbox).
    expect(mailOutbox.length).toBe(1);
    expect(mailOutbox[0]?.subject).toMatch(/verification code/i);
    expect(mailOutbox[0]?.code).toMatch(/^[0-9]{6}$/);
  });

  it('rejects a duplicate email case-insensitively', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ name: 'First', email: 'dup@example.com', password: 'passw0rd123' });

    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Second', email: 'DUP@EXAMPLE.COM', password: 'passw0rd123' });

    expect(res.status).toBe(409);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('AUTH_EMAIL_ALREADY_USED');
  });

  it('rejects invalid input with field details (server-side validation)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: '', email: 'not-an-email', password: 'weak' });

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    const fields = body.error.details.map((d) => d.field);
    expect(fields).toContain('name');
    expect(fields).toContain('email');
    expect(fields).toContain('password');
  });

  it('rejects a weak password with policy guidance', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Abdullah', email: 'weak@example.com', password: '12345678' });

    expect(res.status).toBe(400);
    const body = res.body as ApiErrorBody;
    const messages = body.error.details.map((d) => d.message);
    expect(messages.some((m) => m.includes('letter'))).toBe(true);
  });

  it('echoes a correlation id on every response', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Corr', email: 'corr@example.com', password: 'passw0rd123' });

    expect(res.headers['x-correlation-id']).toBeTruthy();
  });
});
