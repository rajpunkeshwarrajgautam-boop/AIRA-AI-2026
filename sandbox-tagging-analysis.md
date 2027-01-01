# Sandbox Tagging Implementation Analysis

## Overview

The AIRA AI 2026 payment gateway system implements a sophisticated sandbox tagging mechanism that distinguishes between sandbox/test mode and production mode. This system ensures that commercial billing is strictly disabled in sandbox environments while allowing legitimate test-mode checkout and webhook reconciliation.

## Key Components

### 1. Staging Sandbox Rehearsal Guard (`staging-sandbox-rehearsal-guard.ts`)

This is the core security component that enforces strict isolation between production and sandbox environments:

- **Feature Flag Control**: Requires `AIRA_STAGING_SANDBOX_REHEARSAL_ENABLED === 'true'` to activate
- **Environment Detection**: 
  - Strictly blocks production runtime (even when `NODE_ENV=production`)
  - Only permits Vercel preview deployments with specific branch validation (`staging`)
  - Local test fixtures require explicit authorization via `AIRA_TEST_HARNESS_REHEARSAL=true`
- **Database Identity Verification**: 
  - Requires connection to specific staging Neon database
  - Rejects production or commercial PR databases
  - Validates live session database identity for deployed environments
- **Gateway Credential Validation**:
  - Enforces test-mode keys (e.g., `rzp_test_*` for Razorpay, `TEST*` for Cashfree)
  - Prohibits live keys and mock credentials in deployed rehearsal
- **Synthetic Test Principal Authorization**: 
  - Only permits authoritatively enrolled synthetic accounts
  - Rejects arbitrary identifiers or client-supplied flags

### 2. Payment Gateway Service Integration (`payment-gateway-service.ts`)

The main payment gateway service implements the sandbox tagging logic through several key mechanisms:

#### Commercial Fulfillment Enforcement
```typescript
export function assertCommercialFulfillmentAllowed(eventType: string, gateway: string, payload: any): void {
  // ... security checks ...
  
  const isProduction = isProductionRuntime();
  const isStaging = process.env.VERCEL_ENV === 'preview' || process.env.AIRA_ENVIRONMENT === 'staging';
  const isIsolatedTest = (process.env.NODE_ENV === 'test' || process.env.AIRA_ENABLE_TEST_FULFILLMENT === 'true') && !isProduction && !isStaging;
  
  if (isProduction || isStaging) {
    if (process.env.AIRA_COMMERCIAL_BILLING_ENABLED !== 'true') {
      if (isStaging && isStagingSandboxRehearsalActive()) {
        // Enforce rehearsal infrastructure and gateway credentials
        assertStagingSandboxRehearsalAllowed({
          gateway: rehearsalGateway
        });
        return; // Rehearsal infrastructure verified
      }
      const envName = isProduction ? 'production' : 'staging';
      throw new Error(`BILLING_UNAVAILABLE: Commercial billing fulfillment is currently disabled in ${envName}. Paid entitlements cannot be granted.`);
    }
  } else {
    if (!isIsolatedTest && process.env.AIRA_COMMERCIAL_BILLING_ENABLED !== 'true') {
      if (isStagingSandboxRehearsalActive()) {
        assertStagingSandboxRehearsalAllowed({ gateway: rehearsalGateway });
        return;
      }
      throw new Error('BILLING_UNAVAILABLE: Paid fulfillment requires verified commercial billing activation or isolated test harness.');
    }
  }
}
```

#### Sandbox Flag Usage in Subscription Records
The system uses the `is_sandbox` flag in subscription records to distinguish between sandbox and production purchases:

```typescript
// In webhook handling, when commercial billing is disabled:
if (process.env.AIRA_COMMERCIAL_BILLING_ENABLED !== 'true') {
  if (isStagingSandboxRehearsalActive()) {
    const isRehearsalRecord = purchaseRecord.is_sandbox === true || 
                            meta.rehearsal === true || 
                            meta.isSandbox === true || 
                            meta.is_sandbox === true;
    if (!isRehearsalRecord) {
      throw new TerminalRejectionError(`REHEARSAL_SECURITY_VIOLATION: Webhook received for non-rehearsal subscription ${purchaseRecord.id} while commercial billing is disabled.`);
    }
    // ... additional security checks ...
  }
}
```

#### Candidate Pricing Matrix
```typescript
/**
 * AIRA AI 2026 — Candidate Pricing Matrix.
 * 
 * IMPORTANT: In published contracts (packages/contracts/src/commercial.js), Plus and Pro prices
 * remain empty arrays `[]` pending formal owner commercial sign-off and pricing approval.
 * In production mode, live checkout strictly refuses any plan tier without documented owner approval.
 * CANDIDATE_PRICE_CATALOG is used exclusively in authorized sandbox/test mode.
 */
export const CANDIDATE_PRICE_CATALOG: Record<PlanTier, Record<CurrencyCode, { id: string; amountMinorUnits: number; currency: CurrencyCode } | undefined>> = {
  guest: {
    INR: { id: 'price_guest_inr', amountMinorUnits: 0, currency: 'INR' },
    USD: { id: 'price_guest_usd', amountMinorUnits: 0, currency: 'USD' }
  },
  free: {
    INR: { id: 'price_free_inr', amountMinorUnits: 0, currency: 'INR' },
    USD: { id: 'price_free_usd', amountMinorUnits: 0, currency: 'USD' }
  },
  plus: {
    INR: { id: 'price_plus_inr', amountMinorUnits: 39900, currency: 'INR' },
    USD: { id: 'price_plus_usd', amountMinorUnits: 799, currency: 'USD' }
  },
  pro: {
    INR: { id: 'price_pro_inr', amountMinorUnits: 99900, currency: 'INR' },
    USD: { id: 'price_pro_usd', amountMinorUnits: 1999, currency: 'USD' }
  }
};
```

## How Sandbox Tagging Works

### 1. Environment Detection
The system strictly distinguishes between:
- **Production**: `NODE_ENV=production` or `VERCEL_ENV=production` (blocks sandbox operations)
- **Staging Preview**: `VERCEL_ENV=preview` with `VERCEL_GIT_COMMIT_REF=staging` 
- **Local Test**: Requires explicit test harness flags

### 2. Sandbox Mode Activation
Sandbox mode is only active when:
1. `AIRA_STAGING_SANDBOX_REHEARSAL_ENABLED=true`
2. `AIRA_COMMERCIAL_BILLING_ENABLED=false` (strict mutual exclusion)
3. Proper environment validation (Vercel preview or local test fixture)
4. Database identity verification
5. Gateway credential validation

### 3. Subscription Record Tagging
When a subscription is created in sandbox mode:
- The `is_sandbox` flag is set to `true` in the subscription record
- This flag is used during webhook processing to verify that only sandbox records can be fulfilled when commercial billing is disabled

### 4. Price Catalog Switching
The system uses different pricing catalogs:
- **Production**: Uses `COMMERCIAL_PLANS` with actual prices (requires owner approval)
- **Sandbox**: Uses `CANDIDATE_PRICE_CATALOG` with test prices (no commercial approval needed)

## Security Invariants

1. **Fail-Closed Architecture**: All security checks must pass or the system fails closed
2. **Mutual Exclusion**: Commercial billing and sandbox rehearsal cannot operate simultaneously
3. **Database Isolation**: Strict database identity verification prevents cross-contamination
4. **Credential Validation**: Only test-mode credentials are permitted in sandbox environments
5. **Principal Authorization**: Only enrolled synthetic test accounts can perform sandbox operations

## Key Differences from Production

| Aspect | Production | Sandbox Mode |
|--------|------------|--------------|
| Commercial Billing | Enabled with full security checks | Disabled, restricted to rehearsal mode |
| Pricing | `COMMERCIAL_PLANS` with real prices | `CANDIDATE_PRICE_CATALOG` with test prices |
| Subscription Flag | `is_sandbox=false` | `is_sandbox=true` |
| Gateway Keys | Live keys permitted | Test-mode keys only |
| Database Access | Production Neon | Staging Neon only |
| Principal Authorization | Full access control | Synthetic test accounts only |

This implementation ensures that sandbox operations are completely isolated from production while maintaining the ability to test payment flows with realistic scenarios.