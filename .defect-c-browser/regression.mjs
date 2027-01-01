import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const evidence =
  'D:/AIRA-CERT-EVIDENCE/DEFECT-C-20261205';

const origin = 'http://127.0.0.1:4180';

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

const scenarios = [
  {
    id: 'C19',
    name: 'Missing current payment details',
    method: null,
    renewal: 'active',
    pending: false,
    expired: false,
    expected: 'Cashfree - Payment details unavailable - Auto-renewal active'
  },
  {
    id: 'C20',
    name: 'Verified Cashfree UPI',
    method: verifiedUpi,
    renewal: 'active',
    pending: false,
    expired: false,
    expected: 'Cashfree - UPI (te***@upi) - Auto-renewal active'
  },
  {
    id: 'C21',
    name: 'Cancelled paid subscription',
    method: null,
    renewal: 'cancelled',
    pending: false,
    expired: false,
    expected: 'Cashfree - Payment details unavailable - Renewal cancelled'
  },
  {
    id: 'C22',
    name: 'Cancellation pending',
    method: verifiedUpi,
    renewal: 'cancelled',
    pending: true,
    expired: false,
    expected: 'Cashfree - UPI (te***@upi) - Cancellation pending'
  },
  {
    id: 'C23',
    name: 'Expired subscription',
    method: null,
    renewal: 'cancelled',
    pending: false,
    expired: true,
    expected: 'No current subscription payment method'
  }
];

let server;
let browser;

const results = [];
const blockedExternal = [];
const blockedMutations = [];
const unknownApiRoutes = new Set();
const pageErrors = [];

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

try {
  server = await createServer({
    configFile: false,
    server: {
      host: '127.0.0.1',
      port: 4180,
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
    const fixture = fixtures(scenario);

    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      serviceWorkers: 'block'
    });

    try {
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

        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) {
          blockedMutations.push({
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
            return reply(fixture.summary);

          case '/api/billing/entitlements':
            return reply(fixture.entitlements);

          case '/api/billing/invoices':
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
              checkoutAvailable: true,
              internationalUsdEnabled: false,
              plans: []
            });

          case '/api/billing/payment-methods':
            return reply({
              paymentMethods: fixture.summary.paymentMethods
            });

          default:
            unknownApiRoutes.add(url.pathname);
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

      // Test the real AccountBillingModal.
      await page.goto(
        `${origin}/.defect-c-browser/index.html?panel=account&tier=${fixture.plan}`
      );

      const accountDialog = page.getByRole('dialog');

      await accountDialog.waitFor({
        state: 'visible',
        timeout: 15000
      });

      await page.getByText('Financial Ledger Protection', {
        exact: true
      }).waitFor({
        state: 'visible',
        timeout: 15000
      });

      if (scenario.expired) {
        assert.equal(
          await accountDialog.getByText(
            'Current subscription payment',
            { exact: true }
          ).count(),
          0
        );
      } else {
        await accountDialog.getByText(scenario.expected, {
          exact: true
        }).waitFor({
          state: 'visible',
          timeout: 15000
        });
      }

      // An obsolete card must never be used in the
      // account panel's current-payment display.
      assert.equal(
        await accountDialog.getByText(
          historicalVisa.displayLabel,
          { exact: true }
        ).count(),
        0
      );

      await page.screenshot({
        path: `${evidence}/${scenario.id}-account.png`,
        fullPage: true
      });

      // Test the real SettingsModal with the same fixture.
      await page.goto(
        `${origin}/.defect-c-browser/index.html?panel=settings&tier=${fixture.plan}`
      );

      await page.getByRole('heading', {
        name: 'Payment methods and history',
        exact: true
      }).waitFor({
        state: 'visible',
        timeout: 15000
      });

      await page.getByText(scenario.expected, {
        exact: true
      }).waitFor({
        state: 'visible',
        timeout: 15000
      });

      await page.getByText('Payment method history', {
        exact: true
      }).waitFor({
        state: 'visible',
        timeout: 15000
      });

      await page.getByText(historicalVisa.displayLabel, {
        exact: true
      }).waitFor({
        state: 'visible',
        timeout: 15000
      });

      const currentSection = page.getByText(
        'Current subscription payment',
        { exact: true }
      ).locator('..');

      const currentText = await currentSection.innerText();

      assert.doesNotMatch(currentText, /Visa|5640/);
      assert.ok(currentText.includes(scenario.expected));

      const historyCard = page.getByText(
        historicalVisa.displayLabel,
        { exact: true }
      ).locator('..');

      assert.match(
        await historyCard.innerText(),
        /superseded/i
      );

      await page.getByRole('heading', {
        name: 'Payment methods and history',
        exact: true
      }).scrollIntoViewIfNeeded();

      await page.screenshot({
        path: `${evidence}/${scenario.id}-settings.png`,
        fullPage: true
      });

      assert.equal(
        pageErrors.filter(error =>
          error.scenario === scenario.id
        ).length,
        0
      );

      results.push(scenario.id);

      console.log(
        `PASS ${scenario.id} - ${scenario.name}: account + settings`
      );

    } finally {
      await context.close();
    }
  }

  assert.equal(results.length, 5);
  assert.equal(blockedMutations.length, 0);

  console.log(JSON.stringify({
    status: 'PASS',
    passedScenarios: results.length,
    mountedPanelChecks: results.length * 2,
    scenarios: results,
    blockedExternal,
    blockedMutations,
    unknownApiRoutes: [...unknownApiRoutes],
    pageErrors
  }, null, 2));

  console.log('DEFECT C MOUNTED UI: 5/5 PASS');

} catch (err) {
  console.error(err);

  console.error(JSON.stringify({
    completedScenarios: results,
    pageErrors,
    blockedExternal,
    blockedMutations,
    unknownApiRoutes: [...unknownApiRoutes]
  }, null, 2));

  process.exitCode = 1;

} finally {
  if (browser) await browser.close();
  if (server) await server.close();
}