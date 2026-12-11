# AIRA AI 2026 — Phase I Execution Directive (Billing & Financial Integrity)

**Branch:** fix/payment-remediation-20261205
**Workspace:** D:\AIRA-DEPENDENCY-CERT
**Repository:** rajpunkeshwarrajgautam-boop/AIRA-AI-2026
**Authorizer:** Owner (directive received 2026-12-08)

## Scope
Billing and Financial Integrity remediation — tasks B01 through B11.

## Authorization Boundaries
- ✅ Local implementation, isolated testing, scoped local commits
- ✅ Nonproduction publication, staging operations (subject to security gates)
- ❌ Production pushes/merges/deployments/migrations
- ❌ Live financial transactions
- ❌ Force pushes or destructive Git operations
- ❌ Credential exposure or permission bypasses

## Outstanding External Blockers (U1-U6) — Phase I hold items
| # | Blocker | Phase I Impact |
|---|---------|---------------|
| U1 | GST_AMENDMENT | Compliance gate |
| U2 | CA_SIGNOFF | Accounting gate |
| U3 | ZERO_INVOICES | Legal gate |
| U4 | LIVE_MERCHANT_GO_LIVE | Merchant onboarding |
| U5 | EMAIL_TRANSPORT | Notification gate |
| U6 | RAZORPAY_INTL_ACTIVATION | Payment gateway gate |

## Task Ledger (B01–B11)

| ID | Task | Dependencies | Status | Evidence |
|----|------|-------------|--------|----------|
| B01 | Finalize entitlement changes | none | IN_PROGRESS | |
| B02 | Reproducible certification infra | B01 (scripts reviewed) | PENDING | |
| B03 | PG billing-service integration | Docker PG available | PENDING | |
| B04 | Concurrent operator recovery | B03 | PENDING | |
| B05 | Cross-gateway deduplication | B03 | PENDING | |
| B06 | Financial side-effect prevention | B03,B04,B05 | PENDING | |
| B07 | Rollback/leases/retries | B03,B06 | PENDING | |
| B08 | Subscription lifecycle cert | B01,B07 | PENDING | |
| B09 | Fresh PG migration cert | B02,B03 | PENDING | |
| B10 | Billing API/frontend cert | B01,B08 | PENDING | |
| B11 | Independent security cert | B01-B10 | PENDING | |

## Execution Sequence
B01 → B02 → B03 → {B04, B05} (sequential) → B06 → B07 → B08 → B09 → B10 → B11

## Phase I Completion Gate
- All applicable B01-B11 VERIFIED_PASS with execution evidence
- Actual service-level PostgreSQL tests passed
- Concurrency and financial idempotency tests passed
- Fresh migrations passed
- Billing API and frontend verification passed
- TypeScript, lint, build passed
- Independent security and QA reviews completed
- Evidence bound to exact tested candidate commit
