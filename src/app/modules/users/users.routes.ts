/**
 * Users module route wiring (T018). Endpoints are added per user story
 * (register T025, verify T030, login T033, refresh T036, reset T039,
 * /users/me T042, /admin/ping T045). The router is mounted at BOTH
 * /api/auth and /api/users by src/app/app.ts.
 */
import { Router } from 'express';
import type { AppConfig } from '../../../lib/config/config.js';
import type { Db } from '../../../lib/db/db.js';
import { UsersRepository } from './users.repository.js';

export type UsersModuleDeps = {
  config: AppConfig;
  db: Db;
};

export function createUsersRouter(deps: UsersModuleDeps): Router {
  const router = Router();
  // Data access is created once here and passed to per-story controllers.
  const _usersRepository = new UsersRepository(deps.db);
  void _usersRepository; // used by story-phase controllers (T025+)

  // Endpoints land here per user story — see tasks.md Phase 3+.

  return router;
}
