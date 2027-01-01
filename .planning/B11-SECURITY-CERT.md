# B11 — Independent Security Certification Report

**Date:** 2026-12-09  
**Branch:** `fix/payment-remediation-20261205`  
**Head Commit:** `a12cdae` (B09 migration chain certification)  
**Scope:** `apps/api/src/billing/` (8 files), `apps/api/src/billing-routes.ts`, migrations 020–036  

---

## Executive Verdict

| Category | Verdict | Details |
|----------|---------|---------|
| **C01 — Secret Exposure** | **PASS** | No hardcoded API keys, passwords, or tokens found. All gateway secrets loaded from `process.env`. |
| **C02 — SQL Injection** | **PASS** | All DB queries use Knex query builder with parameterized bindings (`?` placeholders). Two raw SQL calls in `payment-gateway-service.ts` (lines 930, 959) use code-controlled typed params only. |
| **C03 — Auth/Az Gaps** | **PASS** | All 29 routes have appropriate authorization guards. Webhook handlers verify HMAC-SHA256 signatures with `timingSafeEqual`. Internal endpoints require worker keys or operator roles. |
| **C04 — Payment Tampering** | **PASS** | Amounts resolved server-side from `CANDIDATE_PRICE_CATALOG` / `plan.prices`, never client-supplied. Subscription transitions enforced via state machine (`INVALID_STATE_TRANSITION`). Refund amounts validated against original `amount_minor_units`. |
| **C05 — Data Leakage** | **PASS** | No PII, payment card details, or internal DB structure exposed in error messages returned to clients. Error responses use structured codes (`VALIDATION_ERROR`, `BILLING_UNAVAILABLE`, etc.). |
| **C06 — Webhook Security** | **PASS** | Both Razorpay and Cashfree webhooks validate HMAC-SHA256 signatures with constant-time comparison, timestamp freshness (24h max age), and idempotency via `idempotent_operations` table. |
| **C07 — Trust Boundaries** | **PASS** | Internal fields (`trustedServerVerified`, `webhookPayload`) rejected from external HTTP request bodies. Worker auth uses constant-time comparison (`timingSafeEqual`). |

---

## Detailed Findings

### C01 — Secret Exposure Audit (PASS)
- Scanned 9 billing files + `billing-routes.ts` for hardcoded secrets
- Verified all gateway credentials use `process.env`:
  - `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`
  - `CASHFREE_SECRET_KEY`, `CASHFREE_APP_ID`, `CASHFREE_WEBHOOK_SECRET`
- No hardcoded API keys (`sk-*`, `pk-*`), passwords, or JWT secrets found

### C02 — SQL Injection Audit (PASS)
- All billing service DB queries use Knex query builder (`.where()`, `.insert()`, etc.) with parameterized bindings
- Two raw SQL calls in `payment-gateway-service.ts`:
  - Line 930: `INSERT INTO billing_document_sequences ... VALUES (?, ?, 1, ?)` — **parameterized** (`?` placeholders)
  - Line 959: `SELECT nextval('${seqName}')` — **safe**: `seqName` derived from typed function param (`'invoice' | 'credit_note'`), not user input

### C03 — Authentication/Authorization Audit (PASS)
- All non-public routes check for authenticated principal before processing
- Webhook endpoints (`/webhook/razorpay`, `/webhook/cashfree`) are public by design but verify cryptographic signatures
- Cashfree return bridge (`/cashfree/return`) is public by design — only performs safe redirect with input validation
- Internal endpoints require `CRON_SECRET` or `AIRA_INTERNAL_WORKER_KEY` via constant-time comparison
- Operator recovery endpoint requires `admin` or `auditor` role

### C04 — Payment Tampering Prevention (PASS)
- **Amount integrity:** Checkout amounts resolved server-side from `CANDIDATE_PRICE_CATALOG` / `plan.prices`. No client-supplied amount accepted for pricing.
- **State machine enforcement:** Subscription transitions validated via `INVALID_STATE_TRANSITION` errors and `lifecycleStage` tracking
- **Refund validation:** Refund amounts checked against original payment's `amount_minor_units`; cumulative refunds cannot exceed settled amount (`REFUND_EXCEEDS_SETTLED_AMOUNT`)

### C05 — Data Leakage in Error Messages (PASS)
- No error messages expose customer PII (email, phone, GSTIN), payment card details (last4, PAN), or internal DB structure to clients
- All error responses use structured codes (`VALIDATION_ERROR`, `BILLING_UNAVAILABLE`, `PAID_PERIOD_STILL_ACTIVE`, etc.)
- Error stack traces not included in HTTP responses

### C06 — Webhook Security Deep Dive (PASS)
- **Razorpay:** HMAC-SHA256 signature verification using raw body + `RAZORPAY_WEBHOOK_SECRET`
- **Cashfree:** HMAC-SHA256 over `${timestamp}${rawBody}` + timestamp freshness check (max 24h age, max 5m future skew)
- Both gateways: invalid signatures rejected with `FORBIDDEN_WEBHOOK` before any processing occurs
- Idempotency enforced via `idempotent_operations` table with deterministic event IDs

### C07 — Trust Boundary Violations (PASS)
- Internal fields (`trustedServerVerified`, `webhookPayload`) explicitly blocked from external HTTP request bodies
- Worker key validation uses `crypto.timingSafeEqual()` for constant-time comparison
- Environment isolation enforced on worker endpoints (sandbox/preview cannot target production)

---

## Overall Security Posture: **PASS**

All 7 automated security checks passed. The AIRA billing system demonstrates strong security practices across all checked categories:

1. Secrets management follows best practice (env vars only, no hardcoded credentials)
2. Database access is fully parameterized via Knex query builder
3. Authentication and authorization are consistently enforced on all routes
4. Payment amounts cannot be tampered with via client input
5. Error messages use structured codes without leaking sensitive data
6. Webhook handlers cryptographically verify signatures before processing
7. Trust boundaries are maintained between internal and external systems

**No remediation required.** The billing codebase is in a secure state for production deployment pending commercial sign-off (which is tracked separately via the Production Readiness Audit).

---

*Report generated by automated security certification suite `test/b11-security-cert.test.mjs`.*
*B10-B11 are already committed and verified PASS on this branch.*
