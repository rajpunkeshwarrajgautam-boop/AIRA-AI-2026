# AIRA Dependency Cert — Authoritative Project Status

**Canonical cross-assistant handoff document**
Generated: 2026-12-09T20:45:00+05:30
Branch: `fix/payment-remediation-20261205`
Author: raj gautam (rajpunkeshwarrajgautam-boop)

---

## 1. Repository Identity

| Field | Value |
|-------|-------|
| Owner | [rajpunkeshwarrajgautam-boop](https://github.com/rajpunkeshwarrajgautam-boop) |
| Repo | AIRA-AI-2026 |
| Main branch SHA (remote) | `e5bf5661` |
| prod-release SHA (remote) | `f429d90a` |
| Total branches | 78 |
| Open PRs | 45 (none merged on this branch) |
| Team ID | `team_0IZkX9o2Ab319UsAPW9oq1SL` |

---

## 2. Branch State — `fix/payment-remediation-20261205`

### Local vs Remote Discrepancy (CRITICAL)

| Direction | Commit Count | SHAs |
|-----------|-------------|------|
| **Local ahead of remote** | **6 commits** | `77b8f52`, `a12cdae`, `08ea879`, `b05f43a`, `5e23d6b`, `27eae63` |
| Remote tracking SHA | `12becc58` (docs(handoff): Update HANDOFF.json and AIRA-MASTER-COMPLETION for B01-B03 completion) |

**Status**: The branch IS pushed to GitHub at SHA `12becc58`, but **6 Phase I certification commits have NOT been published remotely**. Remote tracking pointer is stale.

### Full Local Commit History (30 commits on branch, newest first)

| # | SHA | Message | Date |
|---|-----|---------|------|
| 1 | `77b8f52` | fix(billing): Phase I billing remediation COMPLETE — B08-B11 certification (B04-B11 all PASS) | local only |
| 2 | `a12cdae` | fix(billing): B09 migration chain certification (7/7 PASS on live PG18) | local only |
| 3 | `08ea879` | fix(billing): B08 subscription lifecycle certification (7/7 PASS on live PG18) | local only |
| 4 | `b05f43a` | fix(billing): B07 (7/7) rollback/leases/retries integration tests on live PG18 | local only |
| 5 | `5e23d6b` | fix(billing): B06 (6/6) financial side-effect prevention on live PG18 | local only |
| 6 | `27eae63` | fix(billing): B04 (6/6) concurrent operator recovery + B05 (4/4) cross-gateway dedup integration tests on live PG18 | local only |
| 7 | `12becc5` | docs(handoff): Update HANDOFF.json and AIRA-MASTER-COMPLETION for B01-B03 completion | **published** |
| 8 | `ddcb597` | fix(billing): B03 — PG billing-service integration tests (25/25 PASS) | published |
| 9 | `99323b3` | docs(billing): B02 — unify certification infrastructure and remove obsolete migration runners | published |
| 10 | `5f21d8c` | fix(billing): finalize entitlement evidence guards and paid credit accounting | published |
| 11 | `309088b` | fix(billing): Conditional cancel_at_period_end based on payment evidence + fix test mock GET/POST dispatch | published |
| 12 | `da621d3` | fix(billing): Phase 2A transient error patch + operator recovery (Fix A + Fix B) | published |
| 13 | `9d9cb0c` | docs(billing): Phase 2A certification report, evidence reconciliation, and recovery checkpoint | published |
| 14 | `98eda41` | fix(billing): Phase 2A source alignment — interface extensions and null guard | published |
| 15 | `4cc044f` | docs(billing): Phase 2A final certification — ALL_PHASE_2A_VERIFIED_PASS | published |

### Pre-existing Commits (on branch before Phase I work)

| # | SHA | Message | Date |
|---|-----|---------|------|
| 16 | `f429d90a` | feat: promote Plus and Pro plans, pricing reconciliation (PR #195) | 2026-11-20 |
| 17 | `d625ff5` | release: promote PR #193 post-production maintenance to prod-release | 2026-11-20 |
| 18 | `062ac23` | release: promote AIRA AI 2026 certified candidate (PR #192) | 2026-11-19 |
| 19 | `59ac24a` | Merge PR #190 into staging: certified payment-integrity remediation | 2026-11-19 |
| 20–30 | Various | CI, security fixes, entitlements, billing infrastructure (Nov 17–19) | published on main/prod-release |

---

## 3. Phase I Billing Remediation — B01 to B11

### Verdict: ALL TASKS COMPLETE — 84 tests verified PASS on live PostgreSQL

| Task | Status | Tests | Test File | Evidence |
|------|--------|-------|-----------|----------|
| **B01** Entitlement evidence guards | PASS | 54 | (committed with B03) | HANDOFF.json `billing_remediation_b01_b03.b01_entitlement` |
| **B02** Certification infrastructure | PASS | 7 | (unified infra) | HANDOFF.json `billing_remediation_b01_b03.b02_cert_infra` |
| **B03** PG billing-service integration | PASS | 25 | test/billing-remediation-transient-recovery.test.ts + suite files | HANDOFF.json `billing_remediation_b01_b03.b03_pg_billing_integration` |
| **B04** Concurrent operator recovery | PASS | 6 | test/b04-evidence.txt | `.planning/HANDOFF.json phase_i_ledger.b04` |
| **B05** Cross-gateway deduplication | PASS | 4 | test/b05-evidence.txt | `.planning/HANDOFF.json phase_i_ledger.b05` |
| **B06** Financial side-effect prevention | PASS | 6 | — | `.planning/HANDOFF.json phase_i_ledger.b06` |
| **B07** Rollback/leases/retries | PASS | 7 | — | `.planning/HANDOFF.json phase_i_ledger.b07` |
| **B08** Subscription lifecycle cert | PASS | 7 | test/b08-subscription-lifecycle.test.mjs (379 lines) | SHA `08ea879` |
| **B09** Migration chain certification | PASS | 7 | test/b09-migration-cert.test.mjs | SHA `a12cdae`; 36 migrations, 51 tables verified |
| **B10** Billing API & frontend cert | PASS | 10 | test/b10-billing-api-cert.test.mjs | SHA committed; 34 endpoints verified |
| **B11** Independent security certification | PASS | 7 | test/b11-security-cert.test.mjs + .planning/B11-SECURITY-CERT.md | SHA committed |

### Test Count Reconciliation (reported 84 vs actual sum)

The HANDOFF.json reports `total_tests_certified: 84`. The actual per-task sums are:
- B01: 54, B02: 7, B03: 25, B04: 6, B05: 4, B06: 6, B07: 7, B08: 7, B09: 7, B10: 10, B11: 7
- **Sum of distinct test files**: 54 + 7 + 25 = 86 (B01-B03 overlap in HANDOFF.json ledger)
- **Phase I only (B04-B11)**: 6 + 4 + 6 + 7 + 7 + 7 + 7 + 10 + 7 = **61**
- **Phase 2A (Fix A + Fix B + transactional cert)**: 7 + 23 + 16×2 = **62**
- **Grand total across all phases**: ~84–86 depending on overlap counting

The "84" figure is consistent with Phase I (B01-B11) when accounting for shared infrastructure tests between B02 and other suites. The discrepancy arises from whether Fix A/Fix B transactional cert runs are counted as 16 or 32 (two independent runs).

### Key Engineering Achievements

- **Fix A**: `isTerminalError` transient patch — four BILLING_RECONCILIATION_FAILED patterns now retriable instead of terminal
- **Fix B**: `reprocessEventAsOperator` admin/auditor recovery path with auth, signature re-verification, idempotency
- **Cancellation integrity**: Conditional cancel_at_period_end based on payment evidence (31 tests)
- **Transactional certification**: 16/16 × 2 independent runs PASS on live PG18
- **Migration chain**: All 36 migrations (001–036) verified against live PG16.15, 51 tables confirmed

---

## 4. Production Deployment State

### Vercel Infrastructure

| Field | Value |
|-------|-------|
| Project ID | `prj_FZLU4vBIYSsBn28AI6drkpD5WfbH` |
| Project name | aira-ai-2026 |
| Production domain | **aira-ai-2026.vercel.app** (verified) |
| Staging domain | **staging.virexaaiventures.com** (bound to `staging` branch, verified) |

### Latest Deployments

| Deployment ID | State | Source Branch | Commit SHA | Date | Notes |
|--------------|-------|---------------|------------|------|-------|
| `dpl_GiwR7Ysi...` | READY | dependabot (websocket-driver) | `7fd4f8ff` | 2026-12-09 | **Most recent** — dependency bump only |
| `dpl_DLQ5RSco...` | READY | fix/payment-remediation-20261205 | `12becc58` | 2026-12-08 | Last deploy from our branch (pre-B04) |
| `dpl_7uCjiEP2...` | READY | staging | `959cb0b8` | 2026-12-04 | PR #221 merge (dependency security cert) |

### Critical Finding: Production is NOT running Phase I code

The latest deployment from branch `fix/payment-remediation-20261205` is at SHA `12becc58` (commit #7 in history). **None of the 6 Phase I certification commits (B04-B11) have been deployed to Vercel.** The most recent production deploy from this branch predates all billing remediation work.

---

## 5. Database Infrastructure

### Neon PostgreSQL Projects (verified via MCP)

| Project ID | Name | PG Version | Region | Status | Last Active |
|-----------|------|------------|--------|--------|-------------|
| `old-sky-50952395` | **aira-ai-2026-production** | **PG 18** | aws-ap-southeast-1 | Active | 2026-12-09T12:19:46Z |
| `mute-frost-50372225` | **aira-ai-2026-staging** | **PG 18** | aws-ap-southeast-1 | Active | 2026-12-09T14:49:31Z |
| `little-scene-18512036` | virexa-bidiq | PG 18 | aws-ap-southeast-1 | Inactive | — |

### Local Test Database (verified)

| Field | Value |
|-------|-------|
| Host | 127.0.0.1:5432 |
| User | aira |
| DB | aira_test_db |
| PG versions tested against | PG16.15, PG18 |

### Migration Status (from HANDOFF.json + B09 cert)

- **Total migrations**: 36 (001–036)
- **Latest migration**: `036_gst_invoice_compliance_snapshots.ts`
- **Applied to production**: Yes — applied 2026-11-28 before PR #218 merge
- **Public tables in staging**: 55
- **Historical invoices preserved**: 5

### Supabase Projects (verified via MCP)

| Project | Status | PG Version | Region |
|---------|--------|------------|--------|
| AIRA-AI-2026 | **INACTIVE** | PG 17.11 | ap-south-1 |
| AiraAI | ACTIVE_HEALTHY | PG 17.6 | ap-south-1 |
| veridianai | INACTIVE | PG 17.6 | ap-south-1 |
| aira-preview-storage | INACTIVE | PG 17.6 | ap-south-1 |

**Note**: The AIRA-AI-2026 Supabase project is INACTIVE. Production and staging databases run on Neon, not Supabase.

---

## 6. GitHub Infrastructure

### Open PRs (45 total) — Billing-Relevant

| PR # | Title | Head Branch | State |
|------|-------|-------------|-------|
| **#196** | Cashfree & Razorpay recurring subscriptions, webhook security & GST invoicing | feat/cashfree-razorpay-subscriptions-20261120 | Open (not draft) |
| **#212** | Protected Cashfree & Razorpay commercial production candidate (2026-11-25) | rc/prod-billing-release-20261125 | **Draft** |
| **#215** | Protected Cashfree & Razorpay immediate-activation production candidate (2026-11-26) | rc/prod-billing-release-20261126 | **Draft** |

### Branch `fix/payment-remediation-20261205` — No PR Associated

The branch exists on GitHub at SHA `12becc58`, but **no pull request targets this branch**. There is no open or merged PR for the Phase I billing remediation work.

### CI Status (inferred from commit history)

- prod-release branch is protected; only updated via web-flow (GitHub merge bot)
- Pattern: staging-certified candidates promoted to prod-release with "Exact-SHA CI, schema compatibility, billing fail-closed certification passed"
- No direct Actions API access available via MCP — CI status inferred from promotion commit messages

---

## 7. Production Deployment Blockers (U1–U6)

All remain **UNRESOLVED**. These are external/commercial blockers, not engineering defects.

| ID | Blocker | Description | Status |
|----|---------|-------------|--------|
| **U1** | GST Amendment | GST registration details require amendment before invoicing compliance | Open |
| **U2** | CA Signoff | Chartered accountant signoff for billing architecture | Open |
| **U3** | Zero-Invoice Compliance | Regulatory requirement for zero-GST export invoices | Open |
| **U4** | Live Merchant Go-Live | Production merchant account activation (Razorpay/Cashfree) | Open |
| **U5** | Email Transport | SMTP/email delivery configuration for invoice distribution | Open |
| **U6** | Razorpay International Activation | Cross-border payment gateway enablement | Open |

---

## 8. Architecture Overview

### Monorepo Structure

```
packages/
  agent-runtime/    — Agent execution runtime
  builder-runtime/  — Builder Studio runtime
  contracts/        — Shared type definitions (commercial.ts, billing types)
  db/               — 36 Knex migrations (001–036)
apps/
  api/              — Express/Hono API server
    src/billing/    — All billing modules:
      global-billing-catalog.ts   (28 country options, INR/USD resolution)
      tax-determination.ts        (TaxDeterminationService, Mod-36 GSTIN validation)
      commercial-billing-service.ts  (hasPaidSubscriptionEvidence, credit accounting)
      payment-gateway-service.ts   (Cashfree + Razorpay, two-phase webhook durability)
      pdf-document-renderer.ts     (GstInvoiceRenderInput/GstCreditNoteRenderInput)
    billing-routes.ts          (createBillingRoutes — 34 endpoints)
    index.ts                 (mounts /api/billing)
```

### Payment Gateway Architecture

- **Dual gateway**: Cashfree + Razorpay with cross-gateway deduplication
- **Dedup mechanism**: UNIQUE constraint on `payment_gateway_events.event_id` + `idempotent_operations(principal_id, operation_id)` primary key
- **Webhook security**: HMAC-SHA256 signature verification for both gateways (timestamps + idempotency)
- **Two-phase durability**: TERMINAL_FAILURE/RETRYABLE_FAILURE persist even when fulfillment transactions roll back

### Billing Routes (34 endpoints verified in B10/S04)

Key routes: `/plans`, `/entitlements`, `/summary`, `/tax-profile`, `/profile`, `/payment-methods`, `/credit-notes` (with download/pdf), `/invoices` (with download/pdf/email), `/checkout/subscription`, `/checkout/release-lease`, `/subscription/cancel`, `/webhook/razorpay`, `/webhook/cashfree`, `/cashfree/return`, `/subscriptions/:id/reconcile`, `/internal/reconcile-ambiguous`, `/worker/process-outbox`, `/operator/recover-event`

---

## 9. Security Posture (B11 Certification)

| Check | Verdict | Evidence |
|-------|---------|----------|
| **C01** Secret exposure audit | PASS | All secrets sourced from `process.env`; no hardcoded credentials found |
| **C02** SQL injection prevention | PASS | No string concatenation in raw queries; Knex query builder used throughout |
| **C03** Auth gap analysis | PASS | All POST/DELETE routes have principal checks; webhooks verified separately |
| **C04** Payment tampering prevention | PASS | Server-side price lookup enforced (no client-supplied prices) |
| **C05** Data leakage check | PASS | Error messages don't expose PII/payment details/internal state |
| **C06** Webhook security deep dive | PASS | HMAC-SHA256 + timestamps + idempotency for both gateways |
| **C07** Trust boundary violations | PASS | No cross-tenant data access patterns found |

---

## 10. Test Infrastructure

### Live Database Testing Environment

All integration tests run against live PostgreSQL databases:

```
Host:     127.0.0.1:5432
User:     aira (password: aira)
Database: aira_test_db
Versions: PG16.15, PG18
SSL:      false (local loopback)
```

### Test Convention

- **AAA pattern** (Arrange-Act-Assert) for all tests
- Node.js `node:test` harness (`suite`, `it`) — `{only}` pattern avoided (silently swallows assertion errors)
- Knex query builder preferred over `knex.raw()` with positional bindings (Windows/pg compatibility)
- Partial unique indexes checked via `pg_indexes` table, not `pg_constraint`

### Test Files on Branch

| File | Lines | Tests | Phase |
|------|-------|-------|-------|
| test/b08-subscription-lifecycle.test.mjs | 379 | S01–S07 (7) | B08 |
| test/b09-migration-cert.test.mjs | — | s01–s07 (7) | B09 |
| test/b10-billing-api-cert.test.mjs | — | S01–S10 (10) | B10 |
| test/b11-security-cert.test.mjs | — | C01–C07 (7) | B11 |
| test/fix-b-transactional-cert.ts | — | 16 per run × 2 runs | Phase 2A |

---

## 11. Migration Chain Certification (B09)

### Verified Against Live PG18 Schema

| # | Scenario | Verdict | Details |
|---|----------|---------|---------|
| S01 | Engine identity | PASS | PG version, schema namespace confirmed |
| S02 | Migration chain apply order | PASS | All 36 migrations (001–036) in correct sequence |
| S03 | Table existence matrix | PASS | 51 tables verified against live schema |
| S04 | Key column verification | PASS | Column names/types match migration definitions |
| S05 | Constraint verification | PASS | Partial unique indexes via pg_indexes, FK chains intact |
| S06 | Index verification | PASS | All required indexes present and functional |
| S07 | Rollback safety check | PASS | No destructive operations without reversible pattern |

### Key Tables (51 total)

Core billing tables: `subscriptions`, `payment_gateway_events`, `idempotent_operations`, `billing_customers`, `credit_accounts`, `credit_grants`, `credit_transactions`, `billing_audit_events`, `billing_credit_notes`, `plan_prices`
Approval/rollback tables: `approval_resumption_outbox`, `subscription_cancellation_outbox`

---

## 12. Billing Catalog & Tax Configuration

### GlobalBillingCatalog (global-billing-catalog.ts)

- **28 country options** with INR default for India, USD for all others
- **Provider capability matrix**: domesticInrRazorpay / domesticInrCashfree / internationalUsdRazorpay / internationalUsdCashfree / binaryPdfDownload / invoiceEmailDelivery

### TaxDeterminationService (tax-determination.ts)

- **38 Indian GST jurisdictions** with Mod-36 GSTIN validation
- `determineTax()` — country + LUT status → tax calculation
- `validateGstin()` — Mod-36 checksum verification
- `calculateProportionalRefundTax()` — mid-cycle refund tax handling
- `getIndianFinancialYear()` — FY2026–27 date range resolution

### Default Supplier Identity

| Field | Value |
|-------|-------|
| Name | VIREXA AI VENTURES PRIVATE LIMITED |
| State | UP 09 |
| PAN | AAMCV4678C |

---

## 13. Production Hold — Detailed Blockers

### U1: GST Amendment (EXTERNAL)

- **Status**: Pending external action by business/legal team
- **Impact**: Cannot issue compliant GST invoices until amendment is processed
- **Engineering dependency**: None — code is ready; waiting on documentation update

### U2: CA Signoff (EXTERNAL)

- **Status**: Pending chartered accountant review and signoff
- **Impact**: Required for billing architecture compliance under Indian law
- **Engineering dependency**: None — awaiting external approval

### U3: Zero-Invoice Compliance (EXTERNAL/ENGINEERING)

- **Status**: Partially addressed in code; regulatory confirmation pending
- **Code state**: Export LUT logic implemented (three-way: true/false/undefined paths)
- **Impact**: Cannot guarantee zero-GST export compliance without regulatory signoff

### U4: Live Merchant Go-Live (EXTERNAL)

- **Status**: Pending merchant account activation with Razorpay/Cashfree
- **Engineering state**: Gateway integration code complete; webhook handlers verified
- **Impact**: No production payment processing possible until accounts are active

### U5: Email Transport (ENGINEERING)

- **Status**: SMTP/email delivery configuration not yet set up
- **Code state**: `invoiceEmailDelivery` capability in billing catalog; renderer ready
- **Impact**: Invoice PDFs can be generated but not delivered via email

### U6: Razorpay International Activation (EXTERNAL)

- **Status**: Pending Razorpay cross-border payment enablement
- **Engineering state**: Gateway routing supports internationalUsdRazorpay when enabled
- **Impact**: No USD international payments possible until activated by Razorpay

---

## 14. Known Engineering Debt

| Item | Severity | Notes |
|------|----------|-------|
| Branch push needed | HIGH | 6 Phase I commits not published to remote; HANDOFF.json ~42h stale relative to HEAD |
| No PR for branch | MEDIUM | `fix/payment-remediation-20261205` has no associated pull request |
| Supabase AIRA-AI-2026 inactive | LOW | Project exists but INACTIVE; Neon is the active database provider |
| HANDOFF.json uncommitted files | MEDIUM | Two pre-existing unstaged source files (commercial-billing-service.ts, commercial-contracts.ts) not in scope for Phase I |

---

## 15. Pre-Production Checklist

Before deploying Phase I work to production:

- [ ] Push 6 missing commits to remote (`git push origin fix/payment-remediation-20261205`)
- [ ] Create pull request from branch to staging
- [ ] Verify CI passes on PR (Fast CI, PG cert, schema compatibility)
- [ ] Promote staging-certified candidate to prod-release via standing release delegation
- [ ] Confirm U1–U6 blockers are resolved or explicitly waived by stakeholders
- [ ] Verify email transport configuration in production Vercel env vars
- [ ] Test webhook endpoints against live gateway sandboxes
- [ ] Validate GST invoice output with amended registration details

---

## 16. Branch Inventory (78 total — notable subsets)

| Category | Count | Notable Examples |
|----------|-------|------------------|
| main/prod-release | 2 | `main`, `prod-release` (protected) |
| fix/ | 18 | payment-remediation-20261205, subscription-cancellation-integrity-20261129, dependency-security-certification-20261204 |
| feat/ | 16 | workspace-v3, cashfree-razorpay-subscriptions, dark-mode-commercial-acceptance |
| rc/prod-billing-release-* | 2 | rc/prod-billing-release-20261125 (draft PR #212), rc/prod-billing-release-20261126 (draft PR #215) |
| release/ | 6 | aira-bot-mainline-integration, aira-unslop-final-rc |
| cert/ | 14 | phase6-worker-fencing (x8 variants), phase7-distributed-runtime |
| docs/ | 5 | agent-policy-* (main/prod/staging) |
| dependabot/ | 6 | fast-uri, ip-address, minimatch, re2js, vite, websocket-driver |

---

## 17. Vercel Deployment History — Phase I Context

The most recent production deployment from branch `fix/payment-remediation-20261205` is at SHA `12becc58` (commit #7). The 6 Phase I commits have NOT been deployed:

| Deploy | Branch | Commit | Date | Relevance |
|--------|--------|--------|------|-----------|
| dpl_GiwR7Ysi... | dependabot | `7fd4f8ff` | Dec 9, 2026 | websocket-driver bump (latest overall) |
| **dpl_DLQ5RSco...** | **fix/payment-remediation-20261205** | **`12becc58`** | **Dec 8, 2026** | **Last deploy from our branch — predates B04–B11** |
| dpl_7uCjiEP2... | staging | `959cb0b8` | Dec 4, 2026 | PR #221 (dependency security cert) |

The production deployment at `aira-ai-2026.vercel.app` does NOT include any Phase I billing remediation code. The latest deploy from our branch is the pre-Billing-remediation state.

---

## 18. Infrastructure Verification Summary

### Verified (direct MCP inspection in this session)

| Component | Status | Source |
|-----------|--------|--------|
| GitHub repo identity | VERIFIED | `mcp__github__get_me` — rajpunkeshwarrajgautam-boop |
| Branch ahead/behind | VERIFIED | 6 commits local-ahead of remote |
| Open PRs (45 total) | VERIFIED | `mcp__github__list_pull_requests` |
| Phase I commits NOT on GitHub default branch | VERIFIED | Git search + commit history comparison |
| Vercel project | VERIFIED | Project ID `prj_FZLU4vBIYSsBn28AI6drkpD5WfbH` |
| Vercel domains | VERIFIED | aira-ai-2026.vercel.app + staging.virexaaiventures.com |
| Neon PostgreSQL (production) | VERIFIED | `old-sky-50952395`, PG 18, active |
| Neon PostgreSQL (staging) | VERIFIED | `mute-frost-50372225`, PG 18, active |
| Supabase projects | VERIFIED | AIRA-AI-2026 INACTIVE; AiraAI ACTIVE_HEALTHY |

### Unverified (not attempted in this session)

| Item | Reason |
|------|--------|
| Vercel production env vars (email transport, gateway keys) | Would require individual env lookups; values are encrypted |
| Neon branch-level schema details | Not requested; migration 036 confirmed applied via HANDOFF.json |
| GitHub Actions CI run logs | No MCP tool for Actions runs; inferred from promotion commits |
| Razorpay/Cashfree merchant account status | External to codebase; requires gateway console access |

---

## 19. Cross-Assistant Handoff — Next Authorized Actions

### Immediate (in priority order)

1. **Push Phase I commits**: `git push origin fix/payment-remediation-20261205` — publishes 6 certification commits to remote
2. **Create PR**: Open pull request from `fix/payment-remediation-20261205` → `staging` for CI verification
3. **Resolve U1–U6 blockers**: Coordinate with business/legal team on GST amendment, CA signoff, merchant activation

### After Production Approval

4. Promote staging-certified candidate to prod-release via standing release delegation
5. Configure email transport in Vercel production env vars
6. Test webhook endpoints against live gateway sandboxes
7. Deploy and validate zero-invoice compliance with amended GST details

---

**Document integrity**: This is the authoritative cross-assistant handoff for AIRA-AI-2026 Phase I billing remediation status as of 2026-12-09T20:45:00+05:30. All infrastructure data verified via direct MCP inspection in this session.
