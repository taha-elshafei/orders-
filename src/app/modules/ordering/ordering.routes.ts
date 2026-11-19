/**
 * Ordering module route wiring (T014 US1) + endpoint composition. Controllers
 * are thin; this is the module's composition root: repository → service →
 * controller → routes. Mounted at /api by src/app/app.ts. EVERY route sits
 * behind requireAuth — no anonymous cart access (FR-001).
 */
import { Router } from 'express';
import { CatalogPublicService } from '../catalog/catalog-public.service.js';
import { createRequireAuthGuard } from '../users/users.routes.js';
import { createStripeProvider } from '../../../pkg/payment/stripe-provider.js';
import type { AppConfig } from '../../../lib/config/config.js';
import type { Db } from '../../../lib/db/db.js';
import { OrderingController } from './ordering.controller.js';
import { OrderingRepository } from './ordering.repository.js';
import { OrderingService } from './ordering.service.js';

export type OrderingModuleDeps = {
  config: AppConfig;
  db: Db;
};

export function createOrderingRouter(deps: OrderingModuleDeps): Router {
  const router = Router();

  // Module composition (single place — Principle I). Menu data crosses ONLY
  // through the catalog public service (constitution I, research D8). The
  // payment provider is REAL Stripe when a test-mode key is configured and
  // null otherwise — card checkout then degrades to a structured 502.
  const orderingRepository = new OrderingRepository(deps.db);
  const catalogPublicService = new CatalogPublicService(deps.db);
  const paymentProvider = deps.config.payment.stripeSecretKey
    ? createStripeProvider(deps.config.payment.stripeSecretKey)
    : null;
  const orderingService = new OrderingService({
    orderingRepository,
    catalogPublicService,
    paymentProvider,
    webBaseUrl: deps.config.webBaseUrl,
  });
  const orderingController = new OrderingController({ orderingService });

  // Session-backed JWT guard — the users module's public auth surface.
  const requireAuthGuard = createRequireAuthGuard(deps);

  // US1: the cart (signed-in customers and admins alike may hold one)
  router.get('/cart', requireAuthGuard, orderingController.getCart);
  router.post('/cart/lines', requireAuthGuard, orderingController.addLine);
  router.patch('/cart/lines/:dishId', requireAuthGuard, orderingController.setLineQuantity);
  router.delete('/cart/lines/:dishId', requireAuthGuard, orderingController.removeLine);
  router.delete('/cart', requireAuthGuard, orderingController.clearCart);

  // US3: checkout + payment confirmation (T028).
  router.post('/orders', requireAuthGuard, orderingController.placeOrder);
  router.post('/orders/payment-confirm', requireAuthGuard, orderingController.confirmPayment);

  // US4: the caller's order history (T033).
  router.get('/orders', requireAuthGuard, orderingController.listOrders);
  router.get('/orders/:id', requireAuthGuard, orderingController.getOrder);

  return router;
}
