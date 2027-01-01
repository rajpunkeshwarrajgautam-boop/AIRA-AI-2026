import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  PaymentGatewayService
} from '../apps/api/src/billing/payment-gateway-service.js';

import {
  classifyReconciliationNotice
} from '../src/lib/accountBillingTruth.js';

function fixture(overrides: Record<string, any> = {}) {
  const service = new PaymentGatewayService();

  const subscription: any = {
    id: 'sub_defect_d',
    customer_id: 'customer_d',
    plan_id: 'pro',
    gateway: 'cashfree',
    gateway_subscription_id: 'cf_synthetic_d',
    status: 'active',
    current_period_end: Date.now() + 86400000,
    metadata: {
      fulfilledCycle: 1,
      initialPaymentId: 'pay_synthetic_d',
      reconciliationStatus: 'PROVIDER_CONFIRMED_PAID'
    },
    ...overrides
  };

  const customers = [{
    id: 'customer_d',
    principal_id: 'principal_d'
  }];

  const auditEvents: any[] = [];
  const forbiddenWrites: string[] = [];

  const mockDb = (table: string) => {
    const rows =
      table === 'subscriptions' ? [subscription] :
      table === 'billing_customers' ? customers : [];

    return {
      where(filter: Record<string, unknown>) {
        return {
          first: async () =>
            rows.find(row =>
              Object.entries(filter).every(([key, value]) =>
                row[key] === value
              )
            ) || null,

          update: async () => {
            forbiddenWrites.push(`update:${table}`);
            throw new Error('Unexpected financial write');
          }
        };
      },

      insert: async (row: any) => {
        if (table !== 'billing_audit_events') {
          forbiddenWrites.push(`insert:${table}`);
          throw new Error('Unexpected financial insertion');
        }

        auditEvents.push(row);
        return [row];
      }
    };
  };

  service.setDbClient(mockDb as any);

  return {
    service,
    subscription,
    auditEvents,
    forbiddenWrites
  };
}

test('D1: already fulfilled Cashfree subscription returns payment confirmation', async () => {
  const f = fixture();
  const before = JSON.stringify(f.subscription);

  const result = await f.service.reconcileCustomerPendingSubscription(
    'principal_d', 'sub_defect_d'
  );

  assert.equal(result.reconciled, true);
  assert.equal(result.status, 'active');
  assert.equal(result.paidEvidence, true);
  assert.equal(result.planId, 'pro');
  assert.match(result.message, /Payment confirmed/);
  assert.doesNotMatch(result.message, /already resolved/);

  assert.equal(JSON.stringify(f.subscription), before);
  assert.deepEqual(f.forbiddenWrites, []);
});

test('D2: already fulfilled Razorpay Plus is also confirmed', async () => {
  const f = fixture({
    gateway: 'razorpay',
    plan_id: 'plus'
  });

  const result = await f.service.reconcileCustomerPendingSubscription(
    'principal_d', 'sub_defect_d'
  );

  assert.equal(result.paidEvidence, true);

  const notice = classifyReconciliationNotice(true, result);

  assert.equal(notice.kind, 'success');
  assert.match(notice.message, /AIRA Plus/);
});

test('D3: active status alone is insufficient for payment confirmation', async () => {
  const f = fixture({ metadata: {} });

  const result = await f.service.reconcileCustomerPendingSubscription(
    'principal_d', 'sub_defect_d'
  );

  assert.equal(result.reconciled, false);
  assert.equal(result.paidEvidence, false);
  assert.equal(
    classifyReconciliationNotice(true, result).kind,
    'pending'
  );
});

test('D4: fulfilled cycle without payment identifier is not confirmed', async () => {
  const f = fixture({
    metadata: { fulfilledCycle: 1 }
  });

  const result = await f.service.reconcileCustomerPendingSubscription(
    'principal_d', 'sub_defect_d'
  );

  assert.equal(result.paidEvidence, false);
  assert.equal(result.reconciled, false);
});

test('D5: payment identifier without fulfilled cycle is not confirmed', async () => {
  const f = fixture({
    metadata: {
      fulfilledCycle: 0,
      initialPaymentId: 'pay_mandate_only'
    }
  });

  const result = await f.service.reconcileCustomerPendingSubscription(
    'principal_d', 'sub_defect_d'
  );

  assert.equal(result.paidEvidence, false);
});

test('D6: expired active-status record is not presented as paid confirmation', async () => {
  const f = fixture({
    current_period_end: Date.now() - 1000
  });

  const result = await f.service.reconcileCustomerPendingSubscription(
    'principal_d', 'sub_defect_d'
  );

  assert.equal(result.paidEvidence, false);
});

test('D7: refunded and unpaid lifecycle evidence prevents confirmation', async () => {
  for (const metadata of [
    {
      fulfilledCycle: 1,
      initialPaymentId: 'pay_refunded',
      refunded: true
    },
    {
      fulfilledCycle: 1,
      initialPaymentId: 'pay_unpaid',
      hadPaidSubscription: false
    },
    {
      fulfilledCycle: 1,
      initialPaymentId: 'pay_auth_refunded',
      authRefunded: true
    }
  ]) {
    const f = fixture({ metadata });

    const result = await f.service.reconcileCustomerPendingSubscription(
      'principal_d', 'sub_defect_d'
    );

    assert.equal(result.paidEvidence, false);
  }
});

test('D8: terminal lifecycle states never become activation success', async () => {
  for (const status of [
    'cancelled', 'expired', 'refunded', 'superseded'
  ]) {
    const f = fixture({ status });

    const result = await f.service.reconcileCustomerPendingSubscription(
      'principal_d', 'sub_defect_d'
    );

    assert.equal(
      classifyReconciliationNotice(true, result).kind,
      'info'
    );
  }
});

test('D9: cross-account reconciliation remains rejected', async () => {
  const f = fixture();

  await assert.rejects(
    () => f.service.reconcileCustomerPendingSubscription(
      'another_principal', 'sub_defect_d'
    ),
    /OWNERSHIP_MISMATCH/
  );

  assert.deepEqual(f.auditEvents, []);
  assert.deepEqual(f.forbiddenWrites, []);
});

test('D10: confirmed paid result produces success presentation', () => {
  const notice = classifyReconciliationNotice(true, {
    reconciled: true,
    status: 'active',
    paidEvidence: true,
    planId: 'pro'
  });

  assert.equal(notice.kind, 'success');
  assert.match(notice.message, /Payment confirmed/);
  assert.match(notice.message, /AIRA Pro/);
});

test('D11: HTTP error cannot be disguised as payment success', () => {
  const notice = classifyReconciliationNotice(false, {
    reconciled: true,
    status: 'active',
    paidEvidence: true,
    planId: 'pro',
    error: 'Reconciliation unavailable'
  });

  assert.equal(notice.kind, 'error');
  assert.equal(notice.message, 'Reconciliation unavailable');
});

test('D12: unpaid authorization and ambiguous results remain pending', () => {
  for (const status of [
    'authenticated', 'pending', 'initiating', 'ambiguous_timeout'
  ]) {
    const notice = classifyReconciliationNotice(true, {
      reconciled: false,
      status,
      paidEvidence: false
    });

    assert.equal(notice.kind, 'pending');
  }
});

test('D13: malformed response and missing evidence fail closed', () => {
  for (const payload of [
    null,
    {},
    { reconciled: true, status: 'active' },
    {
      reconciled: true,
      status: 'active',
      paidEvidence: 'true',
      planId: 'pro'
    },
    {
      reconciled: true,
      status: 'active',
      paidEvidence: true,
      planId: 'unknown'
    }
  ]) {
    assert.equal(
      classifyReconciliationNotice(true, payload).kind,
      'pending'
    );
  }
});

test('D14: repeated reconciliation does not fulfill payment again', async () => {
  const f = fixture();
  const before = JSON.stringify(f.subscription);

  const originalFetch = globalThis.fetch;
  let providerCalls = 0;

  try {
    globalThis.fetch = (async () => {
      providerCalls++;
      throw new Error('External request blocked');
    }) as typeof fetch;

    for (let i = 0; i < 3; i++) {
      const result = await f.service.reconcileCustomerPendingSubscription(
        'principal_d', 'sub_defect_d'
      );

      assert.equal(result.paidEvidence, true);
      assert.equal(result.reconciled, true);
    }

    assert.equal(providerCalls, 0);
    assert.equal(f.auditEvents.length, 3);
    assert.equal(JSON.stringify(f.subscription), before);
    assert.deepEqual(f.forbiddenWrites, []);

  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('D15: failed reconciliation is not a successful confirmation', () => {
  const notice = classifyReconciliationNotice(true, {
    reconciled: true,
    status: 'failed',
    message: 'Provider reported payment failure.'
  });

  assert.equal(notice.kind, 'error');
  assert.equal(notice.message, 'Provider reported payment failure.');
});