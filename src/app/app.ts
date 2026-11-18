/**
 * Application composition root (T014/T018): builds the HTTP app with the
 * users module mounted. This is the ONLY place modules are wired together.
 */
import type { Express } from 'express';
import type { AppConfig } from '../lib/config/config.js';
import type { Db } from '../lib/db/db.js';
import { errorMiddleware } from '../lib/http/error-middleware.js';
import { createApp } from '../lib/http/server.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { createCatalogRouter } from './modules/catalog/catalog.routes.js';
import { createOrderingRouter } from './modules/ordering/ordering.routes.js';

export function createOrdersApp(config: AppConfig, deps: { db: Db }): Express {
  const app = createApp(config, deps);
  const usersRouter = createUsersRouter({ config, db: deps.db });
  app.use('/api/auth', usersRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/admin', usersRouter);
  // Public catalog browsing (001-catalog-browsing) — mounted under /api.
  app.use('/api', createCatalogRouter({ db: deps.db }));
  // Customer cart + ordering (003-cart-ordering) — mounted under /api.
  app.use('/api', createOrderingRouter({ config, db: deps.db }));
  // Error middleware LAST — after every router mount (Express error matching).
  app.use(errorMiddleware);
  return app;
}
