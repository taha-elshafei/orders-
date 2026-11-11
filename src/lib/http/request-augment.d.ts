import type { Logger } from 'pino';

declare module 'express-serve-static-core' {
  interface Request {
    /** Correlation id echoed from x-correlation-id or generated per request. */
    correlationId: string;
    /** Child logger bound to this request's correlation id. */
    log: Logger;
  }
}
