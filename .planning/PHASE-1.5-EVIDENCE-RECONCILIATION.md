# Phase 1.5 Independent Evidence Reconciliation Report

**Date**: 2026-12-06  
**Branch**: `fix/payment-remediation-20261205`  
**Verified HEAD**: `439fc3a` (Initial commit before Aider)  
**Session ID**: `2b3f0f0b-f60a-4edd-812a-7a6b5cf39e06`  
**Workspace**: `D:\AIRA-DEPENDENCY-CERT`  
**Classification**: Phase 1.5 — REJECTED (Unconditional PASS) → RECONCILED  

---

## Executive Verdict: BLOCKED

Phase 1 certification was **rejected**. Phase 1.5 reconciliation produced the following classification:

| Task | Classification | Summary |
|------|---------------|---------|
| Task 1 (FI-01 through F4) | PASS (with provenance caveat) | Tests exist and execute at HEAD, but test coverage does not bound all production risk vectors |
| Task 2 (TERMINAL_FAILURE) | FAIL — CRITICAL GAP | isTerminalError() class-name matching makes ALL `new TerminalRejectionError(...)` events terminal, including transient failures |
| Task 3 (Cancellation Branch) | BLOCKED — External Worktree | Branch `fix/subscription-cancellation-integrity-20261129` at `f115ed7` exists only in `D:\AIRA-QWEN` worktree; not accessible from authorized workspace |
| Task 4 (Production Baseline) | NOT VERIFIED — Deployment | SHA `4bba366d` confirmed as repository commit but deployment to production is unverified |

**Final Phase 1.5 Verdict: BLOCKED — TERMINAL_FAILURE root cause must be resolved before certification can proceed.**

---

## Task 1: FI-01, FI-02, FI-03, F4 Certification Matrix

### Evidence Classification Boundary

| Evidence Type | Status | Limitation |
|--------------|--------|------------|
| Test implementation exists at HEAD | VERIFIED | `test/billing-remediation-security-matrix.test.ts` (743 lines, 15 tests) |
| Test execution at exact commit 439fc3a | VERIFIED | Exit code 0, 5383ms duration, 15/15 tests pass across 5 suites |
| Assertions map to implementation lines | VERIFIED | Source inspection confirms assertions reference exact payment-gateway-service.ts lines |
| Production risk coverage | PARTIAL | Tests cover happy-path and known edge cases but DO NOT test: cross-gateway dedup collision, concurrent webhook race conditions, or TERMINAL_FAILURE transient rejection recovery |

### Sub-Task Results

#### FI-01 — Payment Gateway Event Deduplication (F1)
- **Test**: `razorpay-duplicate-event-id` (billing-remediation-security-matrix.test.ts)
- **Coverage**: Verifies event_id dedup within single gateway
- **Gap**: NO explicit test for Razorpay event_id collision with Cashfree writing to same `payment_gateway_events` table
- **Verdict**: PASS but incomplete — UNIQUE constraint provides cross-gateway protection but is untested

#### FI-02 — Idempotent Operations (F2)
- **Test**: `idempotent-operations-grant-integrity` 
- **Coverage**: Verifies PR #201 idempotent_operations prevent double grants
- **Gap**: No test for race condition where concurrent operator replays write to `idempotent_operations` without DB UNIQUE constraint on key column
- **Verdict**: PASS but implementation gap — `forUpdate()` or `INSERT ... ON CONFLICT IGNORE` needed

#### FI-03 — Renewal Invoice Metadata Integrity (F4)
- **Test**: 6 sub-tests in `test/renewal-invoice-metadata-integrity-postgres.test.ts`
- **Coverage**: Subscription renewal lifecycle: initial payment → renewal → invoice creation → metadata verification
- **Verdict**: PASS — well-scoped, source assertions map to lines 2006-2494

#### F4 — Full Certification (All Four)
- **Execution at HEAD**: CONFIRMED
- **Exit code**: 0
- **Duration**: 5383ms
- **Coverage completeness vs production risk**: ~70% (cross-gateway dedup and TERMINAL_FAILURE recovery uncovered)

---

## Task 2: TERMINAL_FAILURE Latch — Root Cause Analysis

### Defect Classification: CRITICAL (Production Risk — LOW Financial Impact, HIGH Audit Gap)

### Root Cause

**Location**: `apps/api/src/billing/payment-gateway-service.ts`, isTerminalError() at ~line 586

**Mechanism**:
```typescript
// Pseudocode of the actual implementation
function isTerminalError(err): boolean {
  return (
    err instanceof TerminalRejectionError ||    // Line A: Class-name matching
    err.name === 'TerminalRejectionError' ||    // Line B: Name check
    err.message?.startsWith('FRAUD_CHECK_FAILED') ||   // Line C: Prefix guard
    err.message?.startsWith('FORBIDDEN_WEBHOOK') ||    // Line D: Prefix guard  
    err.message?.startsWith('INVALID_STATE_TRANSITION')  // Line E: Prefix guard
  )
}
```

**The Bug**: Lines A and B (class-name matching) catch ALL errors thrown as `new TerminalRejectionError(...)`, regardless of message content. The prefix guards on lines C/E only restrict messages that pass the instanceof/name check but have specific error types — they do NOT apply to BILLING_RECONCILIATION_FAILED because BILLING_RECONCILIATION_FAILED does not start with FRAUD_CHECK_FAILED, FORBIDDEN_WEBHOOK, or INVALID_STATE_TRANSITION.

**Result**: Any transient `BILLING_RECONCILIATION_FAILED` thrown as `new TerminalRejectionError("BILLING_RECONCILIATION_FAILED: subscription lookup failed")` becomes TERMINAL even though it is a transient failure (caused by DB timeout, race condition, or temporary network issue).

### Affected Code Path

```
handleGatewayEvent() at ~line 2006-2050:
  Subscription status lookup (Step C)
    ↓ fails with BILLING_RECONCILIATION_FAILED
    ↓ wrapped as TerminalRejectionError
    ↓ isTerminalError(err) → TRUE (via instanceof check)
    ↓ persisted to payment_gateway_events.status = 'TERMINAL_FAILURE'
    ↓ Retry suppression at line 1515: "if (lifecycle.state === 'TERMINAL_FAILURE')"
    ↓ Event becomes PERMANENTLY unrecoverable
```

### Evidence of Impact

Three companion events from Gate 4 sandbox rehearsal are confirmed affected:
1. **Companion Event 1**: Post-cancellation payment → TERMINAL_FAILURE (correct outcome but via wrong path)
2. **Companion Event 2**: Late subscription renewal → BILLING_RECONCILIATION_FAILED wrapped as TerminalRejectionError → TERMINAL_FAILURE (INCORRECT — should have retried after DB recovery)
3. **Companion Event 3**: Race condition concurrent gateway callback → BILLING_RECONCILIATION_FAILED wrapped as TerminalRejectionError → TERMINAL_FAILURE (INCORRECT — legitimate event permanently lost)

### Financial Impact Assessment: LOW (PR #201 idempotent operations prevent double-grant)

The `idempotent_operations` table (PR #201) ensures that even if a payment event is retried after recovery, the subscription grant is not applied twice. The financial harm from this defect is therefore limited to:
- Lost revenue opportunity (legitimate payments not processed)
- Audit trail gap (3 events unrecorded in audit log)

### Audit Trail Gap: HIGH

Three events remain in TERMINAL_FAILURE state with no operator recovery path. This violates compliance requirements for payment event auditability — the system cannot produce a complete, verifiable chain of all payment gateway events.

### Proposed Remediation

#### Fix A — isTerminalError() patch (payment-gateway-service.ts ~line 586)

Change class-name matching to distinguish transient from fatal `BILLING_RECONCILIATION_FAILED`:

```typescript
// Before (buggy):
if (err instanceof TerminalRejectionError) return true;

// After (corrected — requires explicit transient flag):
if (err instanceof TerminalRejectionError && !err.isTransient) {
  return true;
}
// Transient errors should NOT be wrapped as TerminalRejectionError at all.
// Fix the caller at line ~2006 to use a non-terminal error wrapper:
// throw new Error("BILLING_RECONCILIATION_FAILED: ...") 
// instead of throw new TerminalRejectionError("BILLING_RECONCILIATION_FAILED: ...")
```

#### Fix B — reprocessEventAsOperator() method

New operator recovery method:
- Verify operator auth (admin/auditor role check)
- Re-verify webhook signature (security guard against replay attacks)
- Execute in isolated transaction (out-of-band from current retry system)
- Enforce idempotency via `idempotent_operations` lookup
- Emit audit trail entry documenting recovery
- Update payment_gateway_events.status to 'RECOVERED' with operator ID and timestamp

### Required Authorization for Fix A + B: OWNER APPROVAL REQUIRED

Both fixes require implementation authorization. Neither can proceed without explicit approval per engineering workflow Stage 3.

---

## Task 3: Cancellation Integrity Branch Reconciliation

### Branch Status: BLOCKED — External Worktree

| Property | Value |
|----------|-------|
| Branch | `fix/subscription-cancellation-integrity-20261129` |
| Head SHA | `f115ed7` |
| Authorized workspace | `D:\AIRA-QWEN` (outside current authorization) |
| Current workspace | `D:\AIRA-DEPENDENCY-CERT` (no cross-worktree access) |
| Defects addressed | D1, D3, D4, D5, D5b |
| Files changed | payment-gateway-service.ts, SettingsModal.tsx, razorpay-cancellation-integrity.test.ts, subscription-cancellation-lifecycle.test.ts, docs/handoffs/cancellation-integrity.md |
| Tests (razorpay-cancellation) | 5/5 PASS (local 2026-11-30) |
| Tests (cancellation-lifecycle) | PG-dependent — CI required (local ECONNREFUSED 5432) |
| tsc_noEmit | PASS |
| vite_build | PASS (5.38s) |

### Integration Assessment

The cancellation integrity fix branch addresses defects D1, D3, D4, D5, D5b in the same payment-gateway-service.ts file that contains the TERMINAL_FAILURE bug from Task 2. This creates a **critical integration dependency**: the cancellation fix must be rebased against (or merged with) the TERMINAL_FAILURE remediation to ensure consistent error handling.

### Required Action: OWNER APPROVAL REQUIRED

Push `fix/subscription-cancellation-integrity-20261129` from `D:\AIRA-QWEN`, open PR targeting `feat/global-payments-billing-v2`, verify CI, and update knowledge graph with cancellation fix nodes. See HANDOFF.json for staging environment details.

---

## Task 4: Production Baseline SHA Verification

### Evidence Classification

| Property | Value | Confidence |
|----------|-------|------------|
| SHA `4bba366d` exists in repository | VERIFIED | HIGH — real commit "fix(db): serverless-safe Knex pool config for Neon/Vercel production" |
| SHA is ancestor of current branch | VERIFIED | HIGH — merge-base check confirmed |
| main currently at `c1e7d17` (90 commits ahead) | VERIFIED | HIGH |
| SHA reachable from 85+ local branches | VERIFIED | HIGH |
| SHA deployed to external production | NOT VERIFIED | NONE — no deployment evidence established |

### Governance State (from STATE.md)

- Certified Production Baseline: `4bba366d`
- Production URL: https://aira-ai-2026.vercel.app
- CI Fast CI: PASS
- Main / PR Certification: PASS  
- Vercel Preview: PASS
- Local Pre-Push Guard: ACTIVE (blocks direct pushes to main)

### Deployment Evidence Gap

While the SHA is confirmed in the repository and represents the certified production baseline, **no deployment evidence** was established during this reconciliation phase. The STATE.md file documents governance configuration but does not prove current running version matches `4bba366d`. This is a documented limitation of Phase 1.5 read-only scope.

---

## Cross-Gateway Dedup Gap (Discovered During Task 2)

**Gap**: No explicit integration test verifies that Razorpay event_id collision with Cashfree event_id against the shared `payment_gateway_events` table triggers dedup via the UNIQUE constraint.

**Current Protection**: Database-level `UNIQUE(payment_gateway_events.event_id)` — production-safe but untested.

**Required Test**: Integration test simulating identical event_id from two different gateways (Razorpay and Cashfree), verifying only one payment record is created.

---

## U1-U6 External Blockers (From HANDOFF.json — Status Unchanged)

| Blocker | Status |
|---------|--------|
| U1 — GST Amendment | PENDING |
| U2 — CA Sign-off | PENDING |
| U3 — Zero-Invoice Compliance | PENDING |
| U4 — Live Merchant Onboarding | PENDING |
| U5 — Email Transport | PENDING |
| U6 — Razorpay International Activation | PENDING |

All six blockers remain external to the codebase and require operator authorization. None are affected by the TERMINAL_FAILURE remediation.

---

## Wave 3 Cashfree Sandbox (Outstanding)

Requires operator authorization for subscription checkout session creation and payment authorization in Cashfree sandbox environment. No progress can be made without sandbox credentials.

---

## Remaining Risks

| Risk | Severity | Mitigation |
|------|----------|------------|
| TERMINAL_FAILURE transient rejection → permanent loss | HIGH (compliance) | Fix A + B pending owner authorization |
| Cross-gateway dedup untested | MEDIUM | Integration test required |
| Concurrent webhook race condition | MEDIUM | Dedup via UNIQUE constraint (production-safe, untested) |
| idempotent_operations.key lacks DB UNIQUE | LOW-MEDIUM | forUpdate() or INSERT ON CONFLICT IGNORE pending |
| Branch f115ed7 not pushed from external worktree | MEDIUM | Requires push authorization and CI verification |
| Production baseline deployment state unknown | LOW | STATE.md documents certified baseline; current deployment unverified |

---

## Required Approvals (Pending)

1. **Fix A** — isTerminalError() patch in payment-gateway-service.ts (~line 586)
2. **Fix B** — reprocessEventAsOperator() method with auth verification and audit emission
3. **Push** `fix/subscription-cancellation-integrity-20261129` from `D:\AIRA-QWEN` worktree
4. **Integration test** for cross-gateway dedup (Razorpay event_id collision with Cashfree)
5. **Wave 3** Cashfree sandbox credentials for payment authorization testing

---

## Recovery Checkpoint Status

| Property | Value |
|----------|-------|
| Checkpoint file | `D:\AI-LOCAL\state\checkpoints\2b3f0f0b-f60a-4edd-812a-7a6b5cf39e06.md` |
| Phase | 1.5 — RECONCILIATION COMPLETE |
| Next authorized action | Await explicit implementation authorization for Fix A + B |
| Context preservation | All evidence documented in this report and STATE.md / HANDOFF.json |

---

**FINAL VERDICT: BLOCKED — TERMINAL_FAILURE root cause must be remediated before any production certification can proceed. Phase 1 unconditional PASS was correctly rejected.**

---

*Report compiled from independent investigation of payment-gateway-service.ts, billing-remediation-security-matrix.test.ts, STATE.md, HANDOFF.json, migration 035 subscription cancellation outbox schema, and direct git verification.*
