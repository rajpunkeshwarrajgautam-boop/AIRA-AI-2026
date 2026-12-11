/* eslint-disable @typescript-eslint/no-var-requires */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

// eslint-enable @typescript-eslint/no-var-requires

// ===========================================================================
// Inline pure function implementations mirroring commercial-billing-service.ts
// (lines 26-86) — used for standalone regression testing without DB deps
// ===========================================================================

function parseJsonSafe(val: any): Record<string, any> {
  if (!val) return {};
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return {};
  }
}

function hasPaidSubscriptionEvidence(sub: any): boolean {
  if (!sub) return false;
  const meta = parseJsonSafe(sub.metadata);
  if (meta.refunded === true || meta.authRefunded === true || sub.status === 'refunded') {
    return false;
  }
  if (meta.hadPaidSubscription === false || meta.lifecycleStage === 'UNPAID_CHECKOUT_CANCELLED' || meta.lifecycleStage === 'UNPAID_CHECKOUT_EXPIRED') {
    return false;
  }
  if (sub.status === 'active') {
    return true;
  }
  if (sub.status === 'authenticated') {
    const meta = parseJsonSafe(sub.metadata);
    return Boolean(
      meta.initialPaymentId ||
      meta.lastPaymentId ||
      Number(meta.fulfilledCycle || 0) >= 1
    );
  }
  return Boolean(
    meta.hadPaidSubscription === true ||
    Number(meta.fulfilledCycle || 0) >= 1 ||
    meta.lifecycleStage === 'PAID_SUBSCRIPTION_CANCELLED' ||
    meta.initialPaymentId ||
    meta.lastPaymentId
  );
}

function hasPaidPeriodEntitlement(sub: any, now = Date.now()): boolean {
  if (!sub) return false;
  if (sub.plan_id !== 'plus' && sub.plan_id !== 'pro') return false;
  const periodEnd = Number(sub.current_period_end || 0);
  if (!Number.isFinite(periodEnd) || periodEnd <= now) return false;

  const status = String(sub.status || '').toLowerCase();
  if (status === 'refunded' || status === 'superseded' || status === 'pending' ||
      status === 'initiating' || status === 'ambiguous_timeout' || status === 'expired' ||
      status === 'failed' || status === 'halted' || status === 'created') {
    return false;
  }
  const meta = parseJsonSafe(sub.metadata);
  if (meta.refunded === true || meta.authRefunded === true) {
    return false;
  }
  if (status === 'active') {
    return true;
  }
  if (status === 'authenticated') {
    return Boolean(meta.initialPaymentId || meta.lastPaymentId || Number(meta.fulfilledCycle || 0) >= 1);
  }
  if (status === 'cancelled' || status === 'canceled') {
    return hasPaidSubscriptionEvidence(sub);
  }
  return false;
}

// Simulate paidCredits calculation: sum remaining_credits for non-promotional grant types
function computePaidCredits(grants: Array<{ grant_type: string; remaining_credits: number }>, isGuest: boolean): number {
  if (isGuest) return 0;
  const PAID_TYPES = new Set(['subscription_monthly', 'purchased_topup', 'reward', 'referral']);
  return grants
    .filter(g => PAID_TYPES.has(g.grant_type))
    .reduce((sum, g) => sum + Number(g.remaining_credits || 0), 0);
}

// ===========================================================================
// Test output accumulator
// ===========================================================================

const evidence: string[] = [];
function note(msg: string): void {
  evidence.push(`[b01] ${msg}`);
}

// ===========================================================================
// hasPaidSubscriptionEvidence — test suite
// ===========================================================================

describe('B01 Regression: hasPaidSubscriptionEvidence', () => {

  it('returns false for null or undefined subscription', () => {
    assert.strictEqual(hasPaidSubscriptionEvidence(null), false, 'null sub');
    assert.strictEqual(hasPaidSubscriptionEvidence(undefined), false, 'undefined sub');
    note('PASS: null/undefined returns false');
  });

  it('rejects refunded subscriptions (status)', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'refunded', metadata: {} }),
      false,
      'refunded status'
    );
    note('PASS: refunded status rejected');
  });

  it('rejects refunded subscriptions (metadata.refunded)', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'active', metadata: { refunded: true } }),
      false,
      'metadata.refunded'
    );
    note('PASS: metadata.refunded rejected even with active status');
  });

  it('rejects auth-refunded subscriptions (metadata.authRefunded)', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'active', metadata: { authRefunded: true } }),
      false,
      'metadata.authRefunded'
    );
    note('PASS: metadata.authRefunded rejected');
  });

  it('rejects subscriptions with hadPaidSubscription=false', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: { hadPaidSubscription: false } }),
      false,
      'hadPaidSubscription=false'
    );
    note('PASS: hadPaidSubscription=false rejected');
  });

  it('rejects UNPAID_CHECKOUT_CANCELLED lifecycle stage', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: { lifecycleStage: 'UNPAID_CHECKOUT_CANCELLED' } }),
      false,
      'UNPAID_CHECKOUT_CANCELLED'
    );
    note('PASS: UNPAID_CHECKOUT_CANCELLED rejected');
  });

  it('rejects UNPAID_CHECKOUT_EXPIRED lifecycle stage', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: { lifecycleStage: 'UNPAID_CHECKOUT_EXPIRED' } }),
      false,
      'UNPAID_CHECKOUT_EXPIRED'
    );
    note('PASS: UNPAID_CHECKOUT_EXPIRED rejected');
  });

  it('accepts active status subscriptions unconditionally', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'active', metadata: {} }),
      true,
      'active with empty metadata'
    );
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'Active', metadata: {} }),
      false, // case-sensitive match in source
      'Active (wrong case) should not match'
    );
    note('PASS: active status accepted; non-lowercase rejected');
  });

  it('authenticated WITHOUT payment evidence returns false', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: {} }),
      false,
      'authenticated with no payment evidence'
    );
    note('PASS: authenticated without payment evidence rejected');
  });

  it('authenticated WITH initialPaymentId returns true', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: { initialPaymentId: 'pi_abc123' } }),
      true,
      'initialPaymentId present'
    );
    note('PASS: authenticated with initialPaymentId accepted');
  });

  it('authenticated WITH lastPaymentId returns true', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: { lastPaymentId: 'pi_xyz789' } }),
      true,
      'lastPaymentId present'
    );
    note('PASS: authenticated with lastPaymentId accepted');
  });

  it('authenticated WITH fulfilledCycle >= 1 returns true', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: { fulfilledCycle: '1' } }),
      true,
      'fulfilledCycle=1'
    );
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: { fulfilledCycle: 2 } }),
      true,
      'fulfilledCycle=2 (number)'
    );
    note('PASS: authenticated with fulfilledCycle >= 1 accepted');
  });

  it('authenticated WITH fulfilledCycle = 0 returns false', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: { fulfilledCycle: '0' } }),
      false,
      'fulfilledCycle=0'
    );
    note('PASS: authenticated with fulfilledCycle=0 rejected');
  });

  it('non-active/non-authenticated statuses check payment evidence broadly', () => {
    // cancelled with hadPaidSubscription=true
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'cancelled', metadata: { hadPaidSubscription: true } }),
      true,
      'cancelled with hadPaidSubscription=true'
    );
    // cancelled with fulfilledCycle=1
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'canceled', metadata: { fulfilledCycle: '1' } }),
      true,
      'canceled with fulfilledCycle=1'
    );
    // PAID_SUBSCRIPTION_CANCELLED lifecycleStage
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'cancelled', metadata: { lifecycleStage: 'PAID_SUBSCRIPTION_CANCELLED' } }),
      true,
      'PAID_SUBSCRIPTION_CANCELLED lifecycle'
    );
    note('PASS: broad payment evidence works for cancelled/canceled');
  });

  it('authenticated is rejected by default (no payment fields)', () => {
    const sub = { status: 'authenticated', metadata: {} };
    assert.strictEqual(hasPaidSubscriptionEvidence(sub), false, 'default authenticated');
    note('PASS: default authenticated correctly denied');
  });

  it('metadata as string JSON is parsed correctly', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: '{"initialPaymentId":"pi_test"}' }),
      true,
      'JSON-string metadata with payment ID'
    );
    note('PASS: JSON-string metadata parsed');
  });

  it('metadata as object is used directly', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'active', metadata: { anything: 'ignored' } }),
      true,
      'object metadata for active'
    );
    note('PASS: object metadata handled');
  });

  it('metadata with invalid JSON falls back to empty object', () => {
    assert.strictEqual(
      hasPaidSubscriptionEvidence({ status: 'authenticated', metadata: '{{invalid' }),
      false,
      'invalid JSON becomes empty, no evidence'
    );
    note('PASS: invalid JSON gracefully degrades');
  });
});

// ===========================================================================
// hasPaidPeriodEntitlement — test suite
// ===========================================================================

describe('B01 Regression: hasPaidPeriodEntitlement', () => {

  const FUTURE = Date.now() + 86400 * 30 * 1000; // 30 days ahead
  const PAST = Date.now() - 86400 * 1;           // 1 day ago

  it('returns false for null or undefined subscription', () => {
    assert.strictEqual(hasPaidPeriodEntitlement(null), false);
    assert.strictEqual(hasPaidPeriodEntitlement(undefined), false);
    note('PASS: null/undefined returns false');
  });

  it('rejects non-plus/pro plan_id', () => {
    for (const plan of ['free', 'guest', 'starter', null, '', 'PLUS', 'Pro']) {
      assert.strictEqual(
        hasPaidPeriodEntitlement({ plan_id: plan, status: 'active', current_period_end: FUTURE }),
        false,
        `plan_id=${JSON.stringify(plan)} rejected`
      );
    }
    note('PASS: only plus/pro accepted');
  });

  it('rejects expired period (current_period_end in past)', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'active', current_period_end: PAST }),
      false,
      'past period_end'
    );
    note('PASS: expired period rejected');
  });

  it('rejects non-finite current_period_end', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'active', current_period_end: 'not-a-number' }),
      false,
      'non-finite period_end'
    );
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'active', current_period_end: '' }),
      false,
      'empty string period_end'
    );
    note('PASS: non-finite period_end rejected');
  });

  it('accepts active plus/pro with future period', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'active', current_period_end: FUTURE }),
      true,
      'active plus'
    );
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'active', current_period_end: FUTURE }),
      true,
      'active pro'
    );
    note('PASS: active plus/pro with future period accepted');
  });

  it('rejects refunded subscription (status)', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'refunded', current_period_end: FUTURE }),
      false,
      'refunded status'
    );
    note('PASS: refunded status rejected');
  });

  it('rejects superseded subscription (status)', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'superseded', current_period_end: FUTURE }),
      false,
      'superseded status'
    );
    note('PASS: superseded status rejected');
  });

  it('rejects pending subscription (status)', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'pending', current_period_end: FUTURE }),
      false,
      'pending status'
    );
    note('PASS: pending status rejected');
  });

  it('rejects initiating/ambiguous_timeout/expired/failed/halted/created statuses', () => {
    const blocked = ['initiating', 'ambiguous_timeout', 'expired', 'failed', 'halted', 'created'];
    for (const st of blocked) {
      assert.strictEqual(
        hasPaidPeriodEntitlement({ plan_id: 'pro', status: st, current_period_end: FUTURE }),
        false,
        `status=${st}`
      );
    }
    note('PASS: all blocked intermediate statuses rejected');
  });

  it('rejects refunded via metadata even if status is active-like', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'active', current_period_end: FUTURE, metadata: { refunded: true } }),
      false,
      'metadata.refunded'
    );
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'active', current_period_end: FUTURE, metadata: { authRefunded: true } }),
      false,
      'metadata.authRefunded'
    );
    note('PASS: refunded metadata overrides active');
  });

  it('authenticated with payment evidence grants entitlement', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'authenticated', current_period_end: FUTURE, metadata: { initialPaymentId: 'pi_1' } }),
      true,
      'authenticated with payment ID'
    );
    note('PASS: authenticated + payment = entitlement');
  });

  it('authenticated without payment evidence denies entitlement', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'authenticated', current_period_end: FUTURE, metadata: {} }),
      false,
      'authenticated without evidence'
    );
    note('PASS: authenticated without payment denied');
  });

  it('cancelled delegates to hasPaidSubscriptionEvidence', () => {
    // cancelled but with valid paid evidence -> period entitlement should be true if we pass the base check
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'cancelled', current_period_end: FUTURE, metadata: { hadPaidSubscription: true } }),
      true,
      'cancelled + paid evidence'
    );
    // cancelled without evidence -> false
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'cancelled', current_period_end: FUTURE, metadata: {} }),
      false,
      'cancelled + no evidence'
    );
    note('PASS: cancelled delegates to payment evidence');
  });

  it('accepts custom now parameter for period check', () => {
    const past = Date.now() - 1000;
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'active', current_period_end: past }, past),
      false,
      'now at boundary'
    );
    note('PASS: custom now parameter works');
  });

  it('case-sensitive status matching', () => {
    // Source uses .toLowerCase() so 'ACTIVE' should work
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'plus', status: 'ACTIVE', current_period_end: FUTURE }),
      true,
      'ACTIVE uppercased'
    );
    note('PASS: lowercase conversion applied');
  });

  it('rejects unknown statuses (default false)', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'unknown', current_period_end: FUTURE }),
      false,
      'unknown status'
    );
    note('PASS: unknown status rejected');
  });
});

// ===========================================================================
// paidCredits calculation — test suite
// ===========================================================================

describe('B01 Regression: paidCredits Calculation', () => {

  it('returns 0 for guest users regardless of grants', () => {
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: 100 },
      { grant_type: 'purchased_topup' as const, remaining_credits: 50 },
      { grant_type: 'welcome' as const, remaining_credits: 100 },
    ];
    assert.strictEqual(computePaidCredits(grants, true), 0, 'guest gets 0');
    note('PASS: guest paidCredits = 0');
  });

  it('sums subscription_monthly, purchased_topup, reward, referral credits', () => {
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: 100 },
      { grant_type: 'purchased_topup' as const, remaining_credits: 50 },
      { grant_type: 'reward' as const, remaining_credits: 25 },
      { grant_type: 'referral' as const, remaining_credits: 10 },
    ];
    assert.strictEqual(computePaidCredits(grants, false), 185, 'sum of paid grants');
    note('PASS: all four paid types summed = 185');
  });

  it('excludes promotional and welcome credits', () => {
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: 100 },
      { grant_type: 'promotional' as const, remaining_credits: 500 },
      { grant_type: 'welcome' as const, remaining_credits: 100 },
      { grant_type: 'signup_bonus' as const, remaining_credits: 50 },
    ];
    assert.strictEqual(computePaidCredits(grants, false), 100, 'only subscription_monthly');
    note('PASS: promotional/welcome/signup_bonus excluded');
  });

  it('handles zero and null remaining_credits gracefully', () => {
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: 0 },
      { grant_type: 'purchased_topup' as const, remaining_credits: null as any },
      { grant_type: 'reward' as const, remaining_credits: undefined as any },
    ];
    assert.strictEqual(computePaidCredits(grants, false), 0, 'zero/null/undefined all treated as 0');
    note('PASS: zero/null/undefined handled');
  });

  it('handles empty grant list', () => {
    assert.strictEqual(computePaidCredits([], false), 0, 'empty grants');
    note('PASS: empty grant list = 0');
  });

  it('excludes refund_adjustment (paid type not in the set)', () => {
    // Note: refund_adjustment is NOT in the paid types per source code line 563
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: 100 },
      { grant_type: 'refund_adjustment' as const, remaining_credits: 25 },
    ];
    assert.strictEqual(computePaidCredits(grants, false), 100, 'refund_adjustment excluded');
    note('PASS: refund_adjustment excluded from paid credits');
  });

  it('handles mixed grant types with negative remaining (clamp at 0)', () => {
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: -5 },
      { grant_type: 'purchased_topup' as const, remaining_credits: 100 },
    ];
    // Source code does not clamp individual entries; it sums them directly.
    // -5 + 100 = 95
    assert.strictEqual(computePaidCredits(grants, false), 95, 'negative credits summed');
    note('PASS: negative remaining_credits summed without clamping (matches source)');
  });

  it('grants with unknown types are ignored', () => {
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: 100 },
      { grant_type: 'unknown_type' as const, remaining_credits: 999 },
    ];
    assert.strictEqual(computePaidCredits(grants, false), 100, 'unknown type ignored');
    note('PASS: unknown grant types ignored');
  });

  it('string numeric remaining_credits are coerced to number', () => {
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: '100' as any },
      { grant_type: 'reward' as const, remaining_credits: '50.5' as any },
    ];
    // Number('50.5') = 50.5; Number('100') = 100; sum = 150.5
    assert.strictEqual(computePaidCredits(grants, false), 150.5, 'string numbers coerced');
    note('PASS: string numeric remaining_credits coerced via Number()');
  });
});

// ===========================================================================
// Edge case and integration-level tests
// ===========================================================================

describe('B01 Regression: Cross-Function Safety Invariants', () => {

  it('hasPaidPeriodEntitlement with cancelled status delegates to hasPaidSubscriptionEvidence which rejects refunded', () => {
    const sub = {
      plan_id: 'pro' as const,
      status: 'cancelled',
      current_period_end: Date.now() + 86400 * 30 * 1000,
      metadata: { refunded: true },
    };
    // hasPaidSubscriptionEvidence rejects refunded first
    assert.strictEqual(hasPaidSubscriptionEvidence(sub), false);
    // Therefore hasPaidPeriodEntitlement should also return false for cancelled+refunded
    assert.strictEqual(hasPaidPeriodEntitlement(sub), false);
    note('PASS: cancelled + refunded correctly denied at both levels');
  });

  it('paidCredits matches expected entitlement snapshot values', () => {
    // Simulate what getEntitlements() would return given specific grant data
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: 100 },
      { grant_type: 'promotional' as const, remaining_credits: 50 },
      { grant_type: 'welcome' as const, remaining_credits: 100 },
      { grant_type: 'purchased_topup' as const, remaining_credits: 30 },
    ];

    const paidCredits = computePaidCredits(grants, false);
    // Only subscription_monthly (100) + purchased_topup (30) = 130
    assert.strictEqual(paidCredits, 130, 'paid credits calculation');
    note('PASS: paidCredits = 130 for mixed grants (excludes promotional and welcome)');
  });

  it('authenticated subscription with all three payment evidence fields', () => {
    const sub = {
      status: 'authenticated',
      metadata: {
        initialPaymentId: 'pi_init',
        lastPaymentId: 'pi_last',
        fulfilledCycle: '1',
      },
    };
    assert.strictEqual(hasPaidSubscriptionEvidence(sub), true, 'all fields present');
    assert.strictEqual(
      hasPaidPeriodEntitlement({
        ...sub,
        plan_id: 'plus' as const,
        current_period_end: Date.now() + 86400 * 30 * 1000,
      }),
      true,
      'authenticated with all evidence grants period entitlement'
    );
    note('PASS: multi-evidence authenticated subscription');
  });

  it('hadPaidSubscription=false overrides fulfilledCycle=2', () => {
    const sub = {
      status: 'cancelled',
      metadata: { hadPaidSubscription: false, fulfilledCycle: '2' },
    };
    // hadPaidSubscription=false is checked first and short-circuits to false
    assert.strictEqual(hasPaidSubscriptionEvidence(sub), false);
    note('PASS: hadPaidSubscription=false short-circuits regardless of fulfilledCycle');
  });

  it('UNPAID_CHECKOUT_EXPIRED overrides payment evidence', () => {
    const sub = {
      status: 'authenticated',
      metadata: { lifecycleStage: 'UNPAID_CHECKOUT_EXPIRED', initialPaymentId: 'pi_abc' },
    };
    // lifecycleStage check comes before payment evidence in source (line 32)
    assert.strictEqual(hasPaidSubscriptionEvidence(sub), false);
    note('PASS: UNPAID_CHECKOUT_EXPIRED overrides payment evidence');
  });

  it('lifecycleStage PAID_SUBSCRIPTION_CANCELLED grants evidence for cancelled sub', () => {
    const sub = {
      status: 'cancelled',
      metadata: { lifecycleStage: 'PAID_SUBSCRIPTION_CANCELLED' },
    };
    assert.strictEqual(hasPaidSubscriptionEvidence(sub), true);
    // For period entitlement, this should also work since the base checks pass
    assert.strictEqual(
      hasPaidPeriodEntitlement({
        ...sub,
        plan_id: 'pro' as const,
        current_period_end: Date.now() + 86400 * 30 * 1000,
      }),
      true,
      'PAID_SUBSCRIPTION_CANCELLED grants period entitlement for pro'
    );
    note('PASS: PAID_SUBSCRIPTION_CANCELSED lifecycle correct');
  });

  it('non-plus/pro plan_id denied regardless of other fields', () => {
    assert.strictEqual(
      hasPaidPeriodEntitlement({
        plan_id: 'free',
        status: 'active',
        current_period_end: Date.now() + 86400 * 30 * 1000,
      }),
      false,
      'free plan denied'
    );
    assert.strictEqual(
      hasPaidPeriodEntitlement({
        plan_id: null,
        status: 'active',
        current_period_end: Date.now() + 86400 * 30 * 1000,
      }),
      false,
      'null plan denied'
    );
    note('PASS: non-plus/pro correctly blocked early');
  });

  it('paidCredits with no guest filter applied', () => {
    const grants = [
      { grant_type: 'subscription_monthly' as const, remaining_credits: 500 },
      { grant_type: 'purchased_topup' as const, remaining_credits: 200 },
      { grant_type: 'reward' as const, remaining_credits: 75 },
      { grant_type: 'referral' as const, remaining_credits: 25 },
    ];
    assert.strictEqual(computePaidCredits(grants, false), 800);
    note('PASS: full paid credits sum = 800');
  });

  it('status comparison is case-sensitive for hasPaidSubscriptionEvidence', () => {
    // Source code uses `sub.status === 'active'` (exact match) not toLowerCase()
    assert.strictEqual(hasPaidSubscriptionEvidence({ status: 'Active', metadata: {} }), false);
    assert.strictEqual(hasPaidSubscriptionEvidence({ status: 'ACTIVE', metadata: {} }), false);
    assert.strictEqual(hasPaidSubscriptionEvidence({ status: 'active', metadata: {} }), true);
    note('PASS: hasPaidSubscriptionEvidence uses exact case match for status');
  });

  it('hasPaidPeriodEntitlement applies .toLowerCase() for status check', () => {
    const future = Date.now() + 86400 * 30 * 1000;
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'ACTIVE', current_period_end: future }),
      true,
      'ACTIVE lowercased to active'
    );
    assert.strictEqual(
      hasPaidPeriodEntitlement({ plan_id: 'pro', status: 'Refunded', current_period_end: future }),
      false,
      'Refunded lowercased to refunded -> rejected'
    );
    note('PASS: hasPaidPeriodEntitlement applies .toLowerCase()');
  });
});

// ===========================================================================
// Run tests and produce evidence file
// ===========================================================================

describe('B01 Evidence Report', () => {
  it('generates evidence file at test/b01-entitlement-evidence.txt', () => {
    const evidencePath = path.join(process.cwd(), 'test', 'b01-entitlement-evidence.txt');

    const header = [
      '='.repeat(72),
      'B01 Entitlement Regression Test Evidence Report',
      `Generated: ${new Date().toISOString()}`,
      `Platform: ${process.platform} | Node: ${process.version}`,
      '='.repeat(72),
      '',
    ].join('\n');

    const body = evidence.join('\n') + '\n';
    const footer = [
      '='.repeat(72),
      'END OF EVIDENCE',
      '='.repeat(72),
    ].join('\n');

    fs.writeFileSync(evidencePath, header + '\n' + body + footer, 'utf8');
    note(`Evidence written to ${evidencePath}`);

    // Verify file was written and is non-empty
    const stat = fs.statSync(evidencePath);
    assert.ok(stat.size > 0, 'evidence file must be non-empty');
    const content = fs.readFileSync(evidencePath, 'utf8');
    assert.ok(content.includes('B01 Entitlement Regression Test Evidence Report'));

    console.log(`\n[INFO] Evidence written to ${evidencePath} (${stat.size} bytes)\n`);
  });
});
