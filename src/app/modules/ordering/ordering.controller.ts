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
import { addLineSchema, parseIdParam, setQuantitySchema } from './ordering.dto.js';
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
}
