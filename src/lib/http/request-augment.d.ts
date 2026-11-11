import type { Logger } from 'pino';
import type { AuthenticatedUser } from '../auth/guard.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Correlation id echoed from x-correlation-id or generated per request. */
    correlationId: string;
    /** Child logger bound to this request's correlation id. */
    log: Logger;
    /** Verified identity, attached by the requireAuth guard. */
    auth?: AuthenticatedUser;
  }
}
