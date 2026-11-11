/**
 * Server bootstrap (T018): load validated config, open the database, start
 * listening, and shut down gracefully on SIGINT/SIGTERM.
 */
import { config } from '../lib/config/config.js';
import { closeDb, createDb } from '../lib/db/db.js';
import { logger } from '../lib/logger/logger.js';
import { createOrdersApp } from './app.js';

const db = createDb(config);
const app = createOrdersApp(config, { db });

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.env }, 'server_started');
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'server_shutting_down');
  server.close();
  await closeDb(db);
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
