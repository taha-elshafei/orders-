/**
 * Migration CLI runner (T009) — `npm run migrate` / `npm run migrate:rollback`.
 * Runs against the configured database from .env; uses the tsx loader so the
 * TypeScript migration files in migrations/ are imported directly.
 */
import { config } from '../config/config.js';
import { closeDb, createDb, runMigrations } from './db.js';

const command = process.argv[2] ?? 'latest';

const db = createDb(config);
try {
  if (command === 'latest') {
    await runMigrations(db);
    console.log('Migrations applied.');
  } else if (command === 'rollback') {
    await db.migrate.rollback({ directory: 'migrations' });
    console.log('Migration rolled back.');
  } else {
    console.error(`Unknown migrate command: ${command} (use: latest | rollback)`);
    process.exitCode = 1;
  }
} finally {
  await closeDb(db);
}
