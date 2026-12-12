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

  it('1. Sends boolean cancel_at_cycle_end: false and verifies matching terminal cancellation', async () => {
    const mockDb = seedActiveRazorpaySub();
    paymentGatewayService.setDbClient(mockDb);

    let capturedBody: any = null;
    global.fetch = (async (_url: any, init: any) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          id: 'sub_test123',
          status: 'cancelled', has_scheduled_changes: false, charge_at: null
        }),
        { status: 200 }
      );
    }) as any;

    const res = await paymentGatewayService.cancelSubscription('usr_1');
    assert.equal(res.success, true);
    assert.equal(res.gatewayCancelled, true);
    assert.strictEqual(capturedBody.cancel_at_cycle_end, false, 'cancel_at_cycle_end must be boolean false');

    const sub = mockDb._data.subscriptions[0];
    const meta = JSON.parse(sub.metadata);
    assert.equal(sub.status, 'cancelled');
    assert.equal(sub.cancel_at_period_end, true);
    assert.equal(meta.cancellation_status, 'CANCELLATION_CONFIRMED');
    assert.equal(meta.gateway_subscription_status, 'CANCELLED');
    assert.equal(meta.hadPaidSubscription, true);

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
          status: 'cancelled', has_scheduled_changes: false, charge_at: null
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

  // PROVIDER_CONTRACT_CERT_20261204
  const rejectedProviderResponses = [
    {
      name: 'Rejects mismatched terminal subscription identity',
      body: JSON.stringify({
        id: 'sub_wrong_account',
        status: 'cancelled'
      })
    },
    {
      name: 'Rejects active status even with generic scheduled changes',
      body: JSON.stringify({
        id: 'sub_test123',
        status: 'active',
        has_scheduled_changes: true
      })
    },
    {
      name: 'Rejects malformed cancellation JSON',
      body: '{invalid-json'
    }
  ];

  for (const scenario of rejectedProviderResponses) {
    it(scenario.name, async () => {
      const mockDb = seedActiveRazorpaySub();
      paymentGatewayService.setDbClient(mockDb);

      const originalPeriodEnd =
        mockDb._data.subscriptions[0].current_period_end;

      let calls = 0;

      global.fetch = (async (url: any, init: any) => {
        calls++;

        assert.equal(
          String(url),
          'https://api.razorpay.com/v1/subscriptions/sub_test123/cancel'
        );

        assert.equal(init.method, 'POST');

        assert.deepEqual(
          JSON.parse(String(init.body)),
          { cancel_at_cycle_end: false }
        );

        return new Response(scenario.body, { status: 200 });
      }) as any;

      const result =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.equal(calls, 1);
      assert.equal(result.success, false);
      assert.equal(result.gatewayCancelled, false);

      const sub = mockDb._data.subscriptions[0];

      assert.equal(sub.status, 'active');
      assert.equal(sub.cancel_at_period_end, false);
      assert.equal(sub.current_period_end, originalPeriodEnd);

      assert.equal(
        JSON.parse(sub.metadata).cancellation_status,
        'CANCELLATION_FAILED'
      );
    });
  }

  // FINAL_TARGETED_SECURITY_20261204

  for (const verification of [
    {
      label: 'matching terminal subscription',
      response: { id: 'sub_test123', status: 'cancelled' },
      accepted: true
    },
    {
      label: 'matching active subscription',
      response: { id: 'sub_test123', status: 'active' },
      accepted: false
    },
    {
      label: 'mismatched terminal subscription',
      response: { id: 'sub_other_account', status: 'cancelled' },
      accepted: false
    }
  ]) {
    it(`Final security: Razorpay HTTP 400 requires GET verification - ${verification.label}`, async () => {
      const mockDb = seedActiveRazorpaySub();
      paymentGatewayService.setDbClient(mockDb);

      const originalEnd =
        mockDb._data.subscriptions[0].current_period_end;

      const requests: Array<{ url: string; method: string }> = [];

      global.fetch = (async (url: any, init: any) => {
        requests.push({
          url: String(url),
          method: init?.method || 'GET'
        });

        if (requests.length === 1) {
          return new Response(
            JSON.stringify({
              error: {
                description: 'Subscription is already cancelled'
              }
            }),
            { status: 400 }
          );
        }

        if (requests.length === 2) {
          return new Response(
            JSON.stringify(verification.response),
            { status: 200 }
          );
        }

        throw new Error('Unexpected provider request');
      }) as any;

      const result =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.deepEqual(requests, [
        {
          url: 'https://api.razorpay.com/v1/subscriptions/sub_test123/cancel',
          method: 'POST'
        },
        {
          url: 'https://api.razorpay.com/v1/subscriptions/sub_test123',
          method: 'GET'
        }
      ]);

      assert.equal(result.success, verification.accepted);
      assert.equal(result.gatewayCancelled, verification.accepted);

      const sub = mockDb._data.subscriptions[0];

      assert.equal(
        sub.status,
        verification.accepted ? 'cancelled' : 'active'
      );

      assert.equal(
        sub.cancel_at_period_end,
        verification.accepted
      );

      assert.equal(sub.current_period_end, originalEnd);
    });
  }

  for (const verification of [
    {
      label: 'matching terminal identity',
      response: {
        subscription_id: 'cf_test_subscription',
        subscription_status: 'CANCELLED'
      },
      accepted: true
    },
    {
      label: 'mismatched terminal identity',
      response: {
        subscription_id: 'cf_other_account',
        subscription_status: 'CANCELLED'
      },
      accepted: false
    },
    {
      label: 'missing terminal identity',
      response: {
        subscription_status: 'CANCELLED'
      },
      accepted: false
    }
  ]) {
    it(`Final security: Cashfree validates ${verification.label}`, async () => {
      process.env.CASHFREE_APP_ID = 'cf_test_mock_unit';
      process.env.CASHFREE_SECRET_KEY = 'mock_unit_secret';
      process.env.CASHFREE_ENV = 'TEST';

      const mockDb = seedActiveRazorpaySub({
        gateway: 'cashfree',
        gateway_subscription_id: 'cf_test_subscription'
      });

      paymentGatewayService.setDbClient(mockDb);

      const originalEnd =
        mockDb._data.subscriptions[0].current_period_end;

      const requests: Array<{
        url: string;
        method: string;
        body: any
      }> = [];

      global.fetch = (async (url: any, init: any) => {
        requests.push({
          url: String(url),
          method: init?.method || 'GET',
          body: init?.body ? JSON.parse(String(init.body)) : null
        });

        return new Response(
          JSON.stringify(verification.response),
          { status: 200 }
        );
      }) as any;

      const result =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.deepEqual(requests[0], {
        url: 'https://sandbox.cashfree.com/pg/subscriptions/cf_test_subscription/manage',
        method: 'POST',
        body: {
          subscription_id: 'cf_test_subscription',
          action: 'CANCEL'
        }
      });

      const sub = mockDb._data.subscriptions[0];
      const meta = JSON.parse(sub.metadata);

      if (verification.accepted) {
        assert.equal(result.success, true);
        assert.equal(result.gatewayCancelled, true);
        assert.equal(sub.status, 'cancelled');
        assert.equal(meta.cancellation_status, 'CANCELLATION_CONFIRMED');
      } else {
        assert.notEqual(
          meta.cancellation_status,
          'CANCELLATION_CONFIRMED'
        );

        assert.equal(sub.status, 'active');
      }

      assert.equal(sub.current_period_end, originalEnd);
    });
  }

  it('Final security: authenticated unpaid cancellation cannot create paid history or period-end entitlement', async () => {
    const mockDb = seedActiveRazorpaySub({
      status: 'authenticated',
      metadata: JSON.stringify({
        principalId: 'usr_1',
        auth_payment_id: 'pay_auth_only',
        fulfilledCycle: 0
      })
    });

    paymentGatewayService.setDbClient(mockDb);

    global.fetch = (async () => new Response(
      JSON.stringify({
        id: 'sub_test123',
        status: 'cancelled',
        charge_at: null
      }),
      { status: 200 }
    )) as any;

    const result =
      await paymentGatewayService.cancelSubscription('usr_1');

    assert.equal(result.success, true);

    const sub = mockDb._data.subscriptions[0];
    const meta = JSON.parse(sub.metadata);

    assert.equal(sub.status, 'cancelled');
    assert.equal(meta.hadPaidSubscription, false);
    assert.equal(meta.lifecycleStage, 'UNPAID_CHECKOUT_CANCELLED');
    assert.equal(sub.cancel_at_period_end, false);

    const lifecycle =
      await paymentGatewayService.getCustomerBillingLifecycleState('usr_1');

    assert.equal(lifecycle.activeSubscription, null);
  });

  for (const runtime of ['production', 'preview']) {
    it(`Final security: unauthorized cancellation simulation is blocked in ${runtime}`, async () => {
      delete process.env.RAZORPAY_KEY_ID;
      delete process.env.RAZORPAY_KEY_SECRET;
      delete process.env.CASHFREE_APP_ID;
      delete process.env.CASHFREE_SECRET_KEY;

      process.env.VERCEL = '1';
      process.env.VERCEL_ENV = runtime;

      process.env.AIRA_ENVIRONMENT =
        runtime === 'production' ? 'production' : 'staging';

      process.env.NODE_ENV = 'production';
      process.env.AIRA_ENABLE_TEST_FULFILLMENT = 'true';
      process.env.AIRA_STAGING_SANDBOX_REHEARSAL_ENABLED = 'false';

      const mockDb = seedActiveRazorpaySub();
      paymentGatewayService.setDbClient(mockDb);

      global.fetch = (async () => {
        throw new Error('No provider request permitted');
      }) as any;

      const result =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.equal(result.success, false);
      assert.equal(result.gatewayCancelled, false);

      const sub = mockDb._data.subscriptions[0];

      assert.equal(sub.status, 'active');
      assert.equal(sub.cancel_at_period_end, false);

      assert.notEqual(
        JSON.parse(sub.metadata).sandboxCancelled,
        true
      );
    });
  }

  // TIMEOUT_ACCEPTANCE_20261204

  for (const gateway of ['razorpay', 'cashfree'] as const) {

    function prepareTimeoutFixture() {
      const gatewayId = gateway === 'razorpay'
        ? 'sub_test123'
        : 'cf_timeout_test';

      if (gateway === 'cashfree') {
        process.env.CASHFREE_APP_ID = 'cf_mock_timeout';
        process.env.CASHFREE_SECRET_KEY = 'cf_mock_secret';
        process.env.CASHFREE_ENV = 'TEST';
      }

      const mockDb = seedActiveRazorpaySub({
        gateway,
        gateway_subscription_id: gatewayId
      });

      paymentGatewayService.setDbClient(mockDb);

      const getUrl = gateway === 'razorpay'
        ? `https://api.razorpay.com/v1/subscriptions/${gatewayId}`
        : `https://sandbox.cashfree.com/pg/subscriptions/${gatewayId}`;

      const postUrl = gateway === 'razorpay'
        ? `${getUrl}/cancel`
        : `${getUrl}/manage`;

      const providerResponse = (
        status: string,
        identity = gatewayId
      ) => new Response(JSON.stringify(
        gateway === 'razorpay'
          ? { id: identity, status: status.toLowerCase() }
          : { subscription_id: identity, subscription_status: status }
      ), { status: 200 });

      return {
        mockDb,
        gatewayId,
        getUrl,
        postUrl,
        providerResponse
      };
    }

    it(`Timeout security: ${gateway} confirms matching terminal GET after timeout`, async () => {
      const {
        mockDb,
        getUrl,
        postUrl,
        providerResponse
      } = prepareTimeoutFixture();

      const originalEnd =
        mockDb._data.subscriptions[0].current_period_end;

      const requests: string[] = [];

      global.fetch = (async (url: any, init: any) => {
        const method = init?.method || 'GET';

        requests.push(`${method} ${String(url)}`);

        if (method === 'POST') {
          throw new Error('Simulated provider timeout');
        }

        return providerResponse('CANCELLED');
      }) as any;

      const result =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.deepEqual(requests, [
        `POST ${postUrl}`,
        `GET ${getUrl}`
      ]);

      assert.equal(result.success, true);
      assert.equal(result.gatewayCancelled, true);

      const sub = mockDb._data.subscriptions[0];
      const meta = JSON.parse(sub.metadata);

      assert.equal(sub.status, 'cancelled');
      assert.equal(sub.cancel_at_period_end, true);
      assert.equal(sub.current_period_end, originalEnd);
      assert.equal(meta.cancellation_status, 'CANCELLATION_CONFIRMED');
      assert.notEqual(meta.cancellationOutcomeUnknown, true);
    });

    it(`Timeout security: ${gateway} blocks another POST while outcome is unknown`, async () => {
      const {
        mockDb,
        getUrl,
        postUrl
      } = prepareTimeoutFixture();

      const originalEnd =
        mockDb._data.subscriptions[0].current_period_end;

      const requests: string[] = [];

      global.fetch = (async (url: any, init: any) => {
        const method = init?.method || 'GET';

        requests.push(`${method} ${String(url)}`);

        throw new Error('Simulated network unavailable');
      }) as any;

      const first =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.equal(first.success, false);
      assert.equal(first.gatewayCancelled, false);

      const second =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.equal(second.success, false);
      assert.equal(second.gatewayCancelled, false);

      assert.deepEqual(requests, [
        `POST ${postUrl}`,
        `GET ${getUrl}`,
        `GET ${getUrl}`
      ]);

      const sub = mockDb._data.subscriptions[0];
      const meta = JSON.parse(sub.metadata);

      assert.equal(sub.status, 'active');
      assert.equal(sub.cancel_at_period_end, false);
      assert.equal(sub.current_period_end, originalEnd);
      assert.equal(meta.cancellationOutcomeUnknown, true);

      const lifecycle =
        await paymentGatewayService.getCustomerBillingLifecycleState('usr_1');

      assert.ok(lifecycle.activeSubscription);
      assert.equal(lifecycle.activeSubscription?.planId, 'pro');
    });

    it(`Timeout security: ${gateway} permits retry only after matching active GET`, async () => {
      const {
        mockDb,
        getUrl,
        postUrl,
        providerResponse
      } = prepareTimeoutFixture();

      const originalEnd =
        mockDb._data.subscriptions[0].current_period_end;

      const requests: string[] = [];

      global.fetch = (async (url: any, init: any) => {
        const method = init?.method || 'GET';

        requests.push(`${method} ${String(url)}`);

        if (requests.length === 1) {
          return new Response('Upstream unavailable', { status: 503 });
        }

        if (requests.length === 2 || requests.length === 3) {
          return providerResponse('ACTIVE');
        }

        if (requests.length === 4) {
          return providerResponse('CANCELLED');
        }

        throw new Error('Unexpected provider request');
      }) as any;

      const first =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.equal(first.success, false);

      const retry =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.equal(retry.success, true);
      assert.equal(retry.gatewayCancelled, true);

      assert.deepEqual(requests, [
        `POST ${postUrl}`,
        `GET ${getUrl}`,
        `GET ${getUrl}`,
        `POST ${postUrl}`
      ]);

      const sub = mockDb._data.subscriptions[0];
      const meta = JSON.parse(sub.metadata);

      assert.equal(sub.status, 'cancelled');
      assert.equal(sub.current_period_end, originalEnd);
      assert.equal(meta.cancellation_status, 'CANCELLATION_CONFIRMED');
      assert.notEqual(meta.cancellationOutcomeUnknown, true);
    });

    it(`Timeout security: ${gateway} rejects mismatched identity during reconciliation`, async () => {
      const {
        mockDb,
        getUrl,
        postUrl,
        providerResponse
      } = prepareTimeoutFixture();

      const requests: string[] = [];

      global.fetch = (async (url: any, init: any) => {
        const method = init?.method || 'GET';

        requests.push(`${method} ${String(url)}`);

        if (method === 'POST') {
          return new Response('Upstream unavailable', { status: 503 });
        }

        return providerResponse('CANCELLED', 'unrelated_subscription');
      }) as any;

      const result =
        await paymentGatewayService.cancelSubscription('usr_1');

      assert.equal(result.success, false);
      assert.equal(result.gatewayCancelled, false);

      assert.deepEqual(requests, [
        `POST ${postUrl}`,
        `GET ${getUrl}`
      ]);

      const sub = mockDb._data.subscriptions[0];
      const meta = JSON.parse(sub.metadata);

      assert.equal(sub.status, 'active');
      assert.equal(sub.cancel_at_period_end, false);
      assert.equal(meta.cancellationOutcomeUnknown, true);
    });
  }
});
