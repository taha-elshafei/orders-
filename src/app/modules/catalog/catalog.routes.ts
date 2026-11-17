/**
 * Catalog module route wiring (T012) + endpoint composition. Controllers are
 * thin; this is the module's composition root: repository → service →
 * controller → routes. Mounted at /api by src/app/app.ts. All routes are
 * PUBLIC read-only browsing (FR-003) — no guards, no rate limiting beyond the
 * app-level defaults.
 */
import { Router } from 'express';
import type { Db } from '../../../lib/db/db.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogRepository } from './catalog.repository.js';
import { CatalogService } from './catalog.service.js';

export type CatalogModuleDeps = {
  db: Db;
};

export function createCatalogRouter(deps: CatalogModuleDeps): Router {
  const router = Router();

  // Module composition (single place — Principle I).
  const catalogRepository = new CatalogRepository(deps.db);
  const catalogService = new CatalogService({ catalogRepository });
  const catalogController = new CatalogController({ catalogService });

  // US1: GET /api/restaurants (public — anonymous browsing, FR-003)
  router.get('/restaurants', catalogController.listRestaurants);

  // US2: GET /api/restaurants/:id + /menu (public; NOTE the /menu route is
  // registered before /:id so Express matches the static segment first)
  router.get('/restaurants/:id/menu', catalogController.getRestaurantMenu);
  router.get('/restaurants/:id', catalogController.getRestaurant);

  // US3: GET /api/search?q= (public — empty q = browse-all, never 404s)
  router.get('/search', catalogController.searchRestaurants);

  // US4 (T032): GET /api/dishes/:id (public — dish details + parent restaurant)
  router.get('/dishes/:id', catalogController.getDish);

  return router;
}
