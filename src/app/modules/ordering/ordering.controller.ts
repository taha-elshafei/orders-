/**
 * Ordering module HTTP controllers (T014 US1) — thin boundary: parse/validate
 * the request (Principle V), call the service, shape the response exactly as
 * contracts/ordering-api.md dictates. EVERY endpoint requires a signed-in
 * customer (requireAuthGuard stacked in routes) — the defensive auth re-check
 * mirrors the users module's controller style.
 */
import type { Request, Response } from 'express';
import { tokenRequired } from '../../../lib/auth/guard.js';
import { parseBody } from '../../../lib/validation/validate.js';
import { parsePagingQuery } from '../catalog/catalog.dto.js';
import {
  addLineSchema,
  checkoutSchema,
  confirmPaymentSchema,
  parseIdempotencyKey,
  parseIdParam,
  setQuantitySchema,
} from './ordering.dto.js';
import type { OrderingService } from './ordering.service.js';

export type OrderingControllerDeps = {
  orderingService: OrderingService;
};

export class OrderingController {
  constructor(private readonly deps: OrderingControllerDeps) {}

  /** GET /api/cart → 200 { cart } (an empty cart is a valid state, FR-004) */
  getCart = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const result = await this.deps.orderingService.getCart(auth.userId);
    res.status(200).json(result);
  };

  /** POST /api/cart/lines → 200 { cart } | 400 | 404 | 409 */
  addLine = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const input = parseBody(addLineSchema, req.body);
    const result = await this.deps.orderingService.addToCart(auth.userId, input);
    req.log.info({ userId: auth.userId, dishId: input.dishId }, 'cart.line_added');
    res.status(200).json(result);
  };

  /** PATCH /api/cart/lines/:dishId → 200 { cart } | 400 | 404 */
  setLineQuantity = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const dishId = parseIdParam(req.params.dishId, 'dish');
    const input = parseBody(setQuantitySchema, req.body);
    const result = await this.deps.orderingService.setQuantity(auth.userId, dishId, input);
    req.log.info({ userId: auth.userId, dishId }, 'cart.quantity_set');
    res.status(200).json(result);
  };

  /** DELETE /api/cart/lines/:dishId → 200 { cart } | 400 | 404 */
  removeLine = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const dishId = parseIdParam(req.params.dishId, 'dish');
    const result = await this.deps.orderingService.removeLine(auth.userId, dishId);
    req.log.info({ userId: auth.userId, dishId }, 'cart.line_removed');
    res.status(200).json(result);
  };

  /** DELETE /api/cart → 200 { cart: empty summary } */
  clearCart = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const result = await this.deps.orderingService.clearCart(auth.userId);
    req.log.info({ userId: auth.userId }, 'cart.cleared');
    res.status(200).json(result);
  };

  // ── US3 (T028): checkout ───────────────────────────────────────────────

  /**
   * POST /api/orders → 201 { order } fresh COD | 200 { order } replay |
   * 202 { checkout } card session (FR-015) | 400/409/502. The service's
   * discriminated result picks the status code.
   */
  placeOrder = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const input = parseBody(checkoutSchema, req.body);
    const idempotencyKey = parseIdempotencyKey(req.headers['idempotency-key']);
    const result = await this.deps.orderingService.checkout(auth.userId, input, idempotencyKey);

    if (result.kind === 'checkout') {
      req.log.info(
        { userId: auth.userId, sessionId: result.checkout.sessionId },
        'order.checkout_session_started',
      );
      res.status(202).json({ checkout: result.checkout });
      return;
    }
    if (result.replay) {
      req.log.info({ userId: auth.userId, orderId: result.order.id }, 'order.replayed');
      res.status(200).json({ order: result.order });
      return;
    }
    req.log.info(
      { userId: auth.userId, orderId: result.order.id, reference: result.order.reference },
      'order.placed',
    );
    res.status(201).json({ order: result.order });
  };

  /** POST /api/orders/payment-confirm → 201 { order } | 200 replay | 402/404/502 */
  confirmPayment = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const input = parseBody(confirmPaymentSchema, req.body);
    const result = await this.deps.orderingService.confirmPayment(auth.userId, input);

    if (result.replay) {
      req.log.info(
        { userId: auth.userId, orderId: result.order.id },
        'order.payment_confirm_replayed',
      );
      res.status(200).json({ order: result.order });
      return;
    }
    req.log.info(
      { userId: auth.userId, orderId: result.order.id, reference: result.order.reference },
      'order.payment_confirmed',
    );
    res.status(201).json({ order: result.order });
  };

  // ── US4 (T033): order history ──────────────────────────────────────────

  /** GET /api/orders → 200 { orders, page, pageSize, total } (own orders only) */
  listOrders = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const paging = parsePagingQuery(req.query);
    const result = await this.deps.orderingService.listMyOrders(auth.userId, paging);
    res.status(200).json(result);
  };

  /** GET /api/orders/:id → 200 { order } | 400 | 404 (foreign ids included) */
  getOrder = async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    if (!auth) throw tokenRequired();
    const orderId = parseIdParam(req.params.id, 'order');
    const result = await this.deps.orderingService.getMyOrder(auth.userId, orderId);
    res.status(200).json(result);
  };
}
