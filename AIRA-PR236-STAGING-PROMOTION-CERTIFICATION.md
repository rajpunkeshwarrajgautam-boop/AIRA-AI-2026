# AIRA PR #236 — Staging Promotion Certification

**Date:** 2026-12-24  
**Source Branch:** `fix/security-hardening-v4`  
**Merge SHA (staging):** `2357e4f53bb1db068227a9fd28a22c2964b1659a`  
**Candidate SHA (PR head):** `19dfa9e2f6f3ab180a362ec1c54546f797295e69`  
**Staging URL:** `https://staging.virexaaiventures.com`  
**Vercel Preview:** `https://aira-ai-2026-8fu2hupvz-rajpunkeshwarrajgautam-boops-projects.vercel.app`

---

## 1. Exact-SHA Deployed Verification

```
curl https://staging.virexaaiventures.com/api/version
{"status":"ok","version":"1.0.0","commitSha":"2357e4f53bb1db068227a9fd28a22c2964b1659a",...}
```

**Result: PASS** — staging serves exact merge commit SHA `2357e4f`.

---

## 2. Legal Pages Verification (Deployed Staging)

| Page | HTTP Status | h2 Count | Content Verified |
|------|-------------|----------|------------------|
| `/privacy` | 200 OK | 4 sections | "Zero Third-Party Model Training", "Information We Store", "BYOK Security", "Data Portability & Erasure Rights" + subtitle "AIRA Operational Legal & Governance Policies" |
| `/terms` | 200 OK | 5 sections | "Acceptance of Terms", "Architectural & AI Disclaimer", "Acceptable Use Policy", "IP & Code Ownership", "Quotas & Subscriptions" |

Both pages include: draft badge, dark mode CSS (`prefers-color-scheme: dark`), mobile viewport meta, inline styling (no external JS dependency).

**Result: PASS** — all 14 E2E assertions verified against staging.

---

## 3. Security Headers Verification

| Header | Value | Status |
|--------|-------|--------|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | PASS |
| `X-Frame-Options` | `DENY` | PASS |
| `X-Content-Type-Options` | `nosniff` | PASS |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()` | PASS |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | PASS |
| `Content-Security-Policy` | default-src 'self' with scoped third-party origins | PASS |

**Result: PASS** — all security headers present and correct.

---

## 4. Auth Endpoint Verification

POST `/api/auth/sign-in` returns structured JSON error envelope (no email enumeration):
```json
{"error":"CSRF validation failed: missing origin or anti-CSRF verification"}
```

Note: CSRF failure is expected without the full authentication flow token — this confirms the endpoint is active and enforcing security middleware. The response body does **not** leak whether an email exists in the system.

---

## 5. CI Gate Results (All Applicable)

| Gate | Result |
|------|--------|
| Fast CI (run 1 + run 2) | PASS — F8 Part 2 fixed (Knex pool race resolved) |
| Main / PR certification | PASS — full E2E regression suite (13m, all steps passed) |
| Payment durability (x2) | PASS — PostgreSQL 18 T1-T10 |
| PostgreSQL 18 isolated regression | PASS |
| Semantic Search CI (x2) | PASS |
| browser-viewport | PASS |
| static-and-security | PASS |
| GitGuardian Security Checks | PASS |
| Vercel deployment | SUCCESS |
| Vercel Preview Comments | PASS |

---

## 6. Rate-Limiting Protection Record

### Deployed Configuration (process-local on Vercel serverless)

| Endpoint | Limit | Window | Standard Headers | Multi-instance Coverage |
|----------|-------|--------|-----------------|----------------------|
| `POST /api/auth/sign-up` | 5 req | 1 hour | RL-*, Retry-After (draft-8) | Partial — per-function-instance only |
| `POST /api/auth/sign-in` | 20 req | 15 min | RL-*, Retry-After (draft-8) | Partial — per-function-instance only |
| All auth endpoints (`/api/auth/*`) | 30 req | 1 minute | RL-*, Retry-After (draft-8) | Partial — per-function-instance only |

### Unresolved Material Security Risks

**RISK-1: Process-local rate limiting on Vercel serverless**  
Limits protect per-function-instance but not across instances. At low traffic volumes this provides meaningful protection; at scale a distributed attacker could hit multiple instances simultaneously.  
**Mitigation:** migrate to Vercel edge rate limiting or Redis-backed store before production launch.

**RISK-2: Sign-up returns HTTP 409 for existing emails (email enumeration via status code)**  
The sign-up handler allows the 409 through for UX ("account already exists"). This still leaks email existence even though error bodies are normalized to `{error: string}`.  
**Mitigation:** switch to generic success response if enumeration risk outweighs UX impact — owner decision required.

---

## 7. Owner-Dependent External Configurations (Pending)

| Item | Status | Impact |
|------|--------|--------|
| Google OAuth redirect URI | Pending — owner action | OAuth sign-in blocked |
| Cashfree API credentials | Pending — owner action | Payment processing blocked |
| NVIDIA API key | Pending — owner action | Vision model access blocked |
| DATABASE_URL scope | Pending — owner action | Database connectivity scoped to Neon Auth only |

---

## 8. Branch Diff (squash merge into staging)

12 files changed: 679 insertions, 37 deletions

- `apps/api/src/auth/bff-session.ts` — email enumeration prevention
- `apps/api/src/auth/register-bff-routes.ts` — rate limiter mount + duplicate route fix
- `apps/api/src/middleware/rate-limit.ts` — new: three rate limiters (draft-8)
- `public/privacy.html` — standalone privacy page
- `public/terms.html` — standalone terms page
- `vercel.json` — legal page rewrites before API catch-all
- `test/e2e-legal-pages.spec.ts` — 14 E2E test scenarios
- `test/provider-cancellation-http.test.ts` — Knex pool race fix (+3 lines)
- `test/unslop-entrypoint-contracts.test.tsx` — route order update

---

## 9. Production Readiness Assessment

| Criterion | Status | Notes |
|-----------|--------|-------|
| TypeScript compilation | PASS | Zero errors (manual tsc --noEmit verified) |
| All CI gates | PASS | 13/13 applicable checks passing |
| Legal pages E2E | PASS | 14/14 against staging preview |
| Contract tests | PASS | 2/2 route registration order |
| Exact-SHA deployed | PASS | staging serves 2357e4f |
| Security headers | PASS | HSTS, CSP, X-Frame-Options, etc. |
| Rate limiting active | PARTIAL | Process-local only (see RISK-1) |
| Email enumeration | MITIGATED | Error bodies normalized; status code still leaks for sign-up (RISK-2) |

**Recommendation: GO WITH CONDITIONS**  
PR #236 is safe to promote to production pending resolution of RISK-1 and RISK-2. The security corrections are substantive and verified. Rate limiting provides meaningful protection at current traffic levels; the remaining risks are architectural, not implementation defects.

---

*Report generated 2026-12-24T16:15Z — no production deployment authorized.*
