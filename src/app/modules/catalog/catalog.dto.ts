/**
 * Catalog DTO validation + parse helpers (T006) — server-side validation for
 * every query/path parameter (constitution V). Paging values are CLAMPED,
 * never rejected (research R2 / spec edge cases); malformed ids are the only
 * hard 400 (VALIDATION_ERROR per contracts/catalog-api.md).
 */
import { z } from 'zod';
import { validationError } from '../../../lib/error/app-error.js';
import type { ErrorDetail } from '../../../lib/error/app-error.js';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;
export const MAX_SEARCH_LENGTH = 100;

/** Shared UUID shape for path params (keeps zod usage one-pattern). */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const integerQuery = z.coerce.number().int();

/** Coerce a query-string value to an integer, then clamp into [min, max];
 *  non-numeric input falls back (out-of-range values clamp to the edge). */
function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const parsed = integerQuery.safeParse(raw);
  const n = parsed.success ? parsed.data : fallback;
  return Math.min(Math.max(n, min), max);
}

export type PagingParams = { page: number; pageSize: number };

/**
 * `page` (1-based) + `pageSize` from the query string. Both clamp: page < 1 → 1,
 * pageSize outside 1–50 → edge, defaults 1/20, oversized/NaN → defaults.
 */
export function parsePagingQuery(query: Record<string, unknown>): PagingParams {
  return {
    page: clampInt(query.page, 1, Number.MAX_SAFE_INTEGER, 1),
    pageSize: clampInt(query.pageSize, 1, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE),
  };
}

/**
 * Search term from `?q=`: missing/non-string/empty-after-trim = browse-all
 * (undefined); trimmed then clamped to 100 chars — oversized input is
 * clamped, never rejected (spec edge cases).
 */
export function parseSearchTerm(query: Record<string, unknown>): string | undefined {
  const raw = query.q;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, MAX_SEARCH_LENGTH);
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Path-param id: must be a UUID or it is a hard 400 VALIDATION_ERROR
 * (the only rejected shape in this feature).
 */
export function parseIdParam(raw: unknown, kind: 'restaurant' | 'dish'): string {
  const value = typeof raw === 'string' ? raw : '';
  const details: ErrorDetail[] = [
    { field: 'id', message: `${kind} id must be a valid UUID.` },
  ];
  if (!UUID_PATTERN.test(value)) {
    throw validationError(details);
  }
  return value.toLowerCase();
}
