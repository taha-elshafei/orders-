/**
 * Typed application errors (T007). Every deliberate failure is an AppError
 * carrying a machine-readable code, an HTTP status, and optional field details.
 * The centralized error middleware (T008) renders these into the uniform
 * envelope from contracts/auth-api.md — raw stacks never reach clients.
 */
export type ErrorDetail = { field: string; message: string };

export class AppError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly details: ErrorDetail[];

  constructor(code: string, httpStatus: number, message: string, details: ErrorDetail[] = []) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

/* ── Core shared codes (contract "Core codes") ─────────────────────────── */

export function validationError(details: ErrorDetail[] = []): AppError {
  return new AppError('VALIDATION_ERROR', 400, 'The submitted data is invalid.', details);
}

export function notFound(resource = 'Resource'): AppError {
  return new AppError('NOT_FOUND', 404, `${resource} not found.`);
}

export function rateLimited(): AppError {
  return new AppError('AUTH_RATE_LIMITED', 429, 'Too many attempts. Please try again later.');
}

export function internalError(message = 'Internal server error.'): AppError {
  return new AppError('INTERNAL_ERROR', 500, message);
}
