import './setup-disposable-db.js';
import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { db, closeDb } from '../packages/db/src/index.js';
import { paymentGatewayService } from '../apps/api/src/billing/payment-gateway-service.js';
import { commercialBillingService } from '../apps/api/src/billing/commercial-billing-service.js';
import { createBillingRoutes } from '../apps/api/src/billing-routes.js';

const RZP_SECRET = 'rzp_wh_immediate_test_secret_2026';
const CF_SECRET = 'cf_wh_immediate_test_secret_2026';

function signRazorpay(rawBody: string): string {
  return crypto.createHmac('sha256', RZP_SECRET).update(rawBody).digest('hex');
}

function signCashfree(rawBody: string, tsSec: string): string {
  return crypto.createHmac('sha256', CF_SECRET).update(`${tsSec}${rawBody}`).digest('base64');
}

describe('FI-03 Renewal Invoice Failure Integrity - PostgreSQL', () => {
  const origEnv = { ...process.env };
  const origFetch = global.fetch;
  let server: http.Server;
  let baseUrl = '';
  const createdPrincipals: string[] = [];
  const createdEventIds: string[] = [];

  before(async () => {
    const res = await db.raw('SELECT current_database() AS db_name');
    const dbName = String(res.rows[0]?.db_name || '');
    assert.ok(
      dbName === 'aira_test_db' || dbName === 'aira_db',
      `Must run against isolated CI/local test database (aira_test_db or aira_db), got: ${dbName}`
    );

    process.env.VERCEL = '1';
    process.env.NODE_ENV = 'test';
    process.env.AIRA_ENVIRONMENT = 'staging';
    process.env.VERCEL_ENV = 'preview';
    process.env.AIRA_COMMERCIAL_BILLING_ENABLED = 'true';
    process.env.AIRA_ENABLE_TEST_FULFILLMENT = 'true';
    process.env.AIRA_DEFAULT_INR_GATEWAY = 'razorpay';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_immediate_2026';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_immediate_2026';
    process.env.RAZORPAY_WEBHOOK_SECRET = RZP_SECRET;
    process.env.RAZORPAY_PLAN_ID_PLUS_INR = 'plan_rzp_plus_399';
    process.env.RAZORPAY_PLAN_ID_PRO_INR = 'plan_rzp_pro_999';
    process.env.CASHFREE_APP_ID = 'TEST100656847c231ffc29b7dfb119124865001';
    process.env.CASHFREE_SECRET_KEY = CF_SECRET;
    process.env.CASHFREE_ENV = 'TEST';
    process.env.CASHFREE_PLAN_ID_PLUS_INR = 'aira_plus_monthly_inr';
    process.env.CASHFREE_PLAN_ID_PRO_INR = 'aira_pro_monthly_inr';

    paymentGatewayService.setRazorpaySecret(RZP_SECRET);
    paymentGatewayService.setCashfreeSecret(CF_SECRET);
    paymentGatewayService.setGatewayTransport(null as any);

    const app = express();
    app.use(express.json({
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      }
    }));
    app.use((req: any, _res, next) => {
      const uid = req.headers['x-test-principal'];
      if (typeof uid === 'string' && uid) {
        req.principal = { userId: uid, email: `${uid}@aira.test`, roles: ['user'] };
      }
      next();
    });
    app.use('/api/billing', createBillingRoutes());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(() => {
    global.fetch = origFetch;
    paymentGatewayService.setGatewayTransport(null as any);
  });

  after(async () => {
    global.fetch = origFetch;
    Object.assign(process.env, origEnv);
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    for (const pId of createdPrincipals) {
      try {
        const cust = await db('billing_customers').where({ principal_id: pId }).first();
        if (cust) {
          await db('billing_credit_notes').where({ customer_id: cust.id }).delete().catch(() => {});
          await db('billing_invoices').where({ customer_id: cust.id }).delete().catch(() => {});
          await db('billing_invoice_reconciliation_outbox').where({ customer_id: cust.id }).delete().catch(() => {});
          await db('subscription_cancellation_outbox').where({ customer_id: cust.id }).delete().catch(() => {});
          await db('subscriptions').where({ customer_id: cust.id }).delete().catch(() => {});
          await db('billing_audit_events').where({ customer_id: cust.id }).delete().catch(() => {});
          const acct = await db('credit_accounts').where({ customer_id: cust.id }).first();
          if (acct) {
            await db('credit_transactions').where({ account_id: acct.id }).delete().catch(() => {});
            await db('credit_grants').where({ account_id: acct.id }).delete().catch(() => {});
            await db('credit_accounts').where({ id: acct.id }).delete().catch(() => {});
          }
          await db('billing_customers').where({ id: cust.id }).delete().catch(() => {});
        }
        await db('idempotent_operations').where({ principal_id: pId }).delete().catch(() => {});
      } catch {}
    }

    if (createdEventIds.length > 0) {
      await db('payment_gateway_events').whereIn('event_id', createdEventIds).delete().catch(() => {});
    }

    await closeDb().catch(() => {});
  });

  function freshPrincipal(tag: string): string {
    const id = `usr_imm_${tag}_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
    createdPrincipals.push(id);
    return id;
  }

  async function postWebhook(gateway: 'razorpay' | 'cashfree', payload: any, eventId: string) {
    createdEventIds.push(eventId);
    const rawBody = JSON.stringify(payload);
    const tsSec = String(Math.floor(Date.now() / 1000));
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-idempotency-key': eventId
    };
    if (gateway === 'razorpay') {
      headers['x-razorpay-signature'] = signRazorpay(rawBody);
    } else {
      headers['x-webhook-signature'] = signCashfree(rawBody, tsSec);
      headers['x-webhook-timestamp'] = tsSec;
    }

    const res = await origFetch(`${baseUrl}/api/billing/webhook/${gateway}`, {
      method: 'POST',
      headers,
      body: rawBody
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }



  it('FI03: renewal invoice SQL failure preserves fulfillment metadata and exactly-once credits', async () => {
    const principalId = freshPrincipal('fi03_renewal');

    await commercialBillingService.getOrCreateCustomer(
      principalId,
      `${principalId}@aira.test`,
      'FI03 Synthetic Renewal'
    );

    const firstPaymentId =
      `cf_fi03_initial_${crypto.randomUUID().slice(0, 8)}`;

    const renewalPaymentId =
      `cf_fi03_renewal_${crypto.randomUUID().slice(0, 8)}`;

    global.fetch = async (url: any, init?: any) => {
      if (
        String(url).includes('cashfree.com/pg/subscriptions') &&
        init?.method === 'POST'
      ) {
        const body = JSON.parse(String(init.body || '{}'));

        return new Response(JSON.stringify({
          subscription_id: body.subscription_id,
          subscription_session_id: 'synthetic_fi03_session',
          authorization_details: {
            authorization_amount: 399,
            authorization_amount_refund: false
          },
          next_schedule_date:
            body.subscription_first_charge_time
        }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json'
          }
        });
      }

      throw new Error(
        'Unexpected external request blocked in FI03'
      );
    };

    const checkoutResponse = await origFetch(
      `${baseUrl}/api/billing/checkout/subscription`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-principal': principalId
        },
        body: JSON.stringify({
          planId: 'plus',
          currency: 'INR',
          gateway: 'cashfree',
          customerPhone: '9876543212'
        })
      }
    );

    assert.equal(checkoutResponse.ok, true);

    const checkout = await checkoutResponse.json();

    assert.ok(checkout.purchaseId);

    const subscriptionId = checkout.purchaseId;

    const initialWebhook = await postWebhook('cashfree', {
      type: 'SUBSCRIPTION_PAYMENT_SUCCESS',
      data: {
        subscription_id: subscriptionId,
        cf_payment_id: firstPaymentId,
        payment_type: 'AUTH',
        payment_status: 'SUCCESS',
        payment_amount: 399,
        payment_currency: 'INR',
        authorization_details: {
          authorization_amount: 399,
          authorization_amount_refund: false
        }
      }
    }, `evt_fi03_first_${crypto.randomUUID()}`);

    assert.equal(initialWebhook.status, 200);

    const firstSub = await db('subscriptions')
      .where({ id: subscriptionId })
      .first();

    assert.ok(firstSub);
    assert.equal(firstSub.status, 'active');

    const parseMeta = (row: any) =>
      typeof row.metadata === 'string'
        ? JSON.parse(row.metadata)
        : row.metadata;

    const firstMeta = parseMeta(firstSub);

    assert.equal(firstMeta.fulfilledCycle, 1);
    assert.equal(firstMeta.lastPaymentId, firstPaymentId);

    const customer = await db('billing_customers')
      .where({ principal_id: principalId })
      .first();

    assert.ok(customer);

    const firstInvoices = await db('billing_invoices')
      .where({ subscription_id: subscriptionId });

    assert.equal(firstInvoices.length, 1);
    assert.equal(Number(firstInvoices[0].cycle_number), 1);

    const firstInvoice = structuredClone(firstInvoices[0]);

    const firstAccount = await db('credit_accounts')
      .where({ customer_id: customer.id })
      .first();

    assert.ok(firstAccount);

    const initialGranted =
      Number(firstAccount.lifetime_granted_credits);

    const initialBalance =
      Number(firstAccount.balance_credits);

    const monthlyCredits = 3000;
    const rolloverCap = monthlyCredits * 2;

    assert.equal(initialBalance, 3100);
    assert.equal(initialGranted, 3100);

    const expectedRenewalGrant = Math.min(
      monthlyCredits,
      Math.max(0, rolloverCap - initialBalance)
    );

    assert.equal(expectedRenewalGrant, 2900);

    console.log('PASS FI03-01: initial paid subscription fixture');

    // Inject a real database statement failure inside the
    // invoice savepoint. Do not replace the renewal handler,
    // credit grant logic, transaction or recovery outbox.

    const service = paymentGatewayService as any;

    const originalIssueInvoice = service.issueDurableInvoice;

    assert.equal(typeof originalIssueInvoice, 'function');

    let injectedFailures = 0;
    let expectedRenewalMethod: any;

    service.issueDurableInvoice = async function(params: any) {
      if (
        params.purchaseRecord.id === subscriptionId &&
        Number(params.cycleNumber) === 2
      ) {
        const updatedSub = await params.trx('subscriptions')
          .where({ id: subscriptionId })
          .first();

        const updatedMeta = parseMeta(updatedSub);

        assert.equal(updatedMeta.fulfilledCycle, 2);
        assert.equal(
          updatedMeta.lastPaymentId,
          renewalPaymentId
        );

        expectedRenewalMethod =
          structuredClone(updatedMeta.paymentMethodSummary);

        // Count only the intended SQL error injection.
        injectedFailures++;

        await params.trx.raw('SELECT 1 / 0');

        throw new Error(
          'PostgreSQL division-by-zero should have failed'
        );
      }

      return originalIssueInvoice.call(this, params);
    };

    const renewalPayload = {
      type: 'SUBSCRIPTION_PAYMENT_SUCCESS',
      data: {
        subscription_id: subscriptionId,
        cf_payment_id: renewalPaymentId,
        payment_type: 'CHARGE',
        payment_status: 'SUCCESS',
        payment_amount: 399,
        payment_currency: 'INR',
        current_cycle: 2,
        payment_method: {
          upi: {
            upi_id: 'synthetic@upi'
          }
        }
      }
    };

    try {
      const renewalEventId =
        `evt_fi03_renewal_${crypto.randomUUID()}`;

      const renewal = await postWebhook(
        'cashfree',
        renewalPayload,
        renewalEventId
      );

      assert.equal(renewal.status, 200);
      assert.equal(injectedFailures, 1);

      const renewed = await db('subscriptions')
        .where({ id: subscriptionId })
        .first();

      const renewedMeta = parseMeta(renewed);

      assert.equal(renewed.status, 'active');

      assert.equal(
        Number(renewed.current_period_start),
        Number(firstSub.current_period_end)
      );

      assert.ok(
        Number(renewed.current_period_end) >
        Number(firstSub.current_period_end)
      );

      assert.equal(renewedMeta.fulfilledCycle, 2);

      assert.equal(
        renewedMeta.initialPaymentId,
        firstPaymentId
      );

      assert.equal(
        renewedMeta.lastPaymentId,
        renewalPaymentId
      );

      assert.equal(
        renewedMeta.reconciliationStatus,
        'PROVIDER_CONFIRMED_PAID'
      );

      assert.equal(
        renewedMeta.invoice_status,
        'PENDING_RECONCILIATION'
      );

      assert.match(
        renewedMeta.invoice_error,
        /division by zero/i
      );

      console.log(
        'PASS FI03-02: renewal and payment metadata survived SQL failure'
      );

      assert.ok(
        expectedRenewalMethod,
        'Renewal must produce payment-method metadata'
      );

      assert.equal(
        expectedRenewalMethod.methodType,
        'upi'
      );

      assert.equal(
        expectedRenewalMethod.gateway,
        'cashfree'
      );

      assert.equal(
        expectedRenewalMethod.maskedUpi,
        'sy***@upi'
      );

      assert.deepEqual(
        renewedMeta.paymentMethodSummary,
        expectedRenewalMethod
      );

      console.log(
        'PASS FI03-03: payment-method metadata preserved'
      );

      const outboxRows = await db(
        'billing_invoice_reconciliation_outbox'
      ).where({
        subscription_id: subscriptionId,
        cycle_number: 2
      });

      assert.equal(outboxRows.length, 1);

      const outbox = outboxRows[0];

      assert.equal(outbox.state, 'PENDING');
      assert.equal(outbox.gateway, 'cashfree');
      assert.equal(outbox.principal_id, principalId);

      assert.equal(
        outbox.actual_payment_id,
        renewalPaymentId
      );

      assert.equal(
        Number(outbox.amount_minor_units),
        39900
      );

      assert.equal(outbox.currency, 'INR');

      assert.equal(
        outbox.correlation_id,
        renewedMeta.invoice_correlation_id
      );

      console.log(
        'PASS FI03-04: invoice recovery outbox correctly correlated'
      );

      const renewedAccount = await db('credit_accounts')
        .where({ customer_id: customer.id })
        .first();

      assert.equal(
        Number(renewedAccount.lifetime_granted_credits),
        initialGranted + expectedRenewalGrant
      );

      assert.equal(
        Number(renewedAccount.balance_credits),
        initialBalance + expectedRenewalGrant
      );

      const parseRecord = (value: any) =>
        typeof value === 'string'
          ? JSON.parse(value)
          : (value || {});

      const grantRows = await db('credit_grants').where({
        account_id: renewedAccount.id,
        grant_type: 'subscription_monthly'
      });

      const renewalGrants = grantRows.filter((row: any) => {
        const metadata = parseRecord(row.metadata);
        return metadata.actualPaymentId === renewalPaymentId;
      });

      assert.equal(renewalGrants.length, 1);

      assert.equal(
        Number(renewalGrants[0].amount_credits),
        expectedRenewalGrant
      );

      const transactionRows = await db('credit_transactions').where({
        account_id: renewedAccount.id,
        transaction_type: 'GRANT'
      });

      const renewalTransactions = transactionRows.filter((row: any) => {
        const metadata = parseRecord(row.metadata);
        return metadata.actualPaymentId === renewalPaymentId;
      });

      assert.equal(renewalTransactions.length, 1);

      const renewalTransaction = renewalTransactions[0];
      const transactionMeta = parseRecord(renewalTransaction.metadata);

      assert.equal(transactionMeta.requestedAmount, monthlyCredits);
      assert.equal(transactionMeta.allowedGrant, expectedRenewalGrant);

      assert.equal(
        Number(renewalTransaction.amount_credits),
        expectedRenewalGrant
      );

      assert.equal(
        Number(renewalTransaction.balance_before),
        initialBalance
      );

      assert.equal(
        Number(renewalTransaction.balance_after),
        rolloverCap
      );

      console.log(JSON.stringify({
        initialBalance,
        requestedGrant: monthlyCredits,
        allowedGrant: expectedRenewalGrant,
        rolloverCap,
        finalBalance: Number(renewedAccount.balance_credits),
        renewalGrantRows: renewalGrants.length,
        renewalTransactionRows: renewalTransactions.length
      }, null, 2));

      const invoicesAfterFailure = await db('billing_invoices')
        .where({ subscription_id: subscriptionId });

      assert.equal(invoicesAfterFailure.length, 1);

      assert.deepEqual(
        invoicesAfterFailure[0],
        firstInvoice
      );

      console.log(
        'PASS FI03-05: renewal credits committed; original invoice unchanged'
      );

      // Replay with the same event ID.
      const replay = await postWebhook(
        'cashfree',
        renewalPayload,
        renewalEventId
      );

      assert.equal(replay.status, 200);

      // Redeliver the same payment under another event ID.
      const redelivery = await postWebhook(
        'cashfree',
        renewalPayload,
        `evt_fi03_redelivery_${crypto.randomUUID()}`
      );

      assert.equal(redelivery.status, 200);

      const finalAccount = await db('credit_accounts')
        .where({ customer_id: customer.id })
        .first();

      assert.equal(
        Number(finalAccount.lifetime_granted_credits),
        Number(renewedAccount.lifetime_granted_credits)
      );

      const finalSub = await db('subscriptions')
        .where({ id: subscriptionId })
        .first();

      const finalMeta = parseMeta(finalSub);

      assert.equal(finalMeta.fulfilledCycle, 2);

      assert.equal(
        finalMeta.lastPaymentId,
        renewalPaymentId
      );

      assert.equal(
        Number(finalSub.current_period_end),
        Number(renewed.current_period_end)
      );

      const finalOutbox = await db(
        'billing_invoice_reconciliation_outbox'
      ).where({
        subscription_id: subscriptionId,
        cycle_number: 2
      });

      assert.equal(finalOutbox.length, 1);

      const finalGrantRows = await db('credit_grants').where({
        account_id: renewedAccount.id,
        grant_type: 'subscription_monthly'
      });

      assert.equal(
        finalGrantRows.filter((row: any) =>
          parseRecord(row.metadata).actualPaymentId === renewalPaymentId
        ).length,
        1
      );

      const finalTransactionRows = await db('credit_transactions').where({
        account_id: renewedAccount.id,
        transaction_type: 'GRANT'
      });

      assert.equal(
        finalTransactionRows.filter((row: any) =>
          parseRecord(row.metadata).actualPaymentId === renewalPaymentId
        ).length,
        1
      );

      const finalInvoices = await db('billing_invoices')
        .where({ subscription_id: subscriptionId });

      assert.equal(finalInvoices.length, 1);
      assert.deepEqual(finalInvoices[0], firstInvoice);

      assert.equal(injectedFailures, 1);

      console.log(
        'PASS FI03-06: replay and redelivery cannot duplicate renewal'
      );

      console.log(
        'FI-03 POSTGRESQL INVOICE FAILURE ACCEPTANCE: 6/6 PASS'
      );

    } finally {
      service.issueDurableInvoice = originalIssueInvoice;
    }
  });
});