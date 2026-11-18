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
  /** Session owner — the service verifies it matches the caller. */
  metadata: { userId: string; restaurantId: string };
};

export type PaymentProvider = {
  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession>;
  retrieveSession(sessionId: string): Promise<RetrievedSession>;
};
