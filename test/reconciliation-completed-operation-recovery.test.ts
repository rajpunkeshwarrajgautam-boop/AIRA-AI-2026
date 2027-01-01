import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PaymentGatewayService
} from '../apps/api/src/billing/payment-gateway-service.js';

function fixture(
  status: string,
  gateway: 'cashfree' | 'razorpay',
  provider: Record<string, any>,
  metadata: Record<string, any> = {
    principalId: 'principal_fi01',
    fulfilledCycle: 0
  }
) {
  const service = new PaymentGatewayService();
  const now = Date.now();

  const subscription: any = {
    id: 'sub_fi01',
    customer_id: 'customer_fi01',
    plan_id: 'pro',
    price_id: 'price_pro_inr',
    status,
    gateway,
    gateway_subscription_id: 'synthetic_gateway_fi01',
    amount_minor_units: 99900,
    currency: 'INR',
    current_period_start: now,
    current_period_end: now + 2592000000,
    metadata: JSON.stringify(metadata),
    created_at: now - 10000,
    updated_at: now
  };

  const tables: Record<string, any[]> = {
    subscriptions: [subscription],
    billing_customers: [{
      id: 'customer_fi01',
      principal_id: 'principal_fi01'
    }],
    billing_audit_events: [],
    idempotent_operations: [],
    billing_invoices: [],
    credit_grants: [],
    credit_transactions: []
  };

  const financialWrites: any[] = [];
  const providerCalls: any[] = [];

  const mockDb: any = (table: string) => {
    const filter: Record<string, any> = {};

    const rows = () =>
      (tables[table] || []).filter(row =>
        Object.entries(filter).every(([key, value]) =>
          row[key] === value
        )
      );

    const builder: any = {
      where(query: any, value?: any) {
        if (typeof query === 'string') {
          filter[query] = value;
        } else {
          Object.assign(filter, query);
        }

        return builder;
      },

      first: async () => {
        const row = rows()[0];

        // Return detached snapshots, as a real query does.
        return row ? structuredClone(row) : null;
      },

      select: async () => structuredClone(rows()),

      orderBy: () => builder,

      update: async (data: any) => {
        if (
          table !== 'subscriptions' ||
          Object.keys(data).some(key =>
            !['metadata', 'updated_at'].includes(key)
          )
        ) {
          financialWrites.push({ table, data });

          throw new Error(
            `Unexpected financial mutation: ${table}`
          );
        }

        const matches = rows();

        for (const row of matches) {
          Object.assign(row, structuredClone(data));
        }

        return matches.length;
      },

      insert: async (data: any) => {
        if (table !== 'billing_audit_events') {
          financialWrites.push({ table, data });

          throw new Error(
            `Unexpected financial insertion: ${table}`
          );
        }

        tables[table].push(structuredClone(data));

        return [1];
      }
    };

    return builder;
  };

  let beforeTransaction: (() => void) | undefined;

  mockDb.transaction = async (callback: any) => {
    beforeTransaction?.();
    return callback(mockDb);
  };

  mockDb.schema = {
    hasTable: async (name: string) =>
      Object.hasOwn(tables, name)
  };

  service.setDbClient(mockDb);

  service.setGatewayTransport(async (request: any) => {
    providerCalls.push(request);

    assert.equal(request.action, 'query_subscription');

    assert.equal(
      request.gatewaySubscriptionId,
      subscription.gateway_subscription_id
    );

    return {
      exists: true,
      gatewaySubscriptionId:
        subscription.gateway_subscription_id,
      ...provider
    } as any;
  });

  return {
    service,
    subscription,
    tables,
    financialWrites,
    providerCalls,
    beforeTransaction(callback: () => void) {
      beforeTransaction = callback;
    }
  };
}



function completedFixture(
  gateway: 'cashfree' | 'razorpay'
) {
  const paymentId = 'pay_completed_fi01';

  const f = fixture('pending', gateway, {
    status: 'ACTIVE',
    paid: true,
    paymentId,
    amountMinor: 99900,
    currency: 'INR'
  });

  f.tables.idempotent_operations.push({
    principal_id: 'principal_fi01',
    operation_id:
      `${gateway}:sub:sub_fi01:pay:${paymentId}`,
    status: 'COMPLETED',
    operation_type: 'subscription_activation'
  });

  return { ...f, paymentId };
}

async function reconcile(
  f: ReturnType<typeof completedFixture>
) {
  return f.service.reconcileCustomerPendingSubscription(
    'principal_fi01',
    'sub_fi01'
  );
}

function assertNoFinancialWrites(
  f: ReturnType<typeof completedFixture>
) {
  assert.deepEqual(f.financialWrites, []);
  assert.deepEqual(f.tables.billing_invoices, []);
  assert.deepEqual(f.tables.credit_grants, []);
  assert.deepEqual(f.tables.credit_transactions, []);
  assert.equal(f.tables.idempotent_operations.length, 1);
  assert.equal(f.providerCalls.length, 1);
}

for (const gateway of ['cashfree', 'razorpay'] as const) {

  test(`FI01 recovery: ${gateway} existing paid active subscription is confirmed without another fulfillment`, async () => {
    const f = completedFixture(gateway);

    let before = '';

    f.beforeTransaction(() => {
      f.subscription.status = 'active';

      f.subscription.metadata = JSON.stringify({
        principalId: 'principal_fi01',
        fulfilledCycle: 1,
        initialPaymentId: f.paymentId,
        lastPaymentId: f.paymentId,
        reconciliationStatus: 'PROVIDER_CONFIRMED_PAID'
      });

      before = JSON.stringify(f.subscription);
    });

    const result = await reconcile(f);

    assert.equal(result.reconciled, true);
    assert.equal(result.status, 'active');
    assert.equal(result.paidEvidence, true);

    assert.equal(
      JSON.stringify(f.subscription),
      before
    );

    assertNoFinancialWrites(f);
  });

  for (const status of [
    'pending',
    'initiating',
    'ambiguous_timeout',
    'cancelled',
    'refunded',
    'expired'
  ]) {
    test(`FI01 recovery: ${gateway} completed operation cannot resurrect ${status}`, async () => {
      const f = completedFixture(gateway);

      let before = '';

      f.beforeTransaction(() => {
        f.subscription.status = status;

        f.subscription.metadata = JSON.stringify({
          principalId: 'principal_fi01',
          fulfilledCycle: 1,
          initialPaymentId: f.paymentId,
          lastPaymentId: f.paymentId
        });

        before = JSON.stringify(f.subscription);
      });

      const result = await reconcile(f);

      assert.equal(result.reconciled, false);
      assert.equal(result.status, status);
      assert.equal(f.subscription.status, status);

      assert.equal(
        JSON.stringify(f.subscription),
        before
      );

      assertNoFinancialWrites(f);
    });
  }

  for (const scenario of [
    {
      name: 'missing fulfillment cycle',
      metadata: {
        fulfilledCycle: 0,
        initialPaymentId: 'pay_completed_fi01'
      }
    },
    {
      name: 'mismatched payment ID',
      metadata: {
        fulfilledCycle: 1,
        initialPaymentId: 'pay_unrelated'
      }
    },
    {
      name: 'missing payment ID',
      metadata: {
        fulfilledCycle: 1
      }
    },
    {
      name: 'refunded payment evidence',
      metadata: {
        fulfilledCycle: 1,
        initialPaymentId: 'pay_completed_fi01',
        refunded: true
      }
    }
  ]) {
    test(`FI01 recovery: ${gateway} active status with ${scenario.name} remains unconfirmed`, async () => {
      const f = completedFixture(gateway);

      let before = '';

      f.beforeTransaction(() => {
        f.subscription.status = 'active';

        f.subscription.metadata = JSON.stringify({
          principalId: 'principal_fi01',
          ...scenario.metadata
        });

        before = JSON.stringify(f.subscription);
      });

      const result = await reconcile(f);

      assert.equal(result.reconciled, false);

      assert.equal(
        JSON.stringify(f.subscription),
        before
      );

      assertNoFinancialWrites(f);
    });
  }

  test(`FI01 recovery: ${gateway} expired paid period cannot be confirmed`, async () => {
    const f = completedFixture(gateway);

    f.beforeTransaction(() => {
      f.subscription.status = 'active';

      f.subscription.current_period_end =
        Date.now() - 1000;

      f.subscription.metadata = JSON.stringify({
        principalId: 'principal_fi01',
        fulfilledCycle: 1,
        initialPaymentId: f.paymentId
      });
    });

    const result = await reconcile(f);

    assert.equal(result.reconciled, false);
    assertNoFinancialWrites(f);
  });

  test(`FI01 recovery: ${gateway} newer active subscription is not overwritten`, async () => {
    const f = completedFixture(gateway);

    f.beforeTransaction(() => {
      f.tables.subscriptions.push({
        ...structuredClone(f.subscription),
        id: 'sub_newer_active',
        status: 'active',
        created_at: Date.now() + 1000,
        metadata: JSON.stringify({
          principalId: 'principal_fi01',
          fulfilledCycle: 1,
          initialPaymentId: 'pay_newer_active'
        })
      });
    });

    const result = await reconcile(f);

    assert.equal(result.reconciled, false);
    assert.equal(result.status, 'superseded');
    assert.equal(f.subscription.status, 'pending');

    const newer = f.tables.subscriptions.find(
      row => row.id === 'sub_newer_active'
    );

    assert.equal(newer?.status, 'active');

    assertNoFinancialWrites(f);
  });

  test(`FI01 recovery: ${gateway} superseded subscription remains superseded`, async () => {
    const f = completedFixture(gateway);

    f.beforeTransaction(() => {
      f.subscription.status = 'superseded';
    });

    const result = await reconcile(f);

    assert.equal(result.reconciled, false);
    assert.equal(result.status, 'superseded');
    assert.equal(f.subscription.status, 'superseded');

    assertNoFinancialWrites(f);
  });
}