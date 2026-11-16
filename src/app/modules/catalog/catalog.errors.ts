/**
 * Catalog module error codes (T005) — typed AppError factories matching
 * contracts/catalog-api.md exactly. Rendered by the centralized error
 * middleware envelope (constitution VI).
 */
import { AppError } from '../../../lib/error/app-error.js';

/** Unknown id, or known id that is inactive (spec edge case). */
export function restaurantNotFound(): AppError {
  return new AppError('RESTAURANT_NOT_FOUND', 404, 'Restaurant not found.');
}

/** Unknown dish id, or dish whose restaurant is inactive (FR-002). */
export function dishNotFound(): AppError {
  return new AppError('DISH_NOT_FOUND', 404, 'Dish not found.');
}
