/**
 * Admin bootstrap (T044) — the ONLY administrative path: upserts one admin
 * user from ADMIN_EMAIL / ADMIN_PASSWORD env (hashed password, verified,
 * active). Run via `npm run seed:admin`. Existing admins with the same email
 * get their password/role/verification refreshed; other users are untouched.
 */
import { randomUUID } from 'node:crypto';
import { config } from '../src/lib/config/config.js';
import { closeDb, createDb } from '../src/lib/db/db.js';
import { hashPassword } from '../src/lib/auth/password.js';
import { logger } from '../src/lib/logger/logger.js';

async function seedAdmin(): Promise<void> {
  const { email, password } = config.admin;
  if (!email || !password) {
    logger.error('ADMIN_EMAIL and ADMIN_PASSWORD must both be set to seed an admin.');
    process.exitCode = 1;
    return;
  }

  const db = createDb(config);
  try {
    const passwordHash = await hashPassword(password);
    const now = db.fn.now();
    const updated = await db('users')
      .whereRaw('lower(email) = ?', [email.toLowerCase()])
      .update({
        password_hash: passwordHash,
        role: 'admin',
        email_verified_at: now,
        is_active: true,
        updated_at: now,
      });

    if (updated === 0) {
      await db('users').insert({
        id: randomUUID(),
        name: 'Administrator',
        email: email.toLowerCase(),
        password_hash: passwordHash,
        role: 'admin',
        email_verified_at: now,
      });
      logger.info({ email }, 'admin_seeded_created');
    } else {
      logger.info({ email }, 'admin_seeded_updated');
    }
  } finally {
    await closeDb(db);
  }
}

await seedAdmin();
