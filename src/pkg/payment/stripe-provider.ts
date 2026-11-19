/**
 * Stripe payment adapter (T007) — real Stripe Checkout Session API in TEST
 * mode only (constitution III). Currency is EGP and the amount is the cart
 * total in integer piastres: Stripe's EGP subunit IS the piastre, so the
 * platform's money passes through unchanged (research D2). No mocks here —
 * provider failures throw and the service maps them to PAYMENT_PROVIDER_ERROR.
 */
import Stripe from 'stripe';
import {
  PaymentSessionLookupError,
  type CheckoutSession,
  type CheckoutSessionInput,
  type PaymentProvider,
  type RetrievedSession,
} from './payment-provider.js';

export function createStripeProvider(secretKey: string): PaymentProvider {
  const stripe = new Stripe(secretKey);

  return {
    async createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession> {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        allowed_payment_method_types: ['card'],
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'egp',
              unit_amount: input.totalPiastres,
              product_data: { name: `Orders — restaurant ${input.restaurantId}` },
            },
          },
        ],
        // Read back on confirm to verify the session belongs to the caller
        // and to recover the delivery snapshot (D1 — stateless confirm).
        metadata: {
          userId: input.userId,
          restaurantId: input.restaurantId,
          deliveryAddress: input.deliveryAddress,
          deliveryPhone: input.deliveryPhone,
        },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
      });
      if (session.url === null) {
        throw new Error('Stripe did not return a checkout URL.');
      }
      return { sessionId: session.id, url: session.url };
    },

    async retrieveSession(sessionId: string): Promise<RetrievedSession> {
      let session: Stripe.Checkout.Session;
      try {
        session = await stripe.checkout.sessions.retrieve(sessionId);
      } catch (error) {
        // Unknown/expired session ids are a lookup miss (→ 404), NOT a
        // provider outage (→ 502) — the distinction callers retry on.
        const stripeError = error as { statusCode?: number; code?: string };
        if (stripeError?.statusCode === 404 || stripeError?.code === 'resource_missing') {
          throw new PaymentSessionLookupError();
        }
        throw error;
      }
      const paymentIntent = session.payment_intent;
      return {
        paid: session.payment_status === 'paid',
        paymentIntentId:
          typeof paymentIntent === 'string' ? paymentIntent : (paymentIntent?.id ?? null),
        metadata: {
          userId: String(session.metadata?.userId ?? ''),
          restaurantId: String(session.metadata?.restaurantId ?? ''),
          deliveryAddress: String(session.metadata?.deliveryAddress ?? ''),
          deliveryPhone: String(session.metadata?.deliveryPhone ?? ''),
        },
      };
    },
  };
}
