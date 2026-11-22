/**
 * Service unit tests: checkout orchestration (T025 US3) — TDD: written
 * BEFORE the implementation; must FAIL first. The payment provider is
 * DOUBLED at the pkg/payment PORT interface (research D10 — tests may double
 * the adapter, production code may not) and the catalog source at its narrow
 * OrderableDishSource contract (D8); the repository is REAL against the
 * orders_test database (constitution VII).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderingRepository } from '../../../src/app/modules/ordering/ordering.repository.js';
import {
  OrderingService,
  type OrderableDishSource,
} from '../../../src/app/modules/ordering/ordering.service.js';
import type { OrderableDish } from '../../../src/app/modules/catalog/catalog-public.service.js';
import type { PaymentProvider } from '../../../src/pkg/payment/payment-provider.js';
import { PaymentSessionLookupError } from '../../../src/pkg/payment/payment-provider.js';
import { buildTestConfig, closeDb, createTestDb } from '../../helpers/test-env.js';
import type { Db } from '../../../src/lib/db/db.js';

let db: Db;
let repository: OrderingRepository;

const catalogSource = {
  getOrderableDish: vi.fn<(dishId: string) => Promise<OrderableDish | null>>(),
  getOrderableDishes: vi.fn<(dishIds: string[]) => Promise<OrderableDish[]>>(),
  getActiveRestaurant: vi.fn(),
} satisfies OrderableDishSource;

const paymentProvider = {
  createCheckoutSession: vi.fn<PaymentProvider['createCheckoutSession']>(),
  retrieveSession: vi.fn<PaymentProvider['retrieveSession']>(),
} satisfies PaymentProvider;

function makeService(overrides: { paymentProvider?: PaymentProvider | null } = {}): OrderingService {
  return new OrderingService({
    orderingRepository: repository,
    catalogPublicService: catalogSource,
    paymentProvider:
      overrides.paymentProvider !== undefined ? overrides.paymentProvider : paymentProvider,
    webBaseUrl: 'http://localhost:5173',
  });
}

const USER_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const RESTAURANT_ID = 'aaaaaaa0-0000-4000-8000-000000000001';

function dish(overrides: Partial<OrderableDish> = {}): OrderableDish {
  return {
    id: 'aaaaaaa0-0000-4000-8000-00000000d001',
    name: 'Koshary Plate',
    pricePiastres: 5500,
    isAvailable: true,
    restaurant: {
      id: RESTAURANT_ID,
      name: 'Cairo Grill',
      cuisine: 'Egyptian',
      isActive: true,
    },
    ...overrides,
  };
}

const COD_BODY = {
  deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
  deliveryPhone: '+201234567890',
  paymentMethod: 'cash_on_delivery',
} as const;

beforeAll(async () => {
  db = await createTestDb(buildTestConfig());
  repository = new OrderingRepository(db);
});

beforeEach(async () => {
  await db.raw('TRUNCATE users, restaurants CASCADE');
  await db('users').insert({
    id: USER_A,
    name: 'Test Buyer',
    email: 'buyer@test.local',
    password_hash: 'test-hash',
    role: 'customer',
  });
  // The catalog SOURCE is doubled, but cart_lines still need their real FK
  // targets in orders_test (constitution VII).
  await db('restaurants').insert({
    id: RESTAURANT_ID,
    name: 'Cairo Grill',
    cuisine: 'Egyptian',
    description: 'Description of Cairo Grill',
  });
  await db('menu_categories').insert({
    id: 'aaaaaaa0-0000-4000-8000-00000000c001',
    restaurant_id: RESTAURANT_ID,
    name: 'Mains',
    position: 0,
  });
  await db('menu_items').insert({
    id: 'aaaaaaa0-0000-4000-8000-00000000d001',
    category_id: 'aaaaaaa0-0000-4000-8000-00000000c001',
    name: 'Koshary Plate',
    description: 'Description of Koshary Plate',
    price_piastres: 5500,
  });
  vi.clearAllMocks();
});

afterAll(async () => {
  await closeDb(db);
});

describe('OrderingService.checkout — COD (US3, T025)', () => {
  it('creates the order from CURRENT prices, clears the cart, reports a fresh placement', async () => {
    const d = dish({ pricePiastres: 5500 });
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 2);

    const service = makeService();
    const result = await service.checkout(USER_A, { ...COD_BODY }, undefined);

    if (result.kind !== 'order') throw new Error('expected an order result');
    expect(result.replay).toBe(false);
    expect(result.order.paymentState).toBe('pay_on_delivery');
    expect(result.order.totalPiastres).toBe(11000); // server-computed (D5)
    expect(result.order.lines[0]).toMatchObject({
      dishId: d.id,
      dishName: 'Koshary Plate',
      unitPricePiastres: 5500,
      quantity: 2,
      lineTotalPiastres: 11000,
    });

    expect(await repository.listLines(USER_A)).toEqual([]); // cart emptied (FR-012)
    expect(
      await repository.findByIdempotencyKey(USER_A, 'dddddddd-0000-4000-8000-000000000000'),
    ).toBeNull(); // no key was supplied — nothing to replay
  });

  it('replays the SAME order for a repeated Idempotency-Key (D7)', async () => {
    const d = dish();
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);
    const key = 'dddddddd-5555-4555-8555-555555555555';

    const service = makeService();
    const first = await service.checkout(USER_A, { ...COD_BODY }, key);
    // The cart was emptied by the first placement — the replay must NOT hit
    // EMPTY_CART; it must return the original order.
    const replay = await service.checkout(USER_A, { ...COD_BODY }, key);

    if (first.kind !== 'order' || replay.kind !== 'order') throw new Error('expected orders');
    expect(replay.order.id).toBe(first.order.id);
    expect(replay.replay).toBe(true);
    const rows = await db('orders').where({ user_id: USER_A }).select();
    expect(rows).toHaveLength(1); // ONE row, ever
  });

  it('rejects EMPTY_CART when there is nothing to order', async () => {
    await expect(makeService().checkout(USER_A, { ...COD_BODY }, undefined)).rejects.toMatchObject({
      code: 'EMPTY_CART',
    });
  });

  it('rejects DISH_UNAVAILABLE naming the line — and keeps the cart intact (FR-007)', async () => {
    const d = dish({ isAvailable: false });
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);

    await expect(makeService().checkout(USER_A, { ...COD_BODY }, undefined)).rejects.toMatchObject({
      code: 'DISH_UNAVAILABLE',
    });
    expect(await repository.listLines(USER_A)).toHaveLength(1); // preserved for fixing
  });

  it('rejects RESTAURANT_DEACTIVATED when the restaurant closed after the add', async () => {
    const d = dish({ restaurant: { ...dish().restaurant, isActive: false } });
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);

    await expect(makeService().checkout(USER_A, { ...COD_BODY }, undefined)).rejects.toMatchObject({
      code: 'RESTAURANT_DEACTIVATED',
    });
  });
});

describe('OrderingService.checkout — card (US3, T025)', () => {
  it('creates a provider session (202 semantics) — NO order row, cart intact (FR-015)', async () => {
    const d = dish();
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);
    paymentProvider.createCheckoutSession.mockResolvedValue({
      sessionId: 'cs_test_123',
      url: 'https://checkout.stripe.com/c/pay/cs_test_123',
    });

    const result = await makeService().checkout(USER_A, {
      deliveryAddress: COD_BODY.deliveryAddress,
      deliveryPhone: COD_BODY.deliveryPhone,
      paymentMethod: 'card',
    }, undefined);

    if (result.kind !== 'checkout') throw new Error('expected a checkout result');
    expect(result.checkout).toEqual({
      sessionId: 'cs_test_123',
      checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_123',
    });
    const sessionInput = paymentProvider.createCheckoutSession.mock.calls[0]?.[0];
    expect(sessionInput).toMatchObject({
      userId: USER_A,
      restaurantId: RESTAURANT_ID,
      totalPiastres: 5500,
    });
    expect(sessionInput?.successUrl).toContain('/checkout/return');
    expect(sessionInput?.cancelUrl).toContain('/cart');
    expect(await db('orders').select()).toEqual([]); // nothing placed yet
    expect(await repository.listLines(USER_A)).toHaveLength(1); // cart untouched
  });

  it('degrades to PAYMENT_PROVIDER_ERROR when no provider is configured', async () => {
    const d = dish();
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);

    await expect(
      makeService({ paymentProvider: null }).checkout(USER_A, {
        deliveryAddress: COD_BODY.deliveryAddress,
        deliveryPhone: COD_BODY.deliveryPhone,
        paymentMethod: 'card',
      }, undefined),
    ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_ERROR' });
  });
});

describe('OrderingService.confirmPayment (US3, D1)', () => {
  const SESSION = { sessionId: 'cs_test_paid_1', url: 'https://checkout.stripe.com/x' };

  it('creates the paid order ONLY when the provider reports paid — and clears the cart', async () => {
    const d = dish();
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 2);
    paymentProvider.retrieveSession.mockResolvedValue({
      paid: true,
      paymentIntentId: 'pi_test_1',
      metadata: {
        userId: USER_A,
        restaurantId: RESTAURANT_ID,
        deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
        deliveryPhone: '+201234567890',
      },
    });

    const result = await makeService().confirmPayment(USER_A, { sessionId: SESSION.sessionId });

    expect(result.replay).toBe(false);
    expect(result.order.paymentState).toBe('paid');
    expect(result.order.paymentReference).toBe('pi_test_1');
    expect(result.order.totalPiastres).toBe(11000);
    expect(await repository.listLines(USER_A)).toEqual([]); // cart emptied
  });

  it('refuses an UNPAID session — no order, cart intact (D1)', async () => {
    const d = dish();
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);
    paymentProvider.retrieveSession.mockResolvedValue({
      paid: false,
      paymentIntentId: null,
      metadata: {
        userId: USER_A,
        restaurantId: RESTAURANT_ID,
        deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
        deliveryPhone: '+201234567890',
      },
    });

    await expect(
      makeService().confirmPayment(USER_A, { sessionId: SESSION.sessionId }),
    ).rejects.toMatchObject({ code: 'PAYMENT_NOT_COMPLETED' });
    expect(await repository.listLines(USER_A)).toHaveLength(1); // preserved
    expect(await db('orders').select()).toEqual([]);
  });

  it('refuses a session owned by ANOTHER user (no leak — 404)', async () => {
    paymentProvider.retrieveSession.mockResolvedValue({
      paid: true,
      paymentIntentId: 'pi_test_2',
      metadata: {
        userId: 'aaaaaaaa-9999-4999-8999-999999999999',
        restaurantId: RESTAURANT_ID,
        deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
        deliveryPhone: '+201234567890',
      },
    });

    await expect(
      makeService().confirmPayment(USER_A, { sessionId: SESSION.sessionId }),
    ).rejects.toMatchObject({ code: 'PAYMENT_SESSION_NOT_FOUND' });
    expect(await db('orders').select()).toEqual([]);
  });

  it('maps an unknown session id to PAYMENT_SESSION_NOT_FOUND', async () => {
    paymentProvider.retrieveSession.mockRejectedValue(new PaymentSessionLookupError('nope'));

    await expect(
      makeService().confirmPayment(USER_A, { sessionId: 'cs_test_missing' }),
    ).rejects.toMatchObject({ code: 'PAYMENT_SESSION_NOT_FOUND' });
  });

  it('maps a provider OUTAGE to PAYMENT_PROVIDER_ERROR (retry, cart preserved)', async () => {
    const d = dish();
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);
    paymentProvider.retrieveSession.mockRejectedValue(new Error('stripe down'));

    await expect(
      makeService().confirmPayment(USER_A, { sessionId: SESSION.sessionId }),
    ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_ERROR' });
    expect(await repository.listLines(USER_A)).toHaveLength(1);
  });

  it('replays the SAME paid order when the session is confirmed twice (D7)', async () => {
    const d = dish();
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);
    paymentProvider.retrieveSession.mockResolvedValue({
      paid: true,
      paymentIntentId: 'pi_test_3',
      metadata: {
        userId: USER_A,
        restaurantId: RESTAURANT_ID,
        deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
        deliveryPhone: '+201234567890',
      },
    });
    const service = makeService();

    const first = await service.confirmPayment(USER_A, { sessionId: SESSION.sessionId });
    // A second confirm of the same session (double-tap / refresh on return).
    paymentProvider.retrieveSession.mockResolvedValue({
      paid: true,
      paymentIntentId: 'pi_test_3',
      metadata: {
        userId: USER_A,
        restaurantId: RESTAURANT_ID,
        deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
        deliveryPhone: '+201234567890',
      },
    });
    const replay = await service.confirmPayment(USER_A, { sessionId: SESSION.sessionId });

    expect(replay.order.id).toBe(first.order.id);
    expect(replay.replay).toBe(true);
    const rows = await db('orders').where({ user_id: USER_A }).select();
    expect(rows).toHaveLength(1); // unique payment_reference did its job
  });

  it('treats a CONCURRENT confirm as a replay instead of a 500 (payment_reference race)', async () => {
    const d = dish();
    catalogSource.getOrderableDishes.mockResolvedValue([d]);
    await repository.addLine(USER_A, d.id, 1);
    paymentProvider.retrieveSession.mockResolvedValue({
      paid: true,
      paymentIntentId: 'pi_test_race',
      metadata: {
        userId: USER_A,
        restaurantId: RESTAURANT_ID,
        deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
        deliveryPhone: '+201234567890',
      },
    });

    // The OTHER request won the race and committed its order first.
    const winner = await repository.createOrderWithLines({
      userId: USER_A,
      restaurantId: RESTAURANT_ID,
      restaurantName: 'Cairo Grill',
      deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
      deliveryPhone: '+201234567890',
      paymentMethod: 'card',
      paymentState: 'paid',
      paymentReference: 'pi_test_race',
      idempotencyKey: null,
      totalPiastres: 5500,
      lines: [
        {
          dishId: d.id,
          dishName: d.name,
          unitPricePiastres: 5500,
          quantity: 1,
          lineTotalPiastres: 5500,
        },
      ],
    });

    // This request looked for the order BEFORE the winner committed (null),
    // then hit the unique index on insert — it must recover, not 500.
    vi.spyOn(repository, 'findByPaymentReference')
      .mockResolvedValueOnce(null)
      .mockResolvedValue(winner);

    const result = await makeService().confirmPayment(USER_A, { sessionId: SESSION.sessionId });

    expect(result.replay).toBe(true);
    expect(result.order.id).toBe(winner.id);
    const rows = await db('orders').where({ user_id: USER_A }).select();
    expect(rows).toHaveLength(1);
    expect(await repository.listLines(USER_A)).toHaveLength(1); // loser rolled back
  });
});
