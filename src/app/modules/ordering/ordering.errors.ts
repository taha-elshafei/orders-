/**
 * Ordering module error codes (T004) — typed AppError factories matching
 * contracts/ordering-api.md exactly. Rendered by the centralized error
 * middleware envelope (constitution VI).
 */
import { AppError } from '../../../lib/error/app-error.js';
import type { ErrorDetail } from '../../../lib/error/app-error.js';

/** Adding a dish from another restaurant without replaceRestaurant (FR-003). */
export function cartRestaurantConflict(currentRestaurantName: string): AppError {
  return new AppError(
    'CART_RESTAURANT_CONFLICT',
    409,
    'Your cart has dishes from another restaurant.',
    [{ field: 'dishId', message: `Cart currently holds dishes from ${currentRestaurantName}.` }],
  );
}

/** Unknown dish id, or dish whose restaurant is inactive (contract: same
 * semantics as the catalog module's DISH_NOT_FOUND — shared wire code). */
export function dishNotFound(): AppError {
  return new AppError('DISH_NOT_FOUND', 404, 'Dish not found.');
}

/** Adding an unavailable dish; checkout with unavailable/removed lines (FR-007). */
export function dishUnavailable(details: ErrorDetail[] = []): AppError {
  return new AppError('DISH_UNAVAILABLE', 409, 'That dish is currently unavailable.', details);
}

/** Patch/delete of a dish not in the caller's cart. */
export function cartLineNotFound(): AppError {
  return new AppError('CART_LINE_NOT_FOUND', 404, 'That dish is not in your cart.');
}

/** Checkout with no lines (friendly state, never a raw error). */
export function emptyCart(): AppError {
  return new AppError('EMPTY_CART', 409, 'Your cart is empty. Add some dishes first.');
}

/** Checkout (or add) blocked — restaurant no longer active. */
export function restaurantDeactivated(): AppError {
  return new AppError(
    'RESTAURANT_DEACTIVATED',
    409,
    'This restaurant is no longer taking orders.',
  );
}

/** Unknown order id or another customer's order (no existence leak). */
export function orderNotFound(): AppError {
  return new AppError('ORDER_NOT_FOUND', 404, 'Order not found.');
}

/** Confirm with an unknown/expired Stripe session id. */
export function paymentSessionNotFound(): AppError {
  return new AppError('PAYMENT_SESSION_NOT_FOUND', 404, 'Payment session not found.');
}

/** Confirm on a session Stripe does not report as paid (cart preserved). */
export function paymentNotCompleted(): AppError {
  return new AppError('PAYMENT_NOT_COMPLETED', 402, 'Payment has not been completed yet.');
}

/** Stripe call failed (logged with correlation id; user asked to retry). */
export function paymentProviderError(
  message = 'Payment provider is unavailable. Please try again.',
): AppError {
  return new AppError('PAYMENT_PROVIDER_ERROR', 502, message);
}
