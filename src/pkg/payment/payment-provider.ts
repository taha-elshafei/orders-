/**
 * Payment provider port (T007) — the narrow interface the ordering module
 * depends on (constitution II): provider-agnostic hosted-checkout flows.
 * Production wiring uses the Stripe adapter; tests may double THIS interface
 * only — never Stripe internals (research D10).
 */

/** Everything the provider needs to start a hosted checkout. */
export type CheckoutSessionInput = {
  /** Session owner — must match the confirming caller (metadata check, D1). */
  userId: string;
  restaurantId: string;
  /**
   * Delivery snapshot captured at checkout start — rides the provider's
   * session metadata (stateless: no pending-order table, data-model keeps
   * `payment_pending` out until a flow needs it) and comes back on confirm.
   */
  deliveryAddress: string;
  deliveryPhone: string;
  /** Charge amount in integer piastres (EGP subunit — research D2). */
  totalPiastres: number;
  successUrl: string;
  cancelUrl: string;
};

export type CheckoutSession = {
  sessionId: string;
  /** Hosted payment page URL — the web redirects the customer here. */
  url: string;
};

/** Server-side view of a previously created session (retrieve-on-return, D1). */
export type RetrievedSession = {
  /** true only when the provider reports the payment as completed. */
  paid: boolean;
  /** Stable provider reference stored on the order for idempotent confirm. */
  paymentIntentId: string | null;
  /** Session owner + delivery snapshot — the service verifies it matches. */
  metadata: {
    userId: string;
    restaurantId: string;
    deliveryAddress: string;
    deliveryPhone: string;
  };
};

export type PaymentProvider = {
  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession>;
  retrieveSession(sessionId: string): Promise<RetrievedSession>;
};

/**
 * The session id the service asked to retrieve does not exist at the
 * provider (unknown/expired). The ADAPTER throws this; the ordering service
 * maps it to 404 PAYMENT_SESSION_NOT_FOUND. Any OTHER provider failure
 * surfaces as a generic error → 502 PAYMENT_PROVIDER_ERROR.
 */
export class PaymentSessionLookupError extends Error {
  constructor(message = 'Payment session not found at the provider.') {
    super(message);
    this.name = 'PaymentSessionLookupError';
  }
}
