import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  PaymentGatewayService,
  isTerminalError,
  TerminalRejectionError,
} from '../apps/api/src/billing/payment-gateway-service.js';

describe('B3 — Transient BILLING_RECONCILIATION_FAILED Recovery (Phase 2A Fix A)', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...origEnv };
    delete process.env.AIRA_COMMERCIAL_BILLING_ENABLED;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    delete process.env.AIRA_ENABLE_TEST_FULFILLMENT;
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  // =========================================================================
  // Helper: create mock DB matching F2 pattern
  // =========================================================================
  function createMockDb() {
    const tables: Record<string, any[]> = {
      payment_gateway_events: [],
      subscriptions: [],
      billing_invoices: [],
      billing_audit_events: [],
      idempotent_operations: []
    };

    function makeQueryBuilder(tableName: string) {
      let whereConditions: Record<string, any> | null = null;
      const rowsRef = () => tables[tableName] || [];

      function doInsert(records: any): void {
        if (!tables[tableName]) tables[tableName] = [];
        const recs = Array.isArray(records) ? records : [records];
        for (const r of recs) tables[tableName].push({ ...r });
      }

      // Plain object with only enumerable own properties: _tableName and 'where'
      // No self-referential methods — insert/update/etc stored separately to avoid
      // infinite recursion when Knex-like adapters enumerate Object.keys(qb).
      const qb: any = {
        _tableName: tableName,
      };

      function ensureChainMethods() {
        if (qb._chainBuilt) return;
        qb._chainBuilt = true;

        // These methods are always present after where() is called.
        // Made non-enumerable so Object.keys/qb iteration never recurses.
        (qb as any).first = () => {
          const rows = rowsRef();
          if (!whereConditions) return rows.length > 0 ? rows[0] : null;
          return rows.find(r => Object.entries(whereConditions).every(([k, v]: [string, any]) => r[k] === v)) || null;
        };

        (qb as any).update = async (patch: Record<string, any>) => {
          const rows = rowsRef();
          for (const r of rows) {
            if (!whereConditions || Object.entries(whereConditions).every(([k, v]: [string, any]) => r[k] === v)) {
              Object.assign(r, patch);
            }
          }
        };
      }

      Object.defineProperty(qb, 'where', {
        enumerable: true,
        writable: true,
        configurable: true,
        value: function (conditions: Record<string, any>) {
          whereConditions = conditions;
          ensureChainMethods();
          return qb;
        }
      });

      // insert / insertIgnore / select / forUpdate — always callable on qb
      // These are own enumerable properties BUT they only reference local closures,
      // never the qb object itself (no self-reference), so enumeration is safe.
      qb.insert = async (records: any) => doInsert(records);
      qb.insertIgnore = async (records: any[]) => doInsert(records);
      qb.select = () => ({ '*': async () => rowsRef().slice() });
      qb.forUpdate = function () { return qb; };

      return qb;
    }

    const dbClient: any = (tableName: string) => makeQueryBuilder(tableName);

    return { dbClient, tables };
  }

  function makeWebhook(body: Record<string, any>, secret = 'test_secret_razorpay'): { rawBody: string; signature: string } {
    const rawBody = JSON.stringify(body);
    const signature = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    return { rawBody, signature };
  }

  // =========================================================================
  // B3A — RETRYABLE_FAILURE for missing purchase record (no subscriptions)
  // =========================================================================
  describe('B3A — RETRYABLE_FAILURE for missing purchase record', () => {
    it('classifies BILLING_RECONCILIATION_FAILED as RETRYABLE when no subscription exists', async () => {
      process.env.AIRA_COMMERCIAL_BILLING_ENABLED = 'true';
      process.env.AIRA_ENABLE_TEST_FULFILLMENT = 'true';
      process.env.RAZORPAY_WEBHOOK_SECRET = 'test_secret_razorpay';

      const { dbClient, tables } = createMockDb();
      const service = new PaymentGatewayService();
      service.setDbClient(dbClient);
      service.setRazorpaySecret('test_secret_razorpay');

      // Empty subscriptions table — triggers "No authoritative purchase record found"
      const now = Date.now();
      const payload = {
        event: 'subscription.charged',
        id: 'evt_b3a_test_001',
        payload: {
          subscription: {
            entity: {
              id: 'sub_gateway_missing',
              plan_id: 'plan_plus_inr',
              current_end: Math.floor((now + 30 * 86400000) / 1000)
            }
          },
          payment: {
            entity: {
              id: 'pay_b3a_001',
              amount: 39900,
              currency: 'INR',
              status: 'captured'
            }
          }
        }
      };
      const { rawBody, signature } = makeWebhook(payload);

      let caughtErr: any;
      await assert.rejects(
        service.processRazorpayWebhook(rawBody, signature),
        (err: any) => {
          caughtErr = err;
          console.log('B3A error name:', err?.name);
          console.log('B3A error constructor:', err?.constructor?.name);
          console.log('B3A error message:', err?.message?.slice(0, 500));
          console.log('B3A is TerminalRejectionError:', err instanceof TerminalRejectionError);
          console.log('B3A stack (first 3):', err?.stack?.split('\n').slice(1,4).join('|'));
          assert.ok(err instanceof TerminalRejectionError, 'Should throw TerminalRejectionError');
          assert.match(err.message, /BILLING_RECONCILIATION_FAILED/);
          assert.match(err.message, /No authoritative purchase record found/);
          // KEY ASSERTION: isTerminalError MUST return false for this transient case (Fix A)
          assert.equal(isTerminalError(err), false, 'isTerminalError must return false for missing purchase record');
          return true;
        }
      );

      const eventRow = tables.payment_gateway_events.find(e => e.event_id === 'evt_b3a_test_001');
      assert.ok(eventRow, 'Event must be persisted');
      assert.equal(eventRow.processed, false);
      assert.match(eventRow.error, /^RETRYABLE_FAILURE:/, 'Must be RETRYABLE_FAILURE, not TERMINAL_FAILURE');
      assert.ok(!eventRow.error.startsWith('TERMINAL_FAILURE'), 'Must NOT be TERMINAL_FAILURE');
    });
  });

  // =========================================================================
  // B3B — RETRYABLE_FAILURE for cancellation missing subscription
  // =========================================================================
  describe('B3B — RETRYABLE_FAILURE for cancellation missing subscription', () => {
    it('classifies BILLING_RECONCILIATION_FAILED as RETRYABLE when no subscription for cancellation exists', async () => {
      process.env.AIRA_COMMERCIAL_BILLING_ENABLED = 'true';
      process.env.RAZORPAY_WEBHOOK_SECRET = 'test_secret_razorpay';

      const { dbClient, tables } = createMockDb();
      const service = new PaymentGatewayService();
      service.setDbClient(dbClient);
      service.setRazorpaySecret('test_secret_razorpay');

      // Empty subscriptions — triggers "No authoritative subscription record found for cancellation"
      const payload = {
        event: 'subscription.cancelled',
        id: 'evt_b3b_test_001',
        payload: {
          subscription: {
            entity: {
              id: 'sub_gateway_missing_cancel',
              status: 'cancelled'
            }
          }
        }
      };
      const { rawBody, signature } = makeWebhook(payload);

      await assert.rejects(
        service.processRazorpayWebhook(rawBody, signature),
        (err: any) => {
          assert.ok(err instanceof TerminalRejectionError, 'Should throw TerminalRejectionError');
          assert.match(err.message, /BILLING_RECONCILIATION_FAILED/);
          // Must be RETRYABLE per Fix A
          assert.equal(isTerminalError(err), false, 'isTerminalError must return false for missing cancellation subscription');
          return true;
        }
      );

      const eventRow = tables.payment_gateway_events.find(e => e.event_id === 'evt_b3b_test_001');
      assert.ok(eventRow, 'Event must be persisted');
      assert.equal(eventRow.processed, false);
      assert.match(eventRow.error, /^RETRYABLE_FAILURE:/, 'Must be RETRYABLE_FAILURE for missing cancellation subscription');
    });
  });

  // =========================================================================
  // B3C — CONTROL: AMBIGUOUS_CORRELATION remains TERMINAL
  // =========================================================================
  describe('B3C — CONTROL: non-transient BILLING_RECONCILIATION_FAILED stays terminal', () => {
    it('AMBIGUOUS_CORRELATION BILLING_RECONCILIATION_FAILED remains TERMINAL_FAILURE', () => {
      // AMBIGUOUS_CORRELATION is NOT one of the four transient patterns — must remain terminal
      const ambiguousErr = new TerminalRejectionError(
        'BILLING_RECONCILIATION_FAILED: AMBIGUOUS_CORRELATION detected for customer cust_001 across gateways'
      );
      assert.equal(isTerminalError(ambiguousErr), true, 'AMBIGUOUS_CORRELATION must remain TERMINAL');

      // Unsupported event class also remains terminal
      const unsupportedErr = new TerminalRejectionError(
        'BILLING_RECONCILIATION_FAILED: Unsupported event class user.promoted'
      );
      assert.equal(isTerminalError(unsupportedErr), true, 'Unsupported event class must remain TERMINAL');

      // Payment status mismatch remains terminal
      const statusMismatchErr = new TerminalRejectionError(
        'BILLING_RECONCILIATION_FAILED: Payment status pending does not match captured'
      );
      assert.equal(isTerminalError(statusMismatchErr), true, 'Payment status mismatch must remain TERMINAL');

      // Invalid metadata remains terminal
      const invalidMetaErr = new TerminalRejectionError(
        'BILLING_RECONCILIATION_FAILED: Invalid metadata for plan_id unknown_pack'
      );
      assert.equal(isTerminalError(invalidMetaErr), true, 'Invalid metadata must remain TERMINAL');
    });
  });

  // =========================================================================
  // B3D — Direct isTerminalError() unit tests for all four transient patterns
  // =========================================================================
  describe('B3D — Direct isTerminalError() unit tests', () => {
    it('returns false for transient BILLING_RECONCILIATION_FAILED patterns', () => {
      const transientPatterns = [
        'BILLING_RECONCILIATION_FAILED: No authoritative purchase record found for transaction ord_test_001.',
        'BILLING_RECONCILIATION_FAILED: No authoritative subscription record found for cancellation sub_xyz.',
        'BILLING_RECONCILIATION_FAILED: No pre-existing verified purchase record found for credit top-up cust_001.',
        'BILLING_RECONCILIATION_FAILED: Subscription renewal event lacks authoritative cycle or payment evidence sub_renew.',
      ];

      for (const msg of transientPatterns) {
        const err = new TerminalRejectionError(msg);
        assert.equal(
          isTerminalError(err),
          false,
          `Should return false for: ${msg.slice(0, 60)}...`
        );
      }
    });

    it('still returns true for non-transient BILLING_RECONCILIATION_FAILED patterns', () => {
      const permanentPatterns = [
        'BILLING_RECONCILIATION_FAILED: AMBIGUOUS_CORRELATION detected',
        'BILLING_RECONCILIATION_FAILED: Unsupported event class user.promoted',
        'BILLING_RECONCILIATION_FAILED: Payment status pending does not match captured',
        'BILLING_RECONCILIATION_FAILED: Invalid metadata for plan_id unknown_pack',
        'BILLING_RECONCILIATION_FAILED: Missing identifiers for subscription lookup',
        'BILLING_RECONCILIATION_FAILED: Renewal lacks authoritative evidence',
      ];

      for (const msg of permanentPatterns) {
        const err = new TerminalRejectionError(msg);
        assert.equal(
          isTerminalError(err),
          true,
          `Should return true for: ${msg.slice(0, 60)}...`
        );
      }
    });

    it('still returns true for non-BILLING_RECONCILIATION_FAILED terminal errors', () => {
      const terminalErrs = [
        new TerminalRejectionError('FRAUD_CHECK_FAILED: currency mismatch'),
        new TerminalRejectionError('FORBIDDEN_WEBHOOK: invalid signature'),
        new TerminalRejectionError('INVALID_STATE_TRANSITION: cannot reactivate cancelled'),
      ];

      for (const err of terminalErrs) {
        assert.equal(isTerminalError(err), true, `Should be terminal: ${err.message}`);
      }
    });

    it('still returns false for non-terminal errors', () => {
      const nonTerminalErrs = [
        new Error('Some generic error'),
        { message: 'Plain object with message' },
        null,
        undefined,
      ];

      for (const err of nonTerminalErrs) {
        assert.equal(isTerminalError(err), false, `Should NOT be terminal: ${JSON.stringify(err)}`);
      }
    });
  });
});
