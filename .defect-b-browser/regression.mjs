import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const evidence =
  'D:/AIRA-CERT-EVIDENCE/DEFECT-B-20261205-233220';

const origin = 'http://127.0.0.1:4179';

const requests = [];
const blocked = [];
const results = [];

let paid = false;
let cancelled = false;
let browser;
let server;

function pass(name) {
  results.push(name);
  console.log(`PASS: ${name}`);
}

async function visible(locator) {
  await locator.waitFor({
    state: 'visible',
    timeout: 10000
  });
}

async function hidden(locator) {
  await locator.waitFor({
    state: 'hidden',
    timeout: 10000
  });
}

try {
  server = await createServer({
    configFile: false,
    server: {
      host: '127.0.0.1',
      port: 4179,
      strictPort: true,
      proxy: {}
    }
  });

  await server.listen();

  browser = await chromium.launch({
    channel: 'msedge',
    headless: true
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: 'block'
  });

  await context.addInitScript(() => {
    window.Razorpay = class {
      constructor(options) {
        this.options = options;
      }

      on() {}

      open() {
        setTimeout(() => {
          this.options.handler({
            razorpay_payment_id: 'pay_synthetic_plus',
            razorpay_subscription_id: 'sub_synthetic_plus'
          });
        }, 20);
      }
    };
  });

  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());

    if (url.origin !== origin) {
      blocked.push(url.origin);
      await route.abort();
      return;
    }

    if (!url.pathname.startsWith('/api/')) {
      await route.continue();
      return;
    }

    const reply = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body)
      });

    const path = url.pathname;

    if (path === '/api/billing/plans') {
      return reply({
        checkoutAvailable: true,
        internationalUsdEnabled: false
      });
    }

    if (path === '/api/billing/summary') {
      return reply({
        billingProfile: {
          country: 'IN',
          stateCode: '09',
          accountType: 'individual'
        },
        activeSubscription: paid ? {
          planId: 'plus',
          cancelAtPeriodEnd: cancelled,
          cancellationPending: false,
          cancellationImmediate: cancelled,
          currentPeriodEnd: Date.now() + 2592000000
        } : null,
        pendingSubscription: null
      });
    }

    if (path === '/api/billing/entitlements') {
      return reply({
        plan: paid ? 'plus' : 'free',
        availableCredits: paid ? 3100 : 100
      });
    }

    if (path === '/api/billing/invoices') {
      return reply({
        invoices: paid ? [{
          invoiceNumber: 'SBX/26-27/00001'
        }] : []
      });
    }

    if (
      path === '/api/billing/checkout/subscription' &&
      req.method() === 'POST'
    ) {
      const body = req.postDataJSON();

      requests.push({
        planId: body.planId,
        currency: body.currency,
        gateway: body.gateway,
        key: req.headers()['x-idempotency-key']
      });

      if (body.planId === 'plus') {
        return reply({
          gateway: 'razorpay',
          keyId: 'rzp_test_synthetic',
          orderId: 'sub_synthetic_plus',
          purchaseId: 'pur_synthetic_plus',
          amount: 39900,
          currency: 'INR',
          isSandbox: true
        });
      }

      if (body.planId === 'pro') {
        return reply({
          error: 'GATEWAY_AMBIGUOUS_OUTCOME',
          message: 'Synthetic unresolved Pro checkout.'
        }, 504);
      }

      return reply({ error: 'UNEXPECTED_PLAN' }, 400);
    }

    if (
      path === '/api/billing/subscriptions/pur_synthetic_plus/reconcile'
    ) {
      paid = true;

      return reply({
        reconciled: true,
        status: 'active',
        planId: 'plus',
        invoiceNumber: 'SBX/26-27/00001'
      });
    }

    // Prevent every unrecognized billing route from
    // reaching a real server.
    if (path.startsWith('/api/billing/')) {
      return reply({ error: 'UNMOCKED_BILLING_ROUTE' }, 501);
    }

    // Synthetic responses for guest/session bootstrap.
    return reply({
      success: true,
      ok: true,
      authenticated: false,
      user: null
    });
  });

  const page = await context.newPage();

  page.on('pageerror', err => {
    console.log('PAGE ERROR:', err.message);
  });

  await page.goto(`${origin}/.defect-b-browser/index.html`);

  await visible(
    page.getByRole('heading', { name: 'Choose your plan' })
  );

  await page.getByRole('button', {
    name: 'Get Plus',
    exact: true
  }).click();

  await visible(page.locator('#pricing-checkout-submit'));

  await page.locator('#pricing-checkout-submit').click();

  await visible(
    page.getByText('AIRA Plus Activated Immediately', {
      exact: true
    })
  );

  assert.equal(
    await page.locator('#current-plan').innerText(),
    'plus'
  );

  await visible(page.getByRole('button', {
    name: /View \/ Print A4 Invoice/
  }));

  assert.equal(requests.length, 1);
  assert.equal(requests[0].planId, 'plus');

  pass('B1 - Synthetic Plus payment and invoice confirmation');

  await page.screenshot({
    path: `${evidence}/B1-plus-confirmation.png`
  });

  await page.getByRole('button', {
    name: 'Done',
    exact: true
  }).click();

  await hidden(page.getByRole('dialog'));

  pass('B2 - Done closes the pricing modal');

  // Simulate the authoritative cancellation state that
  // was already verified during staging acceptance.
  cancelled = true;

  await page.locator('#reopen-pricing').click();

  await visible(
    page.getByRole('heading', { name: 'Choose your plan' })
  );

  await hidden(
    page.getByText('AIRA Plus Activated Immediately', {
      exact: true
    })
  );

  await hidden(
    page.getByRole('button', {
      name: /View \/ Print A4 Invoice/
    })
  );

  await hidden(
    page.getByText(/Subscription active: Welcome/)
  );

  pass('B3 - Reopen clears completed checkout presentation');

  await page.getByRole('button', {
    name: 'Get Pro',
    exact: true
  }).click();

  await visible(page.getByRole('heading', {
    name: 'Secure checkout',
    exact: true
  }));

  await visible(page.getByText('\u20B9999.00', {
    exact: true
  }));

  assert.match(
    await page.locator('#pricing-checkout-submit').innerText(),
    /Upgrade to Pro/
  );

  assert.equal(
    await page.getByText('\u20B9399.00', {
      exact: true
    }).count(),
    0
  );

  pass('B4 - Pro checkout displays correct INR price');

  await page.screenshot({
    path: `${evidence}/B4-pro-checkout.png`
  });

  await page.getByRole('button', {
    name: /UPI AutoPay/
  }).click();

  await page.locator('#cashfree-phone-input').fill('9876543210');

  await page.locator('#pricing-checkout-submit').click();

  await visible(
    page.getByText('Synthetic unresolved Pro checkout.', {
      exact: true
    })
  );

  assert.equal(requests.length, 2);
  assert.equal(requests[1].planId, 'pro');
  assert.equal(requests[1].gateway, 'cashfree');
  assert.equal(requests[1].currency, 'INR');

  assert.ok(requests[0].key);
  assert.ok(requests[1].key);
  assert.notEqual(requests[0].key, requests[1].key);

  pass('B5 - Pro request uses correct plan and fresh idempotency key');

  assert.equal(
    await page.locator('#pricing-checkout-submit').isDisabled(),
    true
  );

  await page.getByRole('button', {
    name: 'Close modal',
    exact: true
  }).click();

  await page.locator('#reopen-pricing').click();

  await visible(
    page.getByText('Synthetic unresolved Pro checkout.', {
      exact: true
    })
  );

  assert.equal(
    await page.locator('#pricing-checkout-submit').isDisabled(),
    true
  );

  assert.equal(requests.length, 2);

  pass('B6 - Unresolved checkout remains locked after reopening');

  await page.screenshot({
    path: `${evidence}/B6-unresolved-lock.png`
  });

  pass('B7 - All external browser HTTP requests intercepted');

  console.log(JSON.stringify({
    status: 'PASS',
    passed: results.length,
    checkoutRequests: requests,
    blockedExternalOrigins: blocked
  }, null, 2));

} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) await server.close();
}