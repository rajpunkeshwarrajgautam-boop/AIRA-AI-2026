import type { PlanTier, PaymentMethodSummary, GlobalBillingProfile } from '../types/commercial-types';

export interface CurrentSubscriptionPaymentMethod {
  subscriptionId: string;
  gateway: string;
  method: PaymentMethodSummary | null;
  autoRenewalStatus: 'active' | 'cancelled';
  cancellationPending?: boolean;
}

export function describeCurrentSubscriptionPaymentMethod(
  current: CurrentSubscriptionPaymentMethod | null | undefined
): string {
  if (!current) return 'No current subscription payment method';

  const provider = current.gateway === 'cashfree'
    ? 'Cashfree'
    : current.gateway === 'razorpay'
      ? 'Razorpay'
      : 'Payment provider';

  const method = current.method?.gateway === current.gateway
    ? current.method.displayLabel
    : null;

  const renewal = current.cancellationPending
    ? 'Cancellation pending'
    : current.autoRenewalStatus === 'cancelled'
      ? 'Renewal cancelled'
      : 'Auto-renewal active';

  return `${provider} - ${method || 'Payment details unavailable'} - ${renewal}`;
}

export type ReconciliationNotice = {
  kind: 'success' | 'pending' | 'error' | 'info';
  message: string;
};

export function classifyReconciliationNotice(
  httpOk: boolean,
  payload: unknown
): ReconciliationNotice {
  const data = payload && typeof payload === 'object'
    ? payload as Record<string, unknown>
    : {};

  const message = typeof data.message === 'string' && data.message.trim()
    ? data.message
    : null;

  const error = typeof data.error === 'string' && data.error.trim()
    ? data.error
    : null;

  if (!httpOk || error) {
    return {
      kind: 'error',
      message: error || message || 'Unable to verify payment status.'
    };
  }

  if (
    data.reconciled === true &&
    data.status === 'active' &&
    data.paidEvidence === true &&
    (data.planId === 'plus' || data.planId === 'pro')
  ) {
    return {
      kind: 'success',
      message: `Payment confirmed. Your ${data.planId === 'pro' ? 'AIRA Pro' : 'AIRA Plus'} subscription is active.`
    };
  }

  if (data.status === 'active') {
    return {
      kind: 'pending',
      message: 'Subscription status is active, but paid fulfillment could not be confirmed. Verification is required.'
    };
  }

  if (
    data.reconciled === true &&
    typeof data.status === 'string' &&
    ['cancelled', 'canceled', 'expired', 'refunded', 'superseded'].includes(data.status)
  ) {
    return {
      kind: 'info',
      message: message || `Checkout status: ${data.status}.`
    };
  }

  if (data.status === 'failed' || data.status === 'NOT_FOUND') {
    return {
      kind: 'error',
      message: message || 'Payment verification failed.'
    };
  }

  return {
    kind: 'pending',
    message: message || 'Payment verification is incomplete.'
  };
}

export interface BillingSummary {
  principalId: string;
  planId: PlanTier;
  planName: string;
  subscriptionStatus: string;
  currentPeriodEnd?: string;
  availableCredits: number;
  lifetimeGranted: number;
  lifetimeSpent: number;
  dailyChatsUsed: number;
  dailyChatLimit: number;
  monthlyUnitsUsed: number;
  monthlyUnitLimit: number;
  reasoningBoostsUsed: number;
  reasoningBoostLimit: number;
  paymentMethods?: PaymentMethodSummary[];
  currentSubscriptionPaymentMethod?: CurrentSubscriptionPaymentMethod | null;
  billingProfile?: GlobalBillingProfile | null;
}

export type ServerSessionState = 'verified' | 'anonymous' | 'mismatch';

export type EntitlementResolutionState = 'guest' | 'pending' | 'verified' | 'unavailable' | 'expired';

/** A cached browser profile cannot verify a server-side session. */
export function classifyServerSession(payload: unknown, cachedPrincipalId: string | null): ServerSessionState {
  if (!payload || typeof payload !== 'object') return 'mismatch';
  const session = payload as { status?: unknown; user?: { id?: unknown } | null };
  if (session.status === 'ANONYMOUS' && !session.user) return 'anonymous';
  if (
    session.status === 'AUTHENTICATED' &&
    typeof session.user?.id === 'string' &&
    session.user.id.length > 0 &&
    cachedPrincipalId &&
    normalizePrincipalSubject(session.user.id) === normalizePrincipalSubject(cachedPrincipalId)
  ) return 'verified';
  return 'mismatch';
}

export function linkedProviderNames(payload: unknown): string[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const providers = (payload as { providers?: unknown }).providers;
  if (!Array.isArray(providers)) return null;
  const names = providers
    .map((item: unknown) => (item && typeof item === 'object' ? (item as { provider?: unknown }).provider : null))
    .filter((name): name is 'google' | 'github' => name === 'google' || name === 'github');
  return [...new Set(names.map((name) => name === 'github' ? 'GitHub' : 'Google'))];
}

function normalizePrincipalSubject(id: string): string {
  return id.replace(/^neon_user_/, '');
}

/** Reject incomplete or fabricated billing snapshots instead of filling gaps with example credits. */
export function parseBillingSummary(payload: unknown, expectedPrincipalId: string | null): BillingSummary | null {
  if (!payload || typeof payload !== 'object') return null;
  const summary = payload as Record<string, unknown>;
  if (
    !expectedPrincipalId ||
    typeof summary.principalId !== 'string' ||
    !normalizePrincipalSubject(summary.principalId) ||
    normalizePrincipalSubject(summary.principalId) !== normalizePrincipalSubject(expectedPrincipalId)
  ) return null;
  if (!['free', 'plus', 'pro'].includes(String(summary.planId))) return null;
  if (typeof summary.planName !== 'string' || !summary.planName.trim()) return null;
  if (typeof summary.subscriptionStatus !== 'string' || !summary.subscriptionStatus.trim()) return null;

  const metrics = [
    'availableCredits', 'lifetimeGranted', 'lifetimeSpent', 'dailyChatsUsed',
    'dailyChatLimit', 'monthlyUnitsUsed', 'monthlyUnitLimit',
    'reasoningBoostsUsed', 'reasoningBoostLimit'
  ];
  if (metrics.some((metric) => typeof summary[metric] !== 'number' ||
    !Number.isFinite(summary[metric]) || (summary[metric] as number) < 0)) return null;
  return summary as unknown as BillingSummary;
}
