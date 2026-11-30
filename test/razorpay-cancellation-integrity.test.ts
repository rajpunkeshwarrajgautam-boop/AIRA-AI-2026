import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { paymentGatewayService } from '../apps/api/src/billing/payment-gateway-service.js';

interface TableData {
  billing_customers: any[];
  subscriptions: any[];
  billing_audit_events: any[];
  credit_accounts: any[];
  billing_invoices: any[];
  billing_credit_notes: any[];
}

function createInMemoryDb(seed: Partial<TableData>) {
  const data: TableData = {
    billing_customers: seed.billing_customers ? [...seed.billing_customers] : [],
    subscriptions: seed.subscriptions ? [...seed.subscriptions] : [],
    billing_audit_events: seed.billing_audit_events ? [...seed.billing_audit_events] : [],
    credit_accounts: seed.credit_accounts ? [...seed.credit_accounts] : [],
    billing_invoices: seed.billing_invoices ? [...seed.billing_invoices] : [],
    billing_credit_notes: seed.billing_credit_notes ? [...seed.billing_credit_notes] : []
  };

  function makeQuery(table: keyof TableData) {
    let filters: Record<string, any> = {};
    let inFilter: { col: string; vals: any[] } | null = null;

    const match = (row: any) => {
      for (const [k, v] of Object.entries(filters)) {
        if (row[k] !== v) return false;
      }
      if (inFilter && !inFilter.vals.includes(row[inFilter.col])) return false;
      return true;
    };

    const q: any = {
      where(cond: Record<string, any>) {
        Object.assign(filters, cond);
        return q;
      },
      whereIn(col: string, vals: any[]) {
        inFilter = { col, vals };
        return q;
      },
      orderBy() {
        return q;
      },
      forUpdate() {
        return q;
      },
      async first() {
        return data[table].find(match) || null;
      },
      async insert(row: any) {
        data[table].push({ ...row });
        return [row];
      },
      async update(patch: Record<string, any>) {
        let count = 0;
        for (const row of data[table]) {
          if (match(row)) {
            Object.assign(row, patch);
            count++;
          }
        }
        return count;
      },
      then(resolve: any, reject: any) {
        return Promise.resolve(data[table].filter(match)).then(resolve, reject);
      }
    };
    return q;
  }

  const dbFn: any = (table: keyof TableData) => makeQuery(table);
  dbFn.raw = async () => ({ rows: [] });
  dbFn.transaction = async (cb: (trx: any) => Promise<any>) => cb(dbFn);
  dbFn._data = data;
  return dbFn;
}

describe('Razorpay Subscription Cancellation Integrity (Bounded Remediation)', () => {
  const origEnv = { ...process.env };
  const origFetch = global.fetch;

  beforeEach(() => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_remediation_unit';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_remediation_unit';
    delete process.env.AIRA_ENABLE_TEST_FULFILLMENT;
  });

  afterEach(() => {
    paymentGatewayService.setDbClient(null);
    paymentGatewayService.setGatewayTransport(null);
    global.fetch = origFetch;
    process.env = { ...origEnv };
  });

  function seedActiveRazorpaySub(overrides: Record<string, any> = {}) {
    const now = Date.now();
    const periodEnd = now + 30 * 24 * 60 * 60 * 1000;
    return createInMemoryDb({
      billing_customers: [
        { id: 'cust_1', principal_id: 'usr_1', email: 'u1@test.local' }
      ],
      subscriptions: [
        {
          id: 'pur_1',
          customer_id: 'cust_1',
          plan_id: 'pro',
          price_id: 'price_pro_inr',
          status: 'active',
          gateway: 'razorpay',
          gateway_subscription_id: 'sub_test123',
          currency: 'INR',
          amount_minor_units: 99900,
          current_period_start: now - 10000,
          current_period_end: periodEnd,
          cancel_at_period_end: false,
          cancelled_at: null,
          metadata: JSON.stringify({ principalId: 'usr_1' }),
          created_at: now - 10000,
          updated_at: now - 10000,
          ...overrides
        }
      ]
    });
  }

  it('1. Sends boolean cancel_at_cycle_end: true and confirms cancellation when Razorpay returns has_scheduled_changes: true', async () => {
    const mockDb = seedActiveRazorpaySub();
    paymentGatewayService.setDbClient(mockDb);

    let capturedBody: any = null;
    global.fetch = (async (_url: any, init: any) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          id: 'sub_test123',
          status: 'active',
          has_scheduled_changes: true,
          change_scheduled_at: 1798223400
        }),
        { status: 200 }
      );
    }) as any;

    const res = await paymentGatewayService.cancelSubscription('usr_1');
    assert.equal(res.success, true);
    assert.equal(res.gatewayCancelled, true);
    assert.strictEqual(capturedBody.cancel_at_cycle_end, true, 'cancel_at_cycle_end must be boolean true');

    const sub = mockDb._data.subscriptions[0];
    const meta = JSON.parse(sub.metadata);
    assert.equal(sub.status, 'active');
    assert.equal(sub.cancel_at_period_end, true);
    assert.equal(meta.cancellation_status, 'CANCELLATION_CONFIRMED');
    assert.equal(meta.scheduledCancellationVerified, true);
    assert.equal(meta.changeScheduledAt, 1798223400);

    const lifecycle = await paymentGatewayService.getCustomerBillingLifecycleState('usr_1');
    assert.equal(lifecycle.latestSubscriptionLifecycle.state, 'ACTIVE_CANCEL_SCHEDULED');
    assert.equal(lifecycle.activeSubscription?.cancellationImmediate, true);
  });

  it('2. Rejects cancellation when Razorpay returns HTTP 200 with has_scheduled_changes: false (no false success)', async () => {
    const mockDb = seedActiveRazorpaySub();
    paymentGatewayService.setDbClient(mockDb);

    global.fetch = (async () =>
      new Response(
        JSON.stringify({
          id: 'sub_test123',
          status: 'active',
          has_scheduled_changes: false,
          charge_at: 1798223400
        }),
        { status: 200 }
      )) as any;

    const res = await paymentGatewayService.cancelSubscription('usr_1');
    assert.equal(res.success, false);
    assert.equal(res.gatewayCancelled, false);

    const sub = mockDb._data.subscriptions[0];
    const meta = JSON.parse(sub.metadata);
    assert.equal(sub.cancel_at_period_end, false, 'Must NOT set cancel_at_period_end when provider did not schedule');
    assert.equal(meta.cancellation_status, 'CANCELLATION_FAILED');
    assert.equal(mockDb._data.billing_audit_events[0].event_type, 'SUBSCRIPTION_CANCEL_FAILED');

    const lifecycle = await paymentGatewayService.getCustomerBillingLifecycleState('usr_1');
    assert.equal(lifecycle.latestSubscriptionLifecycle.state, 'CANCELLATION_FAILED');
  });

  it('3. Does NOT silently succeed on Razorpay HTTP 400 validation error', async () => {
    const mockDb = seedActiveRazorpaySub();
    paymentGatewayService.setDbClient(mockDb);

    global.fetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description: 'Invalid parameter' } }),
        { status: 400 }
      )) as any;

    const res = await paymentGatewayService.cancelSubscription('usr_1');
    assert.equal(res.success, false);
    assert.equal(res.gatewayCancelled, false);

    const sub = mockDb._data.subscriptions[0];
    assert.equal(sub.cancel_at_period_end, false);
    assert.equal(JSON.parse(sub.metadata).cancellation_status, 'CANCELLATION_FAILED');
  });

  it('4. Explicitly labels and logs sandbox-simulated cancellation when Razorpay keys are absent', async () => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    process.env.AIRA_ENABLE_TEST_FULFILLMENT = 'true';

    const mockDb = seedActiveRazorpaySub();
    paymentGatewayService.setDbClient(mockDb);

    const res = await paymentGatewayService.cancelSubscription('usr_1');
    assert.equal(res.success, true);
    assert.ok(res.message.includes('[SANDBOX]'));

    const sub = mockDb._data.subscriptions[0];
    const meta = JSON.parse(sub.metadata);
    assert.equal(meta.sandboxCancelled, true);
    assert.equal(meta.cancellation_status, 'CANCELLATION_PENDING');

    const auditPayload = JSON.parse(mockDb._data.billing_audit_events[0].payload);
    assert.equal(auditPayload.sandboxSimulated, true);
  });

  it('5. Projects Razorpay CANCELLATION_PENDING as CANCELLATION_PENDING (not ACTIVE_CANCEL_SCHEDULED)', async () => {
    const mockDb = seedActiveRazorpaySub({
      cancel_at_period_end: true,
      metadata: JSON.stringify({
        principalId: 'usr_1',
        cancellation_status: 'CANCELLATION_PENDING'
      })
    });
    paymentGatewayService.setDbClient(mockDb);

    const lifecycle = await paymentGatewayService.getCustomerBillingLifecycleState('usr_1');
    assert.equal(lifecycle.latestSubscriptionLifecycle.state, 'CANCELLATION_PENDING');
    assert.equal(lifecycle.activeSubscription?.cancellationPending, true);
    assert.equal(lifecycle.activeSubscription?.cancellationImmediate, false);
  });

  it('6. Fails closed on Razorpay HTTP 404 (does NOT mark subscription cancelled)', async () => {
    const mockDb = seedActiveRazorpaySub();
    paymentGatewayService.setDbClient(mockDb);

    global.fetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' } }),
        { status: 404 }
      )) as any;

    const res = await paymentGatewayService.cancelSubscription('usr_1');
    assert.equal(res.success, false);
    assert.equal(res.gatewayCancelled, false);

    const sub = mockDb._data.subscriptions[0];
    assert.equal(sub.status, 'active');
    assert.equal(sub.cancel_at_period_end, false);
    assert.equal(JSON.parse(sub.metadata).cancellation_status, 'CANCELLATION_FAILED');
  });

  it('7. Does NOT false-match Razorpay HTTP 400 non-terminal cancellation errors', async () => {
    const mockDb = seedActiveRazorpaySub();
    paymentGatewayService.setDbClient(mockDb);

    global.fetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description: 'Cannot cancel: scheduled cancellation already exists' } }),
        { status: 400 }
      )) as any;

    const res = await paymentGatewayService.cancelSubscription('usr_1');
    assert.equal(res.success, false);
    assert.equal(res.gatewayCancelled, false);

    const sub = mockDb._data.subscriptions[0];
    assert.equal(sub.status, 'active');
    assert.equal(sub.cancel_at_period_end, false);
  });

  it('8. Deduplicates concurrent cancelSubscription calls for the same principal', async () => {
    const mockDb = seedActiveRazorpaySub();
    paymentGatewayService.setDbClient(mockDb);

    let fetchCount = 0;
    global.fetch = (async () => {
      fetchCount++;
      await new Promise((r) => setTimeout(r, 25));
      return new Response(
        JSON.stringify({
          id: 'sub_test123',
          status: 'active',
          has_scheduled_changes: true,
          change_scheduled_at: 1798223400
        }),
        { status: 200 }
      );
    }) as any;

    const [res1, res2] = await Promise.all([
      paymentGatewayService.cancelSubscription('usr_1'),
      paymentGatewayService.cancelSubscription('usr_1')
    ]);
    assert.equal(fetchCount, 1, 'Concurrent calls must share a single in-flight gateway request');
    assert.equal(res1.success, true);
    assert.equal(res2.success, true);
  });

  it('9. Projects sandboxCancelled onto activeSubscription in getCustomerBillingLifecycleState', async () => {
    const mockDb = seedActiveRazorpaySub({
      cancel_at_period_end: true,
      metadata: JSON.stringify({
        principalId: 'usr_1',
        cancellation_status: 'CANCELLATION_PENDING',
        sandboxCancelled: true
      })
    });
    paymentGatewayService.setDbClient(mockDb);

    const lifecycle = await paymentGatewayService.getCustomerBillingLifecycleState('usr_1');
    assert.equal(lifecycle.activeSubscription?.sandboxCancelled, true);
  });
});
