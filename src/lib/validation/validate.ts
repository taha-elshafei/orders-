/**
 * Boundary validation helper (T013). The ONLY way request bodies reach
 * services: zod parse → typed value, or a 400 VALIDATION_ERROR with
 * field-level details (Principle V — server-side only validation).
 */
import type { ZodType } from 'zod';
import { validationError, type ErrorDetail } from '../error/app-error.js';

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const details: ErrorDetail[] = result.error.issues.map((issue) => ({
      field: issue.path.length > 0 ? issue.path.join('.') : 'body',
      message: issue.message,
    }));
    throw validationError(details);
  }
  return result.data;
}
