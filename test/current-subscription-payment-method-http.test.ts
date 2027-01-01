import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';

import { createBillingRoutes } from '../apps/api/src/billing-routes.js';
import { paymentGatewayService } from '../apps/api/src/billing/payment-gateway-service.js';
import { commercialBillingService } from '../apps/api/src/billing/commercial-billing-service.js';

test('Defect C: HTTP summary preserves current subscription payment truth', async () => {
  const end = Date.now() + 86400000;

  const old: any = {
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
      paymentMethodSummary: {
        id: 'pm_old_visa',
        gateway: 'razorpay',
        methodType: 'card',
        displayLabel: 'Visa ending in 5640',
        last4: '5640',
        brand: 'Visa',
        mandateStatus: 'captured'
      }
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

  const originalEntitlements =
    commercialBillingService.getEntitlements;

  const originalTaxProfile =
    commercialBillingService.getBillingTaxProfile;

  const originalFetch = globalThis.fetch;

  let server: ReturnType<typeof express.application.listen> | undefined;

  try {
    paymentGatewayService.setDbClient(mockDb as any);

    commercialBillingService.getEntitlements = (async (principal: string) => {
      const paid = principal === 'principal_a' &&
        ['active', 'cancelled'].includes(current.status) &&
        current.current_period_end > Date.now();

      return {
        plan: paid ? 'pro' : 'free',
        subscriptionStatus: paid ? 'active' : 'none',
        availableCredits: paid ? 10600 : 100,
        creditBalance: paid ? 10600 : 100,
        reservedCredits: 0,
        dailyStandardChatLimit: paid ? 150 : 15,
        dailyStandardChatRemaining: paid ? 150 : 15,
        monthlyStandardChatUnitsLimit: 2000,
        monthlyStandardChatUnitsRemaining: 2000,
        reasoningBoostsLimit: paid ? 200 : 5,
        reasoningBoostsRemaining: paid ? 200 : 5
      };
    }) as any;

    commercialBillingService.getBillingTaxProfile =
      (async () => null) as any;

    const app = express();

    app.use((req, _res, next) => {
      const principal = req.headers['x-test-principal'];

      if (typeof principal === 'string') {
        req.principal = {
          userId: principal
        } as any;
      }

      next();
    });

    app.use('/api/billing', createBillingRoutes());

    server = await new Promise<any>((resolve, reject) => {
      const instance = app.listen(0, '127.0.0.1', () => {
        resolve(instance);
      });
      instance.once('error', reject);
    });

    const port = (server!.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;

    // Prevent any application fetch from reaching a real
    // payment provider or other external service.
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = new URL(
        typeof input === 'string' ? input : input.url || String(input)
      );

      assert.equal(url.origin, origin, 'External request blocked');

      return originalFetch(input, init);
    }) as typeof fetch;

    async function summary(principal: string) {
      const res = await fetch(`${origin}/api/billing/summary`, {
        headers: { 'x-test-principal': principal }
      });

      assert.equal(res.status, 200);

      return await res.json();
    }

    // C12: Missing Cashfree metadata cannot inherit Visa.
    let before = JSON.stringify(tables);
    let body = await summary('principal_a');

    assert.equal(body.activeSubscription.id, current.id);
    assert.equal(body.currentSubscriptionPaymentMethod.subscriptionId, current.id);
    assert.equal(body.currentSubscriptionPaymentMethod.gateway, 'cashfree');
    assert.equal(body.currentSubscriptionPaymentMethod.method, null);
    assert.equal(body.currentSubscriptionPaymentMethod.autoRenewalStatus, 'active');
    assert.equal(body.paymentMethods[0].last4, '5640');
    assert.equal(body.paymentMethods[0].mandateStatus, 'superseded');
    assert.equal(JSON.stringify(tables), before);

    console.log('PASS C12 - Missing Cashfree details never inherit Visa');

    // C13: Verified Cashfree details are returned.
    current.metadata.paymentMethodSummary = {
      id: 'pm_cashfree_upi',
      gateway: 'cashfree',
      methodType: 'upi',
      maskedUpi: 'te***@upi',
      displayLabel: 'UPI (te***@upi)',
      mandateStatus: 'active'
    };

    body = await summary('principal_a');

    assert.equal(
      body.currentSubscriptionPaymentMethod.method.methodType,
      'upi'
    );

    assert.equal(
      body.currentSubscriptionPaymentMethod.method.gateway,
      'cashfree'
    );

    console.log('PASS C13 - Verified UPI details returned');

    // C14: Cancellation retains the current paid period.
    current.status = 'cancelled';
    current.cancel_at_period_end = true;
    current.metadata.hadPaidSubscription = true;
    current.metadata.cancellation_status = 'CANCELLATION_CONFIRMED';

    before = JSON.stringify(tables);

    body = await summary('principal_a');

    assert.equal(body.activeSubscription.id, current.id);
    assert.equal(body.currentSubscriptionPaymentMethod.gateway, 'cashfree');
    assert.equal(body.currentSubscriptionPaymentMethod.autoRenewalStatus, 'cancelled');
    assert.equal(body.currentSubscriptionPaymentMethod.method.mandateStatus, 'cancelled');
    assert.equal(body.availableCredits, 10600);
    assert.equal(JSON.stringify(tables), before);

    console.log('PASS C14 - Cancellation retains paid access');

    // C15: Historical methods endpoint remains available.
    const historyRes = await fetch(`${origin}/api/billing/payment-methods`, {
      headers: { 'x-test-principal': 'principal_a' }
    });

    assert.equal(historyRes.status, 200);

    const history = await historyRes.json();

    assert.ok(history.paymentMethods.some(
      (method: any) => method.last4 === '5640'
    ));

    assert.ok(history.paymentMethods.some(
      (method: any) => method.gateway === 'cashfree'
    ));

    console.log('PASS C15 - Historical methods preserved');

    // C16: Another account receives none of these records.
    body = await summary('principal_b');

    assert.equal(body.currentSubscriptionPaymentMethod, null);
    assert.deepEqual(body.paymentMethods, []);

    console.log('PASS C16 - Cross-account HTTP isolation');

    // C17: Expired access has no current payment instrument.
    current.current_period_end = Date.now() - 1000;

    body = await summary('principal_a');

    assert.equal(body.activeSubscription, null);
    assert.equal(body.currentSubscriptionPaymentMethod, null);
    assert.ok(body.paymentMethods.some(
      (method: any) => method.last4 === '5640'
    ));

    console.log('PASS C17 - Expired subscription is historical only');

    // C18: Authentication remains mandatory.
    const anonymous = await fetch(`${origin}/api/billing/summary`);

    assert.equal(anonymous.status, 401);

    console.log('PASS C18 - Anonymous billing summary rejected');
    console.log('DEFECT C HTTP ACCEPTANCE: 7/7 PASS');

  } finally {
    globalThis.fetch = originalFetch;

    commercialBillingService.getEntitlements = originalEntitlements;
    commercialBillingService.getBillingTaxProfile = originalTaxProfile;

    paymentGatewayService.setDbClient(null);

    if (server) {
      await new Promise<void>((resolve, reject) => {
        server!.close(err => err ? reject(err) : resolve());
      });
    }
  }
});