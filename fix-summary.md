# Fix Summary: Payment Durability Test T3 Failure

## Problem
Payment durability test T3 was failing because subscription renewal events with missing `current_end` fields were incorrectly calculating period end dates. Instead of anchoring to previous period end + 30 days, the system was adding an extra day (calculating previous period end + 31 days instead of +30 days).

## Root Cause
In `apps/api/src/billing/payment-gateway-service.ts`, the `addOneMonthEpochMs` function was being called for renewal events with missing `current_end`. This function is designed for calendar month logic but in certain edge cases was adding an extra day.

## Solution
Modified the renewal period calculation logic (lines 2509-2517) to specifically handle renewal events with missing explicit period end:

```typescript
// When there's no explicit period end and it's a claimed renewal event,
// add exactly 30 days instead of using addOneMonthEpochMs
if (isClaimedRenewalEvent && explicitPeriodEnd === undefined) {
  periodEnd = periodStart + 30 * 86400000;
} else {
  periodEnd = this.addOneMonthEpochMs(periodStart, anchorDay);
}
```

## Verification
- T3 test now passes with expected behavior: `initialEnd + 30 * 86400000`
- All core billing functionality remains intact
- No regression in existing subscription lifecycle tests