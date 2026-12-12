import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  X,
  CreditCard,
  Shield,
  Zap,
  RefreshCw,
  LogOut,
  Layers,
  TrendingUp
} from 'lucide-react';
import { motion } from 'framer-motion';
import { neonAuth, NeonUser } from '../lib/neonAuth';
import { CurrencyCode } from '../types/commercial-types';
import {
  BillingSummary,
  classifyServerSession,
  describeCurrentSubscriptionPaymentMethod,
  linkedProviderNames,
  parseBillingSummary
} from '../lib/accountBillingTruth';

interface AccountBillingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenPricing: () => void;
}

export const AccountBillingModal: React.FC<AccountBillingModalProps> = ({
  isOpen,
  onClose,
  onOpenPricing,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'usage' | 'topup' | 'security'>('overview');
  const [user, setUser] = useState<NeonUser | null>(() => neonAuth.getCurrentUser());
  const [loading, setLoading] = useState(false);
  const [billingSummary, setBillingSummary] = useState<BillingSummary | null>(null);
  const [billingPrincipalId, setBillingPrincipalId] = useState<string | null>(null);
  const [billingError, setBillingError] = useState<string | null>(null);
  const billingRequestId = useRef(0);
  const billingDialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [sessionRefreshCount, setSessionRefreshCount] = useState(0);
  const [identity, setIdentity] = useState<{
    status: 'checking' | 'verified' | 'anonymous' | 'syncing' | 'unavailable';
    principalId: string | null;
    providers: string[] | null;
  }>({ status: 'checking', principalId: null, providers: null });
  const [topUpCurrency, setTopUpCurrency] = useState<CurrencyCode>('INR');
  const [topUpNotice, setTopUpNotice] = useState<string | null>(null);

  useEffect(() => {
    return neonAuth.onAuthStateChange((nextUser) => setUser(nextUser));
  }, []);

  const fetchBillingData = useCallback(async (signal?: AbortSignal) => {
    const requestId = ++billingRequestId.current;
    const principalId = neonAuth.getCurrentUser()?.id || null;
    const authEpoch = neonAuth.getAuthEpoch();
    setBillingSummary(null);
    setBillingPrincipalId(null);
    setBillingError(null);
    setLoading(true);
    if (!principalId) {
      setBillingError('Sign in to view your billing information.');
      setLoading(false);
      return;
    }
    try {
      const res = await fetch('/api/billing/summary', {
        headers: { Accept: 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        signal
      });
      if (!res.ok) throw new Error(res.status === 401 ? 'Sign in to view billing.' : 'Billing is temporarily unavailable.');
      const data = parseBillingSummary(await res.json(), principalId);
      if (!data) throw new Error('Billing returned incomplete data. Please retry.');
      if (requestId !== billingRequestId.current || neonAuth.getCurrentUser()?.id !== principalId || neonAuth.getAuthEpoch() !== authEpoch) return;
      setBillingSummary(data);
      setBillingPrincipalId(principalId);
    } catch {
      if (requestId !== billingRequestId.current || signal?.aborted) return;
      setBillingError('Billing information could not be loaded. No balances or usage are shown until confirmed.');
    } finally {
      if (requestId === billingRequestId.current && !signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void fetchBillingData(controller.signal);
    return () => {
      controller.abort();
      ++billingRequestId.current;
    };
  }, [isOpen, user?.id, fetchBillingData]);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    const expectedPrincipalId = user?.id || null;
    setIdentity({ status: 'checking', principalId: null, providers: null });

    const verifyAccount = async () => {
      try {
        const res = await fetch('/api/auth/session', {
          credentials: 'include',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: controller.signal
        });
        if (!res.ok) throw new Error('Session lookup failed');
        const state = classifyServerSession(await res.json(), expectedPrincipalId);
        if (controller.signal.aborted) return;

        if (state === 'anonymous') {
          setIdentity({ status: 'anonymous', principalId: null, providers: null });
          if (expectedPrincipalId && neonAuth.getCurrentUser()?.id === expectedPrincipalId) {
            neonAuth.saveSession(null); // Clear a stale cached profile, not the server cookie.
          }
          return;
        }
        if (state === 'mismatch') {
          setIdentity({ status: 'syncing', principalId: null, providers: null });
          await neonAuth.restoreSession(); // Reconcile the browser cache with the HttpOnly BFF session.
          if (!controller.signal.aborted && neonAuth.getCurrentUser()?.id === expectedPrincipalId) {
            setIdentity({ status: 'unavailable', principalId: null, providers: null });
          }
          return;
        }

        let providers: string[] | null = null;
        try {
          const linkedRes = await fetch('/api/auth/providers', {
            credentials: 'include',
            headers: { Accept: 'application/json' },
            cache: 'no-store',
            signal: controller.signal
          });
          if (linkedRes.ok) providers = linkedProviderNames(await linkedRes.json());
        } catch {
          // The session can be confirmed even if linked provider retrieval fails.
        }
        if (controller.signal.aborted || neonAuth.getCurrentUser()?.id !== expectedPrincipalId) return;
        setIdentity({ status: 'verified', principalId: expectedPrincipalId, providers });
      } catch {
        if (!controller.signal.aborted) {
          setIdentity({ status: 'unavailable', principalId: null, providers: null });
        }
      }
    };
    void verifyAccount();
    return () => controller.abort();
  }, [isOpen, user?.id, sessionRefreshCount]);

  const sessionVerified = identity.status === 'verified' && Boolean(user?.id) && identity.principalId === user?.id;
  const confirmedBilling = sessionVerified && billingPrincipalId === user?.id ? billingSummary : null;

  const handleTopUp = async (_credits: number, _inrPrice: number, _usdPrice: number) => {
    setTopUpNotice('Credit top-up checkout is in preview mode. Commercial payments are currently inactive.');
  };

  // Keep keyboard focus inside the open dialog, close with Escape, and
  // return focus to the previously active control after it closes.
  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = billingDialogRef.current;
    dialog?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )).filter(element => element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-md p-3 sm:p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        ref={billingDialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="aira-account-billing-title"
        className="relative w-full max-w-4xl rounded-2xl bg-claude-surface-light dark:bg-claude-surface-dark border border-claude-border-light dark:border-white/10 text-claude-text-light dark:text-white shadow-2xl overflow-hidden my-2 sm:my-6 flex flex-col max-h-[90dvh]"
      >
        {/* Header */}
        <div className="p-5 md:p-6 border-b border-claude-border-light dark:border-white/10 flex items-center justify-between shrink-0 bg-claude-surface2-light dark:bg-claude-surface2-dark">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-claude-terracotta flex items-center justify-center text-white font-bold text-sm overflow-hidden">
              {sessionVerified && user?.image ? (
                <img src={user.image} alt={user.name || 'User'} className="w-full h-full object-cover" />
              ) : sessionVerified && user ? (
                user.name ? user.name.slice(0, 2).toUpperCase() : 'AI'
              ) : (
                'G'
              )}
            </div>
            <div>
              <h2 id="aira-account-billing-title" className="text-xl font-medium tracking-tight text-claude-text-light dark:text-white flex items-center gap-2">
                Account & Billing Center
              </h2>
              <p className="text-xs text-claude-muted-light dark:text-claude-muted-dark">
                {sessionVerified ? (user?.email || user?.name || 'Signed-in account') : 'Guest or unconfirmed session'} · AIRA Account
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => void fetchBillingData()}
              type="button"
              aria-label="Refresh billing data"
              disabled={loading}
              className="p-2 rounded-xl text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              title="Refresh Billing Data"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            </button>
            <button
              onClick={onClose}
              type="button"
              aria-label="Close Account and Billing Center"
              className="p-2 rounded-xl text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div role="tablist" aria-label="Billing sections" className="flex shrink-0 overflow-x-auto border-b border-claude-border-light dark:border-white/10 bg-claude-surface2-light/60 dark:bg-black/20 px-2 sm:px-6">
          <button
            onClick={() => setActiveTab('overview')}
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            aria-controls="aira-billing-panel"
            id="aira-billing-tab-overview"
            className={`flex items-center gap-2 py-3 px-4 text-xs font-semibold border-b-2 transition-colors duration-150 ${
              activeTab === 'overview'
                ? 'border-claude-terracotta text-claude-accentInk dark:text-white'
                : 'border-transparent text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Plan & Overview
          </button>
          <button
            onClick={() => setActiveTab('usage')}
            type="button"
            role="tab"
            aria-selected={activeTab === 'usage'}
            aria-controls="aira-billing-panel"
            id="aira-billing-tab-usage"
            className={`flex items-center gap-2 py-3 px-4 text-xs font-semibold border-b-2 transition-colors duration-150 ${
              activeTab === 'usage'
                ? 'border-claude-terracotta text-claude-accentInk dark:text-white'
                : 'border-transparent text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            Usage & Allowances
          </button>
          <button
            onClick={() => setActiveTab('topup')}
            type="button"
            role="tab"
            aria-selected={activeTab === 'topup'}
            aria-controls="aira-billing-panel"
            id="aira-billing-tab-topup"
            className={`flex items-center gap-2 py-3 px-4 text-xs font-semibold border-b-2 transition-colors duration-150 ${
              activeTab === 'topup'
                ? 'border-claude-terracotta text-claude-accentInk dark:text-white'
                : 'border-transparent text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            Top-up Credits
          </button>
          <button
            onClick={() => setActiveTab('security')}
            type="button"
            role="tab"
            aria-selected={activeTab === 'security'}
            aria-controls="aira-billing-panel"
            id="aira-billing-tab-security"
            className={`flex items-center gap-2 py-3 px-4 text-xs font-semibold border-b-2 transition-colors duration-150 ${
              activeTab === 'security'
                ? 'border-claude-terracotta text-claude-accentInk dark:text-white'
                : 'border-transparent text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Account Security
          </button>
        </div>

        {/* Content Area */}
        <div id="aira-billing-panel" role="tabpanel" aria-label="Billing details" className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {(activeTab === 'overview' || activeTab === 'usage') && !confirmedBilling && (
            <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-100 flex items-center justify-between gap-3">
              <span>{loading ? 'Loading your billing information…' : billingError || 'Billing information unavailable.'}</span>
              {!loading && <button onClick={() => void fetchBillingData()} className="underline underline-offset-2 shrink-0">Retry</button>}
            </div>
          )}
          {activeTab === 'overview' && confirmedBilling && (
            <div className="space-y-6">
              {/* Active Plan Card */}
              <div className="p-6 rounded-2xl bg-claude-surface2-light dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div>
                  <h3 className="text-2xl font-serif text-claude-text-light dark:text-white flex items-center gap-3">
                    {confirmedBilling.planName}
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 capitalize font-sans">
                      {confirmedBilling.subscriptionStatus}
                    </span>
                  </h3>
                  <p className="text-xs text-claude-muted-light dark:text-claude-muted-dark mt-2 max-w-md">
                    Your current plan, usage and available credits are shown from the live account ledger below.
                  </p>
                </div>

                <div className="shrink-0 flex flex-col gap-2.5">
                  <button
                    onClick={() => {
                      onClose();
                      onOpenPricing();
                    }}
                    className="px-5 py-2.5 rounded-lg bg-claude-terracotta hover:bg-claude-terracotta-hover text-white text-xs font-medium transition-colors duration-150 flex items-center justify-center gap-2"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Change or Upgrade Plan
                  </button>
                </div>
              </div>

              {/* Credit Wallet Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10">
                  <div className="text-[11px] text-claude-muted-light dark:text-claude-muted-dark">Available Premium Credits</div>
                  <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                    {confirmedBilling.availableCredits.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-claude-muted-light dark:text-stone-400 mt-1">
                    Balance reported by your account ledger
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10">
                  <div className="text-[11px] text-claude-muted-light dark:text-claude-muted-dark">Daily Standard Allowance</div>
                  <div className="text-2xl font-bold text-claude-text-light dark:text-white mt-1">
                    {Math.max(0, confirmedBilling.dailyChatLimit - confirmedBilling.dailyChatsUsed)} / {confirmedBilling.dailyChatLimit}
                  </div>
                  <div className="text-[10px] text-claude-muted-light dark:text-stone-400 mt-1">Resets automatically at midnight UTC</div>
                </div>

                <div className="p-4 rounded-xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10">
                  <div className="text-[11px] text-claude-muted-light dark:text-claude-muted-dark">Monthly Reasoning Boosts</div>
                  <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">
                    {Math.max(0, confirmedBilling.reasoningBoostLimit - confirmedBilling.reasoningBoostsUsed)} / {confirmedBilling.reasoningBoostLimit}
                  </div>
                  <div className="text-[10px] text-claude-muted-light dark:text-stone-400 mt-1">Complimentary deep thinking passes</div>
                </div>
              </div>

              {/* Payment Method & Account Protection Notice */}
              <div className="p-4 rounded-xl bg-claude-surface2-light/50 dark:bg-stone-900/40 border border-claude-border-light dark:border-white/10 text-xs text-claude-muted-light dark:text-claude-muted-dark space-y-2">
                {confirmedBilling.currentSubscriptionPaymentMethod && (
                  <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-claude-border-light dark:border-white/10">
                    <span className="text-claude-muted-light dark:text-stone-300 font-medium">Current subscription payment</span>
                    <span className="text-claude-text-light dark:text-white font-semibold">{describeCurrentSubscriptionPaymentMethod(confirmedBilling.currentSubscriptionPaymentMethod)}</span>
                  </div>
                )}
                <div className="font-semibold text-claude-text-light dark:text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-claude-accentInk dark:text-indigo-400" />
                  Financial Ledger Protection
                </div>
                <p>
                  AIRA records usage and credit reservations in your account ledger. If current balances cannot be retrieved, the values remain unavailable until your account data is confirmed.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'usage' && confirmedBilling && (
            <div className="space-y-6">
              <h4 className="text-sm font-semibold text-claude-text-light dark:text-white">Compute & Quota Breakdown</h4>
              <div className="space-y-4">
                {/* Daily Progress */}
                <div className="p-4 rounded-xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10 space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-claude-text-light dark:text-stone-300">Daily Standard Chat Limit</span>
                    <span className="text-claude-muted-light dark:text-claude-muted-dark">
                      {confirmedBilling.dailyChatsUsed} / {confirmedBilling.dailyChatLimit} chats
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-claude-border-light dark:bg-stone-800 overflow-hidden">
                    <div
                      className="h-full bg-claude-terracotta"
                      style={{
                        width: `${confirmedBilling.dailyChatLimit ? Math.min(100, (confirmedBilling.dailyChatsUsed / confirmedBilling.dailyChatLimit) * 100) : 0}%`
                      }}
                    />
                  </div>
                </div>

                {/* Monthly Progress */}
                <div className="p-4 rounded-xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10 space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-claude-text-light dark:text-stone-300">Monthly Standard Chat Units</span>
                    <span className="text-claude-muted-light dark:text-claude-muted-dark">
                      {confirmedBilling.monthlyUnitsUsed} / {confirmedBilling.monthlyUnitLimit} units
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-claude-border-light dark:bg-stone-800 overflow-hidden">
                    <div
                      className="h-full bg-claude-terracotta"
                      style={{
                        width: `${confirmedBilling.monthlyUnitLimit ? Math.min(100, (confirmedBilling.monthlyUnitsUsed / confirmedBilling.monthlyUnitLimit) * 100) : 0}%`
                      }}
                    />
                  </div>
                </div>

                {/* Reasoning Boost Progress */}
                <div className="p-4 rounded-xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10 space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-claude-text-light dark:text-stone-300">Complimentary Auto Reasoning Boosts</span>
                    <span className="text-claude-muted-light dark:text-claude-muted-dark">
                      {confirmedBilling.reasoningBoostsUsed} / {confirmedBilling.reasoningBoostLimit} used
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-claude-border-light dark:bg-stone-800 overflow-hidden">
                    <div
                      className="h-full bg-amber-500"
                      style={{
                        width: `${confirmedBilling.reasoningBoostLimit ? Math.min(100, (confirmedBilling.reasoningBoostsUsed / confirmedBilling.reasoningBoostLimit) * 100) : 0}%`
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'topup' && !sessionVerified && (
            <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-100">
              Verify your sign-in session to view account credit purchases.
            </div>
          )}
          {activeTab === 'topup' && sessionVerified && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-claude-text-light dark:text-white">Purchase Credit Top-Up Packs</h4>
                  <p className="text-xs text-claude-muted-light dark:text-claude-muted-dark">Credits never expire and roll over indefinitely.</p>
                </div>
                <div className="flex items-center p-1 bg-claude-surface2-light dark:bg-stone-900 rounded-lg border border-claude-border-light dark:border-white/10">
                  <button
                    onClick={() => setTopUpCurrency('INR')}
                    className={`px-2.5 py-1 rounded text-xs font-semibold ${topUpCurrency === 'INR' ? 'bg-claude-terracotta text-white' : 'text-claude-muted-light dark:text-claude-muted-dark'}`}
                  >
                    ₹ INR
                  </button>
                  <button
                    onClick={() => setTopUpCurrency('USD')}
                    className={`px-2.5 py-1 rounded text-xs font-semibold ${topUpCurrency === 'USD' ? 'bg-claude-terracotta text-white' : 'text-claude-muted-light dark:text-claude-muted-dark'}`}
                  >
                    $ USD
                  </button>
                </div>
              </div>

              {topUpNotice && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs">
                  {topUpNotice}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-5 rounded-2xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10 flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-claude-muted-light dark:text-stone-300">Starter Top-Up</div>
                    <div className="text-2xl font-bold text-claude-text-light dark:text-white mt-1">1,000</div>
                    <div className="text-[11px] text-claude-muted-light dark:text-claude-muted-dark">Credits</div>
                  </div>
                  <div className="mt-4 pt-4 border-t border-claude-border-light dark:border-white/10 flex items-center justify-between">
                    <span className="text-sm font-bold text-claude-muted-light dark:text-claude-muted-dark">
                      Preview Only
                    </span>
                    <button
                      disabled
                      className="px-3 py-1.5 rounded-lg bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-400 text-xs font-semibold cursor-not-allowed border border-claude-border-light dark:border-white/5"
                    >
                      Checkout Inactive
                    </button>
                  </div>
                </div>

                <div className="p-5 rounded-xl bg-gradient-to-b from-claude-terracotta/10 to-claude-surface2-light dark:to-claude-surface2-dark border border-claude-terracotta/40 flex flex-col justify-between">
                  <div>
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-claude-terracotta/15 text-claude-accentInk dark:text-amber-200">
                      Most popular
                    </span>
                    <div className="text-xs font-semibold text-claude-muted-light dark:text-stone-300 mt-2">Power Top-Up</div>
                    <div className="text-2xl font-bold text-claude-text-light dark:text-white mt-1">5,000</div>
                    <div className="text-[11px] text-claude-muted-light dark:text-claude-muted-dark">Credits</div>
                  </div>
                  <div className="mt-4 pt-4 border-t border-claude-border-light dark:border-white/10 flex items-center justify-between">
                    <span className="text-sm font-bold text-claude-muted-light dark:text-claude-muted-dark">
                      Preview Only
                    </span>
                    <button
                      disabled
                      className="px-3 py-1.5 rounded-lg bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-400 text-xs font-semibold cursor-not-allowed border border-claude-border-light dark:border-white/5"
                    >
                      Checkout Inactive
                    </button>
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10 flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-claude-muted-light dark:text-stone-300">Studio Top-Up</div>
                    <div className="text-2xl font-bold text-claude-text-light dark:text-white mt-1">15,000</div>
                    <div className="text-[11px] text-claude-muted-light dark:text-claude-muted-dark">Credits</div>
                  </div>
                  <div className="mt-4 pt-4 border-t border-claude-border-light dark:border-white/10 flex items-center justify-between">
                    <span className="text-sm font-bold text-claude-muted-light dark:text-claude-muted-dark">
                      Preview Only
                    </span>
                    <button
                      disabled
                      className="px-3 py-1.5 rounded-lg bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-400 text-xs font-semibold cursor-not-allowed border border-claude-border-light dark:border-white/5"
                    >
                      Checkout Inactive
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'security' && (
            <div className="space-y-6">
              <h4 className="text-sm font-semibold text-claude-text-light dark:text-white">Session & Identity Integrity</h4>
              {!sessionVerified && identity.status !== 'checking' && identity.status !== 'syncing' && (
                <button type="button" onClick={() => setSessionRefreshCount((count) => count + 1)} className="text-xs text-claude-accentInk underline underline-offset-2">
                  Recheck session with AIRA
                </button>
              )}
              <div className="p-4 rounded-xl bg-claude-surface2-light/70 dark:bg-claude-surface2-dark border border-claude-border-light dark:border-white/10 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-claude-text-light dark:text-white">Authenticated Principal ID</div>
                    <div className="text-xs text-claude-muted-light dark:text-claude-muted-dark font-mono mt-0.5">{sessionVerified ? user?.id : 'Not confirmed'}</div>
                  </div>
                  <span className={`text-[11px] px-2 py-0.5 rounded-md font-medium ${sessionVerified ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'}`}>
                    {sessionVerified ? 'Session verified' : identity.status === 'checking' || identity.status === 'syncing' ? 'Checking session' : 'Not verified'}
                  </span>
                </div>

                <div className="pt-3 border-t border-claude-border-light dark:border-white/10 flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-claude-text-light dark:text-white">Account Email</div>
                    <div className="text-xs text-claude-muted-light dark:text-claude-muted-dark">{sessionVerified ? (user?.email || 'No email on account') : 'Not confirmed'}</div>
                  </div>
                  <span className="text-[10px] text-claude-muted-light dark:text-claude-muted-dark text-right">{sessionVerified ? identity.providers === null ? 'Sign-in providers unavailable' : identity.providers.length ? `Linked: ${identity.providers.join(', ')}` : 'No linked OAuth providers' : 'Provider not confirmed'}</span>
                </div>
              </div>

              {sessionVerified && (
                <div className="pt-2">
                  <button
                    onClick={async () => {
                      await neonAuth.signOut();
                      window.location.reload();
                    }}
                    className="px-4 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-semibold border border-rose-500/20 transition flex items-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out & Invalidate Session
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
