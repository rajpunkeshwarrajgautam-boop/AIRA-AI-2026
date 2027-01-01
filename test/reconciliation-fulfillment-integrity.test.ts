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

  mockDb.transaction = async (callback: any) =>
    callback(mockDb);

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
    providerCalls
  };
}

async function assertUnresolved(
  status: string,
  gateway: 'cashfree' | 'razorpay',
  provider: Record<string, any>,
  metadata?: Record<string, any>
) {
  const f = fixture(status, gateway, provider, metadata);

  const originalPeriodStart =
    f.subscription.current_period_start;

  const originalPeriodEnd =
    f.subscription.current_period_end;

  const result =
    await f.service.reconcileCustomerPendingSubscription(
      'principal_fi01',
      'sub_fi01'
    );

  assert.equal(result.reconciled, false);
  assert.equal(result.status, status);
  assert.equal(f.subscription.status, status);

  assert.equal(
    f.subscription.current_period_start,
    originalPeriodStart
  );

  assert.equal(
    f.subscription.current_period_end,
    originalPeriodEnd
  );

  assert.equal(f.providerCalls.length, 1);

  assert.deepEqual(f.financialWrites, []);
  assert.deepEqual(f.tables.billing_invoices, []);
  assert.deepEqual(f.tables.credit_grants, []);
  assert.deepEqual(f.tables.credit_transactions, []);
  assert.deepEqual(f.tables.idempotent_operations, []);

  const persistedMeta =
    JSON.parse(f.subscription.metadata);

  assert.equal(
    Number(persistedMeta.fulfilledCycle || 0),
    0
  );

  assert.equal(
    persistedMeta.reconciliationStatus,
    undefined
  );
}

for (const gateway of ['cashfree', 'razorpay'] as const) {
  for (const status of [
    'pending',
    'initiating',
    'ambiguous_timeout'
  ]) {
    test(`FI01: ${gateway} ${status} unpaid mandate cannot activate`, async () => {
      await assertUnresolved(status, gateway, {
        status: gateway === 'cashfree'
          ? 'ACTIVE'
          : 'AUTHENTICATED',
        paid: false,
        authorized: true
      });
    });
  }

  test(`FI01: ${gateway} paid-count without payment ID cannot activate`, async () => {
    await assertUnresolved(
      'ambiguous_timeout',
      gateway,
      {
        status: 'ACTIVE',
        paid: true
      }
    );
  });

  test(`FI01: ${gateway} underpayment cannot activate`, async () => {
    await assertUnresolved(
      'initiating',
      gateway,
      {
        status: 'ACTIVE',
        paid: true,
        paymentId: 'pay_underpaid',
        amountMinor: 39800,
        currency: 'INR'
      }
    );
  });

  test(`FI01: ${gateway} wrong currency cannot activate`, async () => {
    await assertUnresolved(
      'ambiguous_timeout',
      gateway,
      {
        status: 'ACTIVE',
        paid: true,
        paymentId: 'pay_wrong_currency',
        amountMinor: 99900,
        currency: 'USD'
      }
    );
  });

  test(`FI01: ${gateway} fractional minor units cannot activate`, async () => {
    await assertUnresolved(
      'initiating',
      gateway,
      {
        status: 'ACTIVE',
        paid: true,
        paymentId: 'pay_fractional',
        amountMinor: 99900.5,
        currency: 'INR'
      }
    );
  });

  test(`FI01: ${gateway} whitespace payment identifier cannot activate`, async () => {
    await assertUnresolved(
      'ambiguous_timeout',
      gateway,
      {
        status: 'ACTIVE',
        paid: true,
        paymentId: '   ',
        amountMinor: 99900,
        currency: 'INR'
      }
    );
  });

  test(`FI01: ${gateway} missing fulfillment principal cannot activate`, async () => {
    await assertUnresolved(
      'pending',
      gateway,
      {
        status: 'ACTIVE',
        paid: true,
        paymentId: 'pay_valid',
        amountMinor: 99900,
        currency: 'INR'
      },
      { fulfilledCycle: 0 }
    );
  });
}