/**
 * Ordering DTO validation (T005) — server-side zod schemas for every ordering
 * body (constitution V), parsed via the shared `parseBody`. Bad shapes are a
 * hard 400 VALIDATION_ERROR with field-level details (contracts/ordering-api.md);
 * valid shapes that miss data/business rules surface as 404/409 module codes.
 * Money is NEVER accepted from the client — totals are recomputed server-side
 * (research D5).
 */
import { z } from 'zod';
import { validationError } from '../../../lib/error/app-error.js';
import type { ErrorDetail } from '../../../lib/error/app-error.js';

export const MIN_QUANTITY = 1;
export const MAX_QUANTITY = 99;
export const MIN_ADDRESS_LENGTH = 5;
export const MAX_ADDRESS_LENGTH = 500;
export const MIN_PHONE_LENGTH = 7;
export const MAX_PHONE_LENGTH = 20;

/** Shared UUID shape (keeps zod usage one-pattern with the catalog module). */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Digits with optional leading +, spaces, dashes, parentheses (FR-008). */
const PHONE_PATTERN = /^[+0-9][0-9\s()-]*$/;

/** POST /api/cart/lines — add dish / adjust on add (FR-002, FR-003). */
export const addLineSchema = z.object({
  dishId: z.string().regex(UUID_PATTERN, 'dishId must be a valid UUID.'),
  quantity: z.number().int().min(MIN_QUANTITY).max(MAX_QUANTITY),
  replaceRestaurant: z.boolean().default(false),
});

/** PATCH /api/cart/lines/:dishId — absolute set, not a delta (FR-005). */
export const setQuantitySchema = z.object({
  quantity: z.number().int().min(MIN_QUANTITY).max(MAX_QUANTITY),
});

/** POST /api/orders — checkout: address + phone + payment method (FR-008/009). */
export const checkoutSchema = z.object({
  deliveryAddress: z.string().trim().min(MIN_ADDRESS_LENGTH).max(MAX_ADDRESS_LENGTH),
  deliveryPhone: z
    .string()
    .trim()
    .min(MIN_PHONE_LENGTH)
    .max(MAX_PHONE_LENGTH)
    .regex(PHONE_PATTERN, 'deliveryPhone must contain only digits, spaces, and + - ( ).'),
  paymentMethod: z.enum(['cash_on_delivery', 'card']),
});

/** POST /api/orders/payment-confirm — the Stripe session id from the return URL. */
export const confirmPaymentSchema = z.object({
  sessionId: z.string().min(1).max(255),
});

export type AddLineInput = z.output<typeof addLineSchema>;
export type SetQuantityInput = z.output<typeof setQuantitySchema>;
export type CheckoutInput = z.output<typeof checkoutSchema>;
export type ConfirmPaymentInput = z.output<typeof confirmPaymentSchema>;

/**
 * Path param: dishId (cart lines) / orderId — must be a UUID or it is a hard
 * 400 VALIDATION_ERROR (same semantics as the catalog module).
 */
export function parseIdParam(raw: unknown, kind: 'dish' | 'order'): string {
  const value = typeof raw === 'string' ? raw : '';
  const details: ErrorDetail[] = [
    { field: 'id', message: `${kind} id must be a valid UUID.` },
  ];
  if (!UUID_PATTERN.test(value)) {
    throw validationError(details);
  }
  return value.toLowerCase();
}

/**
 * Optional client-generated `Idempotency-Key` header (uuid, research D7) —
 * a replay returns the original result instead of creating a duplicate.
 */
export function parseIdempotencyKey(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.trim().length === 0) return undefined;
  const value = raw.trim();
  if (!UUID_PATTERN.test(value)) {
    throw validationError([
      { field: 'Idempotency-Key', message: 'Idempotency-Key must be a valid UUID.' },
    ]);
  }
  return value.toLowerCase();
}
