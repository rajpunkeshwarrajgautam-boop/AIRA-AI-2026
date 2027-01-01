import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const evidence =
  'D:/AIRA-CERT-EVIDENCE/DEFECT-D-20261206';

const origin = 'http://127.0.0.1:4181';

const user = {
  id: 'principal_c_browser',
  name: 'Synthetic Billing User',
  email: 'billing-fixture@example.invalid'
};

const historicalVisa = {
  id: 'pm_old_visa',
  gateway: 'razorpay',
  methodType: 'card',
  displayLabel: 'Visa ending in 5640',
  last4: '5640',
  brand: 'Visa',
  mandateStatus: 'superseded',
  isDefault: false
};

const verifiedUpi = {
  id: 'pm_current_upi',
  gateway: 'cashfree',
  methodType: 'upi',
  maskedUpi: 'te***@upi',
  displayLabel: 'UPI (te***@upi)',
  mandateStatus: 'active'
};


function fixtures(scenario) {
  const paid = !scenario.expired;
  const plan = paid ? 'pro' : 'free';
  const end = Date.now() + 86400000;

  const current = paid ? {
    subscriptionId: 'sub_current_pro',
    gateway: 'cashfree',
    method: scenario.method,
    autoRenewalStatus: scenario.renewal,
    cancellationPending: scenario.pending
  } : null;

  const history = [historicalVisa];

  if (scenario.method) {
    history.push(scenario.method);
  }

  const lifecycleState = scenario.expired
    ? 'EXPIRED'
    : scenario.pending
      ? 'CANCELLATION_PENDING'
      : scenario.renewal === 'cancelled'
        ? 'ACTIVE_CANCEL_SCHEDULED'
        : 'ACTIVE_RENEWING';

  const summary = {
    principalId: user.id,
    planId: plan,
    planName: paid ? 'AIRA Pro' : 'AIRA Free',
    subscriptionStatus: paid ? 'active' : 'none',
    availableCredits: paid ? 10600 : 100,
    lifetimeGranted: 10600,
    lifetimeSpent: 0,
    dailyChatsUsed: 0,
    dailyChatLimit: paid ? 150 : 15,
    monthlyUnitsUsed: 0,
    monthlyUnitLimit: paid ? 2000 : 100,
    reasoningBoostsUsed: 0,
    reasoningBoostLimit: paid ? 200 : 5,
    checkoutAvailable: true,
    billingStatus: 'sandbox_rehearsal',
    currentSubscriptionPaymentMethod: current,
    paymentMethods: history,
    billingProfile: {
      country: 'IN',
      stateCode: '09',
      accountType: 'individual'
    },
    activeSubscription: paid ? {
      id: 'sub_current_pro',
      planId: 'pro',
      gateway: 'cashfree',
      status: scenario.renewal === 'cancelled' &&
        !scenario.pending ? 'cancelled' : 'active',
      cancelAtPeriodEnd: scenario.renewal === 'cancelled',
      autoRenewalStatus: scenario.renewal,
      cancellationPending: scenario.pending,
      cancellationFailed: false,
      cancellationImmediate:
        scenario.renewal === 'cancelled' && !scenario.pending,
      currentPeriodEnd: end
    } : null,
    pendingSubscription: null,
    subscriptionLifecycle: {
      state: lifecycleState,
      planId: 'pro',
      planName: 'AIRA Pro',
      gateway: 'cashfree',
      currentPeriodEnd: end
    }
  };

  const entitlements = {
    plan,
    subscriptionStatus: paid ? 'active' : 'none',
    availableCredits: paid ? 10600 : 100,
    dailyStandardChatRemaining: paid ? 150 : 15,
    dailyStandardChatLimit: paid ? 150 : 15,
    monthlyStandardChatUnitsRemaining: paid ? 2000 : 100,
    monthlyStandardChatUnitsLimit: paid ? 2000 : 100,
    reasoningBoostsRemaining: paid ? 200 : 5,
    reasoningBoostsLimit: paid ? 200 : 5,
    checkoutAvailable: true,
    billingStatus: 'sandbox_rehearsal'
  };

  return { summary, entitlements, plan };
}



const scenarios = [
  {
    id: 'D16',
    kind: 'success',
    code: 200,
    paid: true,
    plan: 'pro',
    gateway: 'cashfree',
    response: {
      reconciled: true,
      status: 'active',
      paidEvidence: true,
      planId: 'pro',
      gateway: 'cashfree',
      message: 'Payment confirmed. Your subscription is active.'
    },
    expected: 'Payment confirmed. Your AIRA Pro subscription is active.'
  },
  {
    id: 'D17',
    kind: 'success',
    code: 200,
    paid: true,
    plan: 'plus',
    gateway: 'razorpay',
    response: {
      reconciled: true,
      status: 'active',
      paidEvidence: true,
      planId: 'plus',
      gateway: 'razorpay'
    },
    expected: 'Payment confirmed. Your AIRA Plus subscription is active.'
  },
  {
    id: 'D18',
    kind: 'pending',
    code: 200,
    paid: false,
    response: {
      reconciled: false,
      status: 'active',
      paidEvidence: false
    },
    expected: 'Subscription status is active, but paid fulfillment could not be confirmed. Verification is required.'
  },
  {
    id: 'D19',
    kind: 'pending',
    code: 200,
    paid: false,
    mandate: true,
    response: {
      reconciled: false,
      status: 'pending',
      paidEvidence: false,
      hasAuthorizedMandate: true,
      message: 'Mandate authorized; awaiting settled full subscription charge webhook before activation.'
    },
    expected: 'Mandate authorized; awaiting settled full subscription charge webhook before activation.'
  },
  {
    id: 'D20',
    kind: 'pending',
    code: 200,
    paid: false,
    response: {
      reconciled: false,
      status: 'ambiguous_timeout',
      message: 'Provider verification remains incomplete.'
    },
    expected: 'Provider verification remains incomplete.'
  },
  {
    id: 'D21',
    kind: 'error',
    code: 503,
    paid: false,
    response: {
      error: 'Reconciliation service temporarily unavailable.'
    },
    expected: 'Reconciliation service temporarily unavailable.'
  },
  {
    id: 'D22',
    kind: 'info',
    code: 200,
    paid: false,
    response: {
      reconciled: true,
      status: 'cancelled',
      message: 'Checkout cancellation confirmed.'
    },
    expected: 'Checkout cancellation confirmed.'
  },
  {
    id: 'D23',
    kind: 'pending',
    code: 200,
    paid: false,
    malformed: true,
    expected: 'Payment verification is incomplete.'
  }
];

let server;
let browser;

const results = [];
const blockedExternal = [];
const forbiddenMutations = [];
const unknownRoutes = [];
const pageErrors = [];

try {
  server = await createServer({
    configFile: false,
    server: {
      host: '127.0.0.1',
      port: 4181,
      strictPort: true,
      proxy: {}
    }
  });

  await server.listen();

  browser = await chromium.launch({
    channel: 'msedge',
    headless: true
  });

  for (const scenario of scenarios) {
    const subId = 'sub_defect_d_browser';

    const fixture = fixtures({
      expired: !scenario.paid,
      renewal: 'active',
      pending: false,
      method: null
    });

    const plan = scenario.paid
      ? scenario.plan
      : 'free';

    fixture.plan = plan;
    fixture.summary.planId = plan;
    fixture.entitlements.plan = plan;

    fixture.summary.planName =
      plan === 'pro' ? 'AIRA Pro' :
      plan === 'plus' ? 'AIRA Plus' : 'AIRA Free';

    if (plan === 'plus') {
      Object.assign(fixture.entitlements, {
        availableCredits: 3100,
        dailyStandardChatLimit: 50,
        dailyStandardChatRemaining: 50,
        reasoningBoostsLimit: 50,
        reasoningBoostsRemaining: 50
      });
    }

    if (scenario.paid) {
      fixture.summary.activeSubscription.id = subId;
      fixture.summary.activeSubscription.planId = plan;
      fixture.summary.activeSubscription.gateway =
        scenario.gateway;

      fixture.summary.currentSubscriptionPaymentMethod = {
        subscriptionId: subId,
        gateway: scenario.gateway,
        method: null,
        autoRenewalStatus: 'active',
        cancellationPending: false
      };
    } else {
      fixture.summary.activeSubscription = null;
      fixture.summary.currentSubscriptionPaymentMethod = null;
      fixture.summary.subscriptionLifecycle = null;
    }

    if (scenario.mandate) {
      fixture.summary.pendingSubscription = {
        id: subId,
        planId: 'pro',
        gateway: 'cashfree',
        status: 'pending',
        hasAuthorizedMandate: true,
        authorizationStatus: 'ACTIVE',
        gatewaySubscriptionStatus: 'ACTIVE',
        immediateAuthChargeExpected: true,
        canCancelPending: true,
        amountMinorUnits: 99900,
        currency: 'INR'
      };
    }

    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      serviceWorkers: 'block'
    });

    let reconciliationCalls = 0;
    let summaryCalls = 0;
    let invoiceCalls = 0;

    try {
      await context.addInitScript(({ origin, subId }) => {
        if (location.origin === origin) {
          sessionStorage.setItem(
            'aira_cashfree_return_sub',
            JSON.stringify({ subId })
          );
        }
      }, { origin, subId });

      await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());

        if (url.origin !== origin) {
          blockedExternal.push(url.origin);
          return route.abort();
        }

        const reply = (body, status = 200) =>
          route.fulfill({
            status,
            contentType: 'application/json',
            body: JSON.stringify(body)
          });

        // The only permitted POST is intercepted locally.
        // It never reaches an actual billing server.

        if (
          req.method() === 'POST' &&
          url.pathname ===
            `/api/billing/subscriptions/${subId}/reconcile`
        ) {
          reconciliationCalls++;

          assert.deepEqual(req.postDataJSON(), {});

          if (scenario.malformed) {
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: '{invalid-json'
            });
          }

          return reply(scenario.response, scenario.code);
        }

        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) {
          forbiddenMutations.push({
            method: req.method(),
            path: url.pathname
          });

          return reply({ error: 'MUTATION_BLOCKED' }, 403);
        }

        if (!url.pathname.startsWith('/api/')) {
          return route.continue();
        }

        switch (url.pathname) {
          case '/api/auth/session':
            return reply({
              status: 'AUTHENTICATED',
              user,
              session: {
                user,
                token: 'bff_session'
              },
              csrfToken: 'synthetic-browser-csrf'
            });

          case '/api/auth/providers':
            return reply({
              providers: [{ provider: 'google' }]
            });

          case '/api/billing/summary':
            summaryCalls++;
            return reply(fixture.summary);

          case '/api/billing/entitlements':
            return reply(fixture.entitlements);

          case '/api/billing/invoices':
            invoiceCalls++;
            return reply({ invoices: [] });

          case '/api/billing/credit-notes':
            return reply({ creditNotes: [] });

          case '/api/billing/profile':
          case '/api/billing/tax-profile':
            return reply({
              profile: fixture.summary.billingProfile,
              countries: [],
              jurisdictions: []
            });

          case '/api/billing/plans':
            return reply({
              plans: [],
              checkoutAvailable: true,
              internationalUsdEnabled: false
            });

          case '/api/billing/payment-methods':
            return reply({
              paymentMethods: fixture.summary.paymentMethods
            });

          default:
            unknownRoutes.push(url.pathname);
            return reply({ error: 'UNMOCKED_ROUTE' }, 501);
        }
      });

      const page = await context.newPage();

      page.on('pageerror', err => {
        pageErrors.push({
          scenario: scenario.id,
          message: err.message
        });
      });

      await page.goto(
        `${origin}/.defect-d-browser/index.html?panel=settings&tier=${plan === 'free' ? 'free' : 'pro'}`
      );

      const notice = page.locator(
        `[data-reconciliation-outcome="${scenario.kind}"]`
      );

      await notice.waitFor({
        state: 'visible',
        timeout: 15000
      });

      assert.equal(
        (await notice.innerText()).trim(),
        scenario.expected
      );

      assert.equal(
        await notice.getAttribute('role'),
        scenario.kind === 'error' ? 'alert' : 'status'
      );

      const parent = notice.locator('..');
      const parentClass = await parent.getAttribute('class');

      if (scenario.kind === 'success') {
        assert.match(parentClass, /bg-emerald-500/);
        assert.doesNotMatch(parentClass, /bg-amber-500/);
      } else if (scenario.kind === 'pending') {
        assert.match(parentClass, /bg-amber-500/);
      } else if (scenario.kind === 'error') {
        assert.match(parentClass, /bg-red-500/);
      } else {
        assert.doesNotMatch(parentClass, /bg-emerald-500/);
      }

      if (scenario.kind !== 'success') {
        assert.equal(
          await page.locator(
            '[data-reconciliation-outcome="success"]'
          ).count(),
          0
        );
      }

      if (scenario.mandate) {
        await page.getByText(
          /Authorized Mandate Pending Settlement/
        ).waitFor({ state: 'visible', timeout: 10000 });
      }

      // Verify the callback token is consumed.

      assert.equal(
        await page.evaluate(() =>
          sessionStorage.getItem('aira_cashfree_return_sub')
        ),
        null
      );

      await notice.scrollIntoViewIfNeeded();

      await page.screenshot({
        path: `${evidence}/${scenario.id}-reconciliation.png`,
        fullPage: true
      });

      assert.equal(reconciliationCalls, 1);
      assert.ok(summaryCalls >= 1);
      assert.ok(invoiceCalls >= 1);

      assert.equal(
        pageErrors.filter(e => e.scenario === scenario.id).length,
        0
      );

      results.push({
        id: scenario.id,
        outcome: scenario.kind,
        reconciliationCalls,
        summaryCalls,
        invoiceCalls
      });

      console.log(
        `PASS ${scenario.id} - ${scenario.kind}: ${scenario.expected}`
      );

    } finally {
      await context.close();
    }
  }

  assert.equal(results.length, scenarios.length);
  assert.deepEqual(forbiddenMutations, []);
  assert.deepEqual(unknownRoutes, []);
  assert.deepEqual(pageErrors, []);

  console.log(JSON.stringify({
    status: 'PASS',
    passed: results.length,
    results,
    blockedExternal,
    forbiddenMutations,
    unknownRoutes,
    pageErrors
  }, null, 2));

  console.log('DEFECT D MOUNTED CALLBACK ACCEPTANCE: 8/8 PASS');

} catch (err) {
  console.error(err);

  console.error(JSON.stringify({
    completed: results,
    blockedExternal,
    forbiddenMutations,
    unknownRoutes,
    pageErrors
  }, null, 2));

  process.exitCode = 1;

} finally {
  if (browser) await browser.close();
  if (server) await server.close();
}