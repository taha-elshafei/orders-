/**
 * Structured JSON logger (T006). Secrets are redacted at the transport level
 * so no password/token value can ever reach a log line (FR-019, SC-006).
 */
import pino, { type Logger } from 'pino';

const REDACTED = '[REDACTED]';

export const logger: Logger = pino({
  level: process.env.NODE_ENV === 'test' ? 'silent' : process.env.LOG_LEVEL ?? 'info',
  redact: {
    paths: [
      'password',
      'passwordHash',
      'password_hash',
      'accessToken',
      'refreshToken',
      'token',
      'authorization',
      'req.headers.authorization',
      'req.body.password',
      'req.body.token',
      'req.body.refreshToken',
      '*.password',
      '*.token',
    ],
    censor: REDACTED,
  },
});

/** Creates a child logger bound to contextual fields (e.g. correlationId). */
export function childLogger(bindings: Record<string, unknown>): Logger {
  return logger.child(bindings);
}

export type { Logger };
