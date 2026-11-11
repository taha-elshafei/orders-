/**
 * Centralized error middleware (T008) — the ONLY place errors are rendered.
 * AppError → uniform envelope with its own status/code/details.
 * JSON body-parse failures → 400 VALIDATION_ERROR.
 * Anything unknown → logged with stack, client gets a bare 500 envelope.
 */
import type { NextFunction, Request, Response } from 'express';
import { AppError, internalError, validationError } from '../error/app-error.js';
import { logger } from '../logger/logger.js';

export function errorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  void next; // Express identifies error middleware by arity (4 args)

  if (err instanceof AppError) {
    res.status(err.httpStatus).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
      },
    });
    return;
  }

  // Malformed JSON bodies from express.json()
  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: string }).type === 'entity.parse.failed'
  ) {
    const appErr = validationError([{ field: 'body', message: 'Malformed JSON body.' }]);
    res.status(appErr.httpStatus).json({
      error: { code: appErr.code, message: appErr.message, details: appErr.details },
    });
    return;
  }

  // Unknown/unexpected failure — full context to logs, nothing to the client.
  const correlationId = req.correlationId;
  logger.error({ err, correlationId, path: req.path }, 'unhandled_error');
  const appErr = internalError();
  res.status(appErr.httpStatus).json({
    error: { code: appErr.code, message: appErr.message, details: [] },
  });
}
