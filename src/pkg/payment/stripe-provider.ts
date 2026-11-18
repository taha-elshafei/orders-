/**
 * Stripe payment adapter (T007) — real Stripe Checkout Session API in TEST
 * mode only (constitution III). Currency is EGP and the amount is the cart
 * total in integer piastres: Stripe's EGP subunit IS the piastre, so the
 * platform's money passes through unchanged (research D2). No mocks here —
 * provider failures throw and the service maps them to PAYMENT_PROVIDER_ERROR.
 */
import Stripe from 'stripe';
import type {
  CheckoutSession,
  CheckoutSessionInput,
  PaymentProvider,
  RetrievedSession,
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
        // Read back on confirm to verify the session belongs to the caller (D1).
        metadata: { userId: input.userId, restaurantId: input.restaurantId },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
      });
      if (session.url === null) {
        throw new Error('Stripe did not return a checkout URL.');
      }
      return { sessionId: session.id, url: session.url };
    },

    async retrieveSession(sessionId: string): Promise<RetrievedSession> {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const paymentIntent = session.payment_intent;
      return {
        paid: session.payment_status === 'paid',
        paymentIntentId:
          typeof paymentIntent === 'string' ? paymentIntent : (paymentIntent?.id ?? null),
        metadata: {
          userId: String(session.metadata?.userId ?? ''),
          restaurantId: String(session.metadata?.restaurantId ?? ''),
        },
      };
    },
  };
}
