/**
 * HTTP server factory (T014) — assembles the Express app:
 * JSON parsing → correlation-id middleware → routes → centralized errors.
 * `createApp(config, { db })` is pure composition, so tests (supertest) can
 * boot the exact same app the server runs (Principle VII).
 */
import express, { type Express } from 'express';
import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config/config.js';
import type { Db } from '../db/db.js';
import { pingDb } from '../db/db.js';
import { logger } from '../logger/logger.js';

export type AppDeps = { db: Db };

export function createApp(config: AppConfig, deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // CORS (frontend prerequisite): manual, allow-list based (Principle VIII —
  // no extra packages). For allow-listed origins only, the origin is echoed
  // with `allow-credentials` so the SPA can send the httpOnly refresh cookie.
  // Preflight OPTIONS always short-circuits with 204 (echoing nothing for
  // disallowed origins).
  app.use((req, res, next) => {
    const origin = req.header('origin');
    if (origin !== undefined && config.cors.origins.includes(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-credentials', 'true');
      // JS-visible response headers (S5.4): the SPA reads the correlation id
      // to display a support reference on error states.
      res.setHeader('access-control-expose-headers', 'x-correlation-id');
      res.setHeader('vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader(
        'access-control-allow-methods',
        'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      );
      res.setHeader(
        'access-control-allow-headers',
        // idempotency-key: the SPA sends it on POST /api/orders (FR-011).
        'content-type,authorization,x-correlation-id,idempotency-key',
      );
      res.setHeader('access-control-max-age', '600');
      res.status(204).end();
      return;
    }
    next();
  });

  // Correlation id middleware (Principle IX): pass through or generate,
  // always echoed on the response and bound to the request logger.
  app.use((req, res, next) => {
    const incoming = req.header('x-correlation-id');
    const correlationId =
      incoming && incoming.length >= 8 && incoming.length <= 128 ? incoming : randomUUID();
    req.correlationId = correlationId;
    req.log = logger.child({ correlationId });
    res.setHeader('x-correlation-id', correlationId);
    next();
  });

  // Liveness/readiness (Principle IX): process up AND database reachable.
  app.get('/api/health', async (_req, res) => {
    try {
      await pingDb(deps.db);
      res.status(200).json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'degraded' });
    }
  });

  // Feature modules mount here (users module in T018, more modules later).

  // NOTE: the centralized error middleware is NOT registered here — it must
  // be registered by the composition root AFTER all routers are mounted
  // (Express only matches error handlers that appear AFTER the failing route).

  return app;
}
