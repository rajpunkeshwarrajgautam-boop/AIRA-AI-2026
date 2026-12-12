import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PaymentGatewayService } from '../apps/api/src/billing/payment-gateway-service.js';
import {
  describeCurrentSubscriptionPaymentMethod
} from '../src/lib/accountBillingTruth.js';

function fixture() {
  const service = new PaymentGatewayService();
  const end = Date.now() + 86400000;

  const card = {
    id: 'pm_old_card',
    gateway: 'razorpay',
    methodType: 'card',
    brand: 'Visa',
    last4: '5640',
    displayLabel: 'Visa ending in 5640',
    mandateStatus: 'captured'
  };

  const old = {
    id: 'sub_old_plus',
    customer_id: 'customer_a',
    plan_id: 'plus',
    gateway: 'razorpay',
    status: 'superseded',
    current_period_end: end,
    updated_at: Date.now() - 1000,
    metadata: {
      fulfilledCycle: 1,
      lastPaymentId: 'pay_old',
      paymentMethodSummary: card
    }
  };

  const current: any = {
    id: 'sub_current_pro',
    customer_id: 'customer_a',
    plan_id: 'pro',
    gateway: 'cashfree',
    status: 'active',
    current_period_end: end,
    updated_at: Date.now(),
    metadata: {
      fulfilledCycle: 1,
      lastPaymentId: 'pay_current'
    }
  };

  const tables: Record<string, any[]> = {
    billing_customers: [
      { id: 'customer_a', principal_id: 'principal_a' },
      { id: 'customer_b', principal_id: 'principal_b' }
    ],
    subscriptions: [old, current]
  };

  const mockDb = (table: string) => ({
    where(filter: Record<string, unknown>) {
      const rows = (tables[table] || []).filter(row =>
        Object.entries(filter).every(([key, value]) =>
          row[key] === value
        )
      );

      return {
        first: async () => rows[0] || null,
        select: async () => rows
      };
    }
  });

  service.setDbClient(mockDb as any);

  return { service, old, current, tables };
}

test('C1: current Razorpay card is available by exact subscription ID', async () => {
  const { service, old, current } = fixture();

  old.status = 'active';
  current.status = 'pending';

  const methods = await service.getPaymentMethods(
    'principal_a', old.id
  );

  assert.equal(methods.length, 1);
  assert.equal(methods[0].last4, '5640');
});

test('C2: missing Cashfree metadata never falls back to historical Visa', async () => {
  const { service, current } = fixture();

  const methods = await service.getPaymentMethods(
    'principal_a', current.id
  );

  assert.deepEqual(methods, []);

  const label = describeCurrentSubscriptionPaymentMethod({
    subscriptionId: current.id,
    gateway: 'cashfree',
    method: null,
    autoRenewalStatus: 'active'
  });

  assert.match(label, /Cashfree/);
  assert.match(label, /Payment details unavailable/);
  assert.doesNotMatch(label, /Visa|5640/);
});

test('C3: verified Cashfree method is displayed for the current subscription', async () => {
  const { service, current } = fixture();

  current.metadata.paymentMethodSummary = {
    id: 'pm_current_upi',
    gateway: 'cashfree',
    methodType: 'upi',
    displayLabel: 'UPI (te***@upi)',
    maskedUpi: 'te***@upi'
  };

  const methods = await service.getPaymentMethods(
    'principal_a', current.id
  );

  assert.equal(methods.length, 1);
  assert.equal(methods[0].methodType, 'upi');

  assert.match(describeCurrentSubscriptionPaymentMethod({
    subscriptionId: current.id,
    gateway: 'cashfree',
    method: methods[0],
    autoRenewalStatus: 'active'
  }), /UPI/);
});

test('C4: cancelled paid period displays renewal cancellation', async () => {
  const { service, current } = fixture();

  current.status = 'cancelled';
  current.metadata.hadPaidSubscription = true;

  current.metadata.paymentMethodSummary = {
    id: 'pm_cancelled_upi',
    gateway: 'cashfree',
    methodType: 'upi',
    displayLabel: 'UPI Autopay',
    mandateStatus: 'active'
  };

  const methods = await service.getPaymentMethods(
    'principal_a', current.id
  );

  assert.equal(methods.length, 1);
  assert.equal(methods[0].mandateStatus, 'cancelled');

  const label = describeCurrentSubscriptionPaymentMethod({
    subscriptionId: current.id,
    gateway: 'cashfree',
    method: methods[0],
    autoRenewalStatus: 'cancelled'
  });

  assert.match(label, /Renewal cancelled/);
  assert.doesNotMatch(label, /Auto-renewal active/);
});

test('C5: superseded Visa remains historical, never current', async () => {
  const { service, old } = fixture();

  assert.deepEqual(
    await service.getPaymentMethods('principal_a', old.id),
    []
  );

  const history = await service.getPaymentMethods('principal_a');
  const historicalCard = history.find(m => m.last4 === '5640');

  assert.ok(historicalCard);
  assert.equal(historicalCard.mandateStatus, 'superseded');
  assert.equal(historicalCard.isDefault, false);
});

test('C6: expired and refunded subscriptions are not current payment methods', async () => {
  const { service, old } = fixture();

  for (const status of ['expired', 'refunded']) {
    old.status = status;

    assert.deepEqual(
      await service.getPaymentMethods('principal_a', old.id),
      []
    );
  }
});

test('C7: unpaid authorization cannot become current payment method', async () => {
  const { service, current } = fixture();

  current.status = 'authenticated';
  current.metadata = {
    fulfilledCycle: 0,
    paymentMethodSummary: {
      id: 'pm_unpaid',
      gateway: 'cashfree',
      methodType: 'upi',
      displayLabel: 'UPI Autopay'
    }
  };

  assert.deepEqual(
    await service.getPaymentMethods('principal_a', current.id),
    []
  );
});

test('C8: exact subscription lookup preserves customer isolation', async () => {
  const { service, old, current } = fixture();

  assert.deepEqual(
    await service.getPaymentMethods('principal_b', old.id),
    []
  );

  assert.deepEqual(
    await service.getPaymentMethods('principal_b', current.id),
    []
  );
});

test('C9: payment display derivation does not modify stored records', async () => {
  const { service, current, tables } = fixture();
  const before = JSON.stringify(tables);

  await service.getPaymentMethods('principal_a');
  await service.getPaymentMethods('principal_a', current.id);

  assert.equal(JSON.stringify(tables), before);
});

test('C10: mismatched gateway metadata cannot display historical card', () => {
  const label = describeCurrentSubscriptionPaymentMethod({
    subscriptionId: 'sub_current_pro',
    gateway: 'cashfree',
    autoRenewalStatus: 'cancelled',
    method: {
      id: 'pm_old_card',
      gateway: 'razorpay',
      methodType: 'card',
      displayLabel: 'Visa ending in 5640'
    }
  });

  assert.match(label, /Cashfree/);
  assert.match(label, /Payment details unavailable/);
  assert.doesNotMatch(label, /Visa|5640/);
});

test('C11: pending cancellation is not definitive cancellation', () => {
  const label = describeCurrentSubscriptionPaymentMethod({
    subscriptionId: 'sub_pending_cancel',
    gateway: 'cashfree',
    method: null,
    autoRenewalStatus: 'cancelled',
    cancellationPending: true
  });

  assert.match(label, /Cancellation pending/);
  assert.doesNotMatch(label, /Renewal cancelled/);
});