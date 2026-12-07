import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { commercialBillingService } from './billing/commercial-billing-service.js';
import {
  paymentGatewayService,
  isTerminalError,
  validateAndNormalizeIndianPhone,
  extractRawWebhookBody,
  isInternationalUsdBillingEnabled
} from './billing/payment-gateway-service.js';
import { productionReadinessService } from './billing/production-readiness.js';
import { taxDeterminationService } from './billing/tax-determination.js';
import { buildInvoiceHtmlDocument, buildCreditNoteHtmlDocument } from './billing/gst-document-renderer.js';
import { buildInvoicePdfBuffer, buildCreditNotePdfBuffer } from './billing/pdf-document-renderer.js';
import {
  GLOBAL_COUNTRY_CATALOG,
  getProviderCapabilityMatrix,
  resolveCheckoutProviderForRegion
} from './billing/global-billing-catalog.js';
import { COMMERCIAL_PLANS } from '../../../packages/contracts/src/commercial.js';
import { isStagingSandboxRehearsalActive } from './billing/staging-sandbox-rehearsal-guard.js';

/**
 * Constant-time comparison helper for machine-to-machine worker secrets.
 */
function timingSafeSecretMatch(provided: string | string[] | undefined, expected: string): boolean {
  if (typeof provided !== 'string' || !provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isAuthorizedWorkerRequest(req: Request, expectedKey: string): boolean {
  const internalKey = req.headers['x-internal-worker-key'] || req.headers['x-worker-key'];
  const authHeader = req.headers['authorization'];
  return (
    timingSafeSecretMatch(internalKey, expectedKey) ||
    timingSafeSecretMatch(authHeader, `Bearer ${expectedKey}`)
  );
}

/**
 * External payment gateway GET/POST return bridge -> safe HTTP 303 redirect to SPA billing tab.
 * Cashfree submits an HTTP POST back to return_url which static Vercel CDN rejects with 405.
 */
export function createCashfreeReturnHandler() {
  return (req: Request, res: Response) => {
    const rawSubId =
      req.query?.sub_id ??
      req.query?.subscription_id ??
      req.query?.order_id ??
      req.body?.sub_id ??
      req.body?.subscription_id ??
      req.body?.order_id;
    const candidate = typeof rawSubId === 'string' ? rawSubId.trim() : '';
    const safeSubId = /^[a-zA-Z0-9_-]{4,80}$/.test(candidate) ? candidate : '';
    const params = new URLSearchParams({ tab: 'billing', gateway: 'cashfree' });
    if (safeSubId) {
      params.set('sub_id', safeSubId);
    }
    res.redirect(303, `/?${params.toString()}`);
  };
}

/**
 * Internal / Operator: Authoritative reconciliation for ambiguous or pending subscriptions (V-01).
 */
export function createInternalReconcileAmbiguousHandler() {
  return async (req: Request, res: Response) => {
    const expectedKey = process.env.AIRA_INTERNAL_WORKER_KEY || process.env.CRON_SECRET || '';
    const principal = req.principal;
    const isOperator =
      principal &&
      ((principal.roles || []).some(r => r === 'admin' || r === 'operator') ||
        principal.userId === 'admin');

    const isAuthorizedKey = isAuthorizedWorkerRequest(req, expectedKey);

    if (!isAuthorizedKey && !isOperator) {
      return res.status(401).json({ error: 'UNAUTHORIZED: Internal worker key or operator authorization required.' });
    }

    const { subscriptionId, manualResolution, reconciliationEvidence } = req.body || {};
    if (!subscriptionId || typeof subscriptionId !== 'string') {
      return res.status(400).json({ error: 'VALIDATION_ERROR: subscriptionId is required.' });
    }

    // Trust boundary: trustedServerVerified or raw webhookPayload cannot be supplied by an external HTTP request body
    if (
      reconciliationEvidence?.providerEvidence?.trustedServerVerified !== undefined ||
      reconciliationEvidence?.webhookPayload !== undefined
    ) {
      return res.status(400).json({
        error: 'TRUST_BOUNDARY_VIOLATION: trustedServerVerified and webhookPayload cannot be supplied by an HTTP request body or external caller. Trusted verification must be established internally through actual provider responses or authenticated webhook processing.'
      });
    }

    try {
      const result = await paymentGatewayService.reconcileAmbiguousSubscription(
        subscriptionId,
        undefined,
        manualResolution,
        reconciliationEvidence
      );
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  };
}

/**
 * Internal / Scheduled Worker: Process durable outbox queues (V-02).
 * Supports GET (Vercel Cron) and POST (programmatic trigger).
 * Authenticated via CRON_SECRET or AIRA_INTERNAL_WORKER_KEY.
 * Fails closed if configuration is missing, rejects browser navigation, enforces environment isolation.
 */
export function createWorkerOutboxHandler() {
  return async (req: Request, res: Response) => {
    const startTime = Date.now();
    const expectedKey = process.env.CRON_SECRET || process.env.AIRA_INTERNAL_WORKER_KEY || '';

    // Fail closed if server has no worker key configured
    if (!expectedKey) {
      return res.status(500).json({
        error: 'CONFIGURATION_ERROR: Worker execution credentials not configured. CRON_SECRET or AIRA_INTERNAL_WORKER_KEY required.'
      });
    }

    // Reject browser document navigation
    const secFetchDest = req.headers['sec-fetch-dest'];
    const secFetchMode = req.headers['sec-fetch-mode'];
    if (secFetchDest === 'document' || secFetchMode === 'navigate') {
      return res.status(403).json({
        error: 'FORBIDDEN_CLIENT: Browser navigation is not permitted for internal worker endpoints.'
      });
    }

    if (!isAuthorizedWorkerRequest(req, expectedKey)) {
      return res.status(401).json({
        error: 'UNAUTHORIZED: Valid worker authorization token required.'
      });
    }

    // Environment isolation check
    const requestedEnv = (req.headers['x-environment-target'] as string) || (req.query.environment as string);
    const activeEnv = (process.env.NODE_ENV === 'test' || isStagingSandboxRehearsalActive() || process.env.AIRA_ENABLE_TEST_FULFILLMENT === 'true')
      ? 'sandbox'
      : (process.env.VERCEL_ENV || process.env.NODE_ENV || 'production');

    if (requestedEnv && requestedEnv !== activeEnv && requestedEnv !== 'test' && requestedEnv !== 'sandbox') {
      return res.status(400).json({
        error: 'ENVIRONMENT_ISOLATION_ERROR',
        message: `Target environment mismatch: requested '${requestedEnv}' but running on '${activeEnv}'.`
      });
    }

    // Production safety barrier: production financial worker activation remains strictly disabled
    if (activeEnv === 'production' && process.env.AIRA_ENABLE_PRODUCTION_FINANCIAL_WORKER !== 'true') {
      return res.status(403).json({
        error: 'PRODUCTION_WORKER_DISABLED: Financial worker execution is disabled on production. Standing production financial worker activation is prohibited.'
      });
    }

    // Bounded batch processing & execution budget
    const rawBatch = (req.body && req.body.batchSize) || req.query.batchSize;
    const batchSize = Math.min(Math.max(1, Number(rawBatch) || 10), 25);
    const workerId = `wkr_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

    // Real serverless execution budget clamping
    const rawBudget = (req.body && req.body.budgetMs) || req.query.budgetMs;
    const maxBudgetMs = Math.min(Math.max(1000, Number(rawBudget) || 9000), 25000);
    const deadlineEpochMs = startTime + maxBudgetMs;

    try {
      const cancellations = await paymentGatewayService.processCancellationOutboxTasks({
        batchSize,
        workerId,
        leaseDurationMs: 30000,
        deadlineEpochMs
      });

      const invoices = await paymentGatewayService.processInvoiceReconciliationTasks({
        batchSize,
        workerId,
        leaseDurationMs: 30000,
        deadlineEpochMs
      });

      const durationMs = Date.now() - startTime;
      return res.status(200).json({
        ok: true,
        workerId,
        appliedBatchSize: batchSize,
        cancellations: {
          processed: cancellations.processed,
          succeeded: cancellations.succeeded,
          failed: cancellations.failed
        },
        invoices: {
          processed: invoices.processed,
          succeeded: invoices.succeeded,
          failed: invoices.failed
        },
        durationMs
      });
    } catch (err: any) {
      console.error('[OutboxWorkerError]', {
        workerId,
        error: err?.message
      });
      return res.status(500).json({
        ok: false,
        workerId,
        error: err?.message || 'Outbox processing failed'
      });
    }
  };
}

export function createBillingRoutes(): Router {
  const router = Router();

  /**
   * Public / Authenticated: List canonical subscription plans and prices.
   */
  router.get('/plans', (_req: Request, res: Response) => {
    const isCheckoutAvailable = process.env.AIRA_COMMERCIAL_BILLING_ENABLED === 'true';
    const isRehearsal = isStagingSandboxRehearsalActive();
    const isSandbox = isRehearsal || process.env.AIRA_ENABLE_TEST_FULFILLMENT === 'true' || process.env.NODE_ENV === 'test';
    const billingStatus = isCheckoutAvailable
      ? 'active'
      : (isRehearsal ? 'sandbox_rehearsal' : (isSandbox ? 'sandbox' : 'checkout_disabled'));
    const internationalUsdEnabled = isSandbox || isInternationalUsdBillingEnabled();

    res.json({
      plans: Object.values(COMMERCIAL_PLANS).map(plan => ({
        ...plan,
        featuresCertified: true
      })),
      topupPacks: [],
      billingStatus,
      checkoutAvailable: isCheckoutAvailable || isRehearsal,
      internationalUsdEnabled,
      countries: GLOBAL_COUNTRY_CATALOG,
      gstJurisdictions: taxDeterminationService.listSupportedStates(),
      providerCapabilities: getProviderCapabilityMatrix({
        isSandbox,
        internationalUsdEnabled
      }),
      featuresCertified: true
    });
  });

  /**
   * Protected: Get current user's entitlement state, balance, quotas, and tier.
   */
  router.get('/entitlements', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const entitlements = await commercialBillingService.getEntitlements(principal.userId);
      const isCheckoutAvailable = process.env.AIRA_COMMERCIAL_BILLING_ENABLED === 'true';
      const isRehearsal = isStagingSandboxRehearsalActive();
      const isSandbox = isRehearsal || process.env.AIRA_ENABLE_TEST_FULFILLMENT === 'true' || process.env.NODE_ENV === 'test';
      // subscription-aware billingStatus: distinguishes active-subscribed from active-checkout-only
      const billingStatus = isCheckoutAvailable
        ? (entitlements.subscriptionStatus === 'active' ? 'active_subscribed' : 'active')
        : (isRehearsal ? 'sandbox_rehearsal' : (isSandbox ? 'sandbox' : 'checkout_disabled'));

      res.json({
        ...entitlements,
        checkoutAvailable: isCheckoutAvailable || isRehearsal,
        internationalUsdEnabled: isSandbox || isInternationalUsdBillingEnabled(),
        billingStatus,
        featuresCertified: true
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to fetch entitlements.' });
    }
  });

  /**
   * Protected: Get comprehensive billing summary for user account modal.
   */
  router.get('/summary', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const entitlements = await commercialBillingService.getEntitlements(principal.userId);
      const isCheckoutAvailable = process.env.AIRA_COMMERCIAL_BILLING_ENABLED === 'true';
      const isRehearsal = isStagingSandboxRehearsalActive();
      const isSandbox = isRehearsal || process.env.AIRA_ENABLE_TEST_FULFILLMENT === 'true' || process.env.NODE_ENV === 'test';
      // subscription-aware billingStatus: distinguishes active-subscribed from active-checkout-only
      const billingStatus = isCheckoutAvailable
        ? (entitlements.subscriptionStatus === 'active' ? 'active_subscribed' : 'active')
        : (isRehearsal ? 'sandbox_rehearsal' : (isSandbox ? 'sandbox' : 'checkout_disabled'));

      const lifecycle = await paymentGatewayService.getCustomerBillingLifecycleState(principal.userId);
      const taxProfile = await commercialBillingService.getBillingTaxProfile(principal.userId).catch(() => null);
      const paymentMethods = await paymentGatewayService.getPaymentMethods(principal.userId).catch(() => []);
      const currentSub = lifecycle.activeSubscription;
      const currentMethods = currentSub
        ? await paymentGatewayService.getPaymentMethods(principal.userId, currentSub.id).catch(() => [])
        : [];
      const currentSubscriptionPaymentMethod = currentSub ? {
        subscriptionId: currentSub.id,
        gateway: currentSub.gateway,
        method: currentMethods.find(method => method.gateway === currentSub.gateway) || null,
        autoRenewalStatus: currentSub.autoRenewalStatus,
        cancellationPending: currentSub.cancellationPending
      } : null;
      const supplierTax = taxDeterminationService.getSupplierTaxConfig();
      const internationalUsdEnabled = isSandbox || isInternationalUsdBillingEnabled();

      res.json({
        principalId: principal.userId,
        planId: entitlements.plan,
        planName: COMMERCIAL_PLANS[entitlements.plan]?.name || (entitlements.plan === 'guest' ? 'Guest' : 'AIRA Free'),
        subscriptionStatus: entitlements.subscriptionStatus,
        availableCredits: entitlements.availableCredits,
        lifetimeGranted: entitlements.creditBalance,
        lifetimeSpent: entitlements.reservedCredits,
        dailyChatsUsed: entitlements.dailyStandardChatLimit - entitlements.dailyStandardChatRemaining,
        dailyChatLimit: entitlements.dailyStandardChatLimit,
        monthlyUnitsUsed: entitlements.monthlyStandardChatUnitsLimit - entitlements.monthlyStandardChatUnitsRemaining,
        monthlyUnitLimit: entitlements.monthlyStandardChatUnitsLimit,
        reasoningBoostsUsed: entitlements.reasoningBoostsLimit - entitlements.reasoningBoostsRemaining,
        reasoningBoostLimit: entitlements.reasoningBoostsLimit,
        checkoutAvailable: isCheckoutAvailable || isRehearsal,
        internationalUsdEnabled,
        billingStatus,
        featuresCertified: true,
        taxProfile,
        billingProfile: taxProfile ? {
          country: taxProfile.country,
          accountType: taxProfile.accountType,
          legalName: taxProfile.legalName,
          addressLine1: taxProfile.addressLine1,
          addressLine2: taxProfile.addressLine2,
          city: taxProfile.city,
          stateCode: taxProfile.stateCode,
          stateName: taxProfile.stateName,
          postalCode: taxProfile.postalCode,
          customerGstin: taxProfile.customerGstin,
          taxId: taxProfile.taxId,
          isB2b: taxProfile.isB2b
        } : null,
        paymentMethods,
        currentSubscriptionPaymentMethod,
        providerCapabilities: getProviderCapabilityMatrix({
          isSandbox,
          internationalUsdEnabled
        }),
        supplierIdentity: {
          legalName: supplierTax.legalName,
          tradeName: supplierTax.tradeName,
          stateCode: supplierTax.stateCode,
          stateName: supplierTax.stateName,
          supportEmail: supplierTax.supportEmail
        },
        activeSubscription: lifecycle.activeSubscription,
        pendingSubscription: lifecycle.pendingSubscription,
        subscriptionLifecycle: (lifecycle as any).latestSubscriptionLifecycle || null
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to fetch billing summary.' });
    }
  });

  /**
   * Protected: Get and update subscriber's Indian GST billing state / optional B2B GSTIN.
   */
  router.get('/tax-profile', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const profile = await commercialBillingService.getBillingTaxProfile(principal.userId);
      res.json({
        profile,
        jurisdictions: taxDeterminationService.listSupportedStates()
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to fetch billing tax profile.' });
    }
  });

  router.put('/tax-profile', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const profile = await commercialBillingService.upsertBillingTaxProfile(principal.userId, req.body || {});
      res.json({ profile });
    } catch (err: any) {
      const isValidation = err?.message?.startsWith('VALIDATION_ERROR');
      res.status(isValidation ? 400 : 500).json({
        error: isValidation ? 'VALIDATION_ERROR' : 'TAX_PROFILE_UPDATE_FAILED',
        message: err?.message || 'Failed to update billing tax profile.'
      });
    }
  });

  /**
   * Protected: Global customer billing profile (Country, Individual/Business, State/Region, Tax ID / GSTIN).
   */
  router.get('/profile', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const profile = await commercialBillingService.getBillingTaxProfile(principal.userId);
      res.json({
        profile,
        countries: GLOBAL_COUNTRY_CATALOG,
        jurisdictions: taxDeterminationService.listSupportedStates()
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to fetch billing profile.' });
    }
  });

  router.put('/profile', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const profile = await commercialBillingService.upsertBillingTaxProfile(principal.userId, req.body || {});
      res.json({ profile });
    } catch (err: any) {
      const isValidation = err?.message?.startsWith('VALIDATION_ERROR');
      res.status(isValidation ? 400 : 500).json({
        error: isValidation ? 'VALIDATION_ERROR' : 'PROFILE_UPDATE_FAILED',
        message: err?.message || 'Failed to update billing profile.'
      });
    }
  });

  /**
   * Protected: Strictly masked payment method summaries derived from verified provider metadata.
   */
  router.get('/payment-methods', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const paymentMethods = await paymentGatewayService.getPaymentMethods(principal.userId);
      res.json({ paymentMethods });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to fetch payment methods.' });
    }
  });

  /**
   * Protected: Get user's credit note history scoped to authenticated principal.
   */
  router.get('/credit-notes', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const creditNotes = await paymentGatewayService.getCreditNotes(principal.userId);
      res.json({ creditNotes });
    } catch (err: any) {
      res.status(500).json({
        error: err.message || 'Failed to fetch credit notes.'
      });
    }
  });

  /**
   * Protected: Download a GST Credit Note printable A4 HTML document owned by authenticated principal.
   */
  const handleCreditNoteDownload = async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    const rawParam = typeof req.params.creditNoteNumber === 'string'
      ? req.params.creditNoteNumber
      : (typeof (req.params as any)[0] === 'string' ? (req.params as any)[0] : '');
    let requested = '';
    try {
      requested = decodeURIComponent(rawParam).trim();
    } catch {
      return res.status(400).json({ error: 'VALIDATION_ERROR: Invalid credit note number encoding.' });
    }
    if (!requested || !/^[a-zA-Z0-9_/-]{3,80}$/.test(requested) || requested.includes('..')) {
      return res.status(400).json({ error: 'VALIDATION_ERROR: Invalid credit note number format.' });
    }

    try {
      const creditNotes = await paymentGatewayService.getCreditNotes(principal.userId);
      const cn = creditNotes.find((c) => c.creditNoteNumber === requested);
      if (!cn) {
        return res.status(404).json({ error: 'NOT_FOUND: Credit note not found for this account.' });
      }
      const safeFileNum = cn.creditNoteNumber.replace(/[^a-zA-Z0-9_-]/g, '-');
      const wantsPdf = String(req.query?.format || '').toLowerCase() === 'pdf' || req.path.endsWith('/pdf');
      if (wantsPdf) {
        let pdf: Buffer;
        try {
          pdf = buildCreditNotePdfBuffer(cn);
        } catch (pdfErr: any) {
          if (pdfErr?.code === 'PDF_UNSUPPORTED_CHARACTERS') {
            return res.status(422).json({
              error: 'PDF generation is not available for credit notes with non-Latin characters in the customer name or address. Please use the HTML credit note instead.',
              code: 'PDF_UNSUPPORTED_CHARACTERS',
              htmlAvailable: true
            });
          }
          throw pdfErr;
        }
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="AIRA-Credit-Note-${safeFileNum}.pdf"`);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).send(pdf);
      }
      const html = buildCreditNoteHtmlDocument(cn);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="AIRA-GST-Credit-Note-${safeFileNum}.html"`);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(html);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to generate credit note download.' });
    }
  };
  router.get('/credit-notes/:creditNoteNumber/download', handleCreditNoteDownload);
  router.get(/^\/credit-notes\/(.+)\/download$/, handleCreditNoteDownload);
  router.get('/credit-notes/:creditNoteNumber/pdf', handleCreditNoteDownload);
  router.get(/^\/credit-notes\/(.+)\/pdf$/, handleCreditNoteDownload);

  /**
   * Protected: Get user's invoice history with GST details.
   */
  router.get('/invoices', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const invoices = await paymentGatewayService.getInvoices(principal.userId);
      res.json({ invoices });
    } catch (err: any) {
      res.status(500).json({
        error: err.message || 'BILLING_INVOICE_QUERY_FAILED: Failed to fetch invoices.',
        code: 'BILLING_INVOICE_QUERY_FAILED',
        billingHistoryUnavailable: true
      });
    }
  });

  /**
   * Protected: Download a GST-compliant tax invoice HTML receipt owned by the authenticated principal.
   * Supports URL-encoded slashes (`INV%2F26-27%2F00001`), multi-segment paths (`INV/26-27/00001`),
   * and historical sandbox identifiers (`INV-2026-0001`).
   */
  const handleInvoiceDownload = async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    const rawParam = typeof req.params.invoiceNumber === 'string'
      ? req.params.invoiceNumber
      : (typeof (req.params as any)[0] === 'string' ? (req.params as any)[0] : '');
    let requested = '';
    try {
      requested = decodeURIComponent(rawParam).trim();
    } catch {
      return res.status(400).json({ error: 'VALIDATION_ERROR: Invalid invoice number encoding.' });
    }
    if (!requested || !/^[a-zA-Z0-9_/-]{3,80}$/.test(requested) || requested.includes('..')) {
      return res.status(400).json({ error: 'VALIDATION_ERROR: Invalid invoice number format.' });
    }
    if (/^INV-2026-LEGACY-/i.test(requested) || requested === 'INV-PENDING-RECONCILIATION') {
      return res.status(404).json({ error: 'NOT_FOUND: Invoice not found for this account.' });
    }

    try {
      const invoices = await paymentGatewayService.getInvoices(principal.userId);
      const invoice = invoices.find(inv => inv.invoiceNumber === requested);
      if (!invoice || (invoice.status !== 'Paid' && invoice.status !== 'Refunded' && invoice.status !== 'Partially Refunded')) {
        return res.status(404).json({ error: 'NOT_FOUND: Invoice not found for this account.' });
      }

      const safeFileNum = invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '-');
      const wantsPdf = String(req.query?.format || '').toLowerCase() === 'pdf' || req.path.endsWith('/pdf');
      if (wantsPdf) {
        let pdf: Buffer;
        try {
          pdf = buildInvoicePdfBuffer(invoice);
        } catch (pdfErr: any) {
          if (pdfErr?.code === 'PDF_UNSUPPORTED_CHARACTERS') {
            return res.status(422).json({
              error: 'PDF generation is not available for invoices with non-Latin characters in the customer name or address. Please use the HTML invoice instead.',
              code: 'PDF_UNSUPPORTED_CHARACTERS',
              htmlAvailable: true
            });
          }
          throw pdfErr;
        }
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="AIRA-Invoice-${safeFileNum}.pdf"`);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).send(pdf);
      }
      const html = buildInvoiceHtmlDocument(invoice);

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="AIRA-GST-Invoice-${safeFileNum}.html"`);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(html);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to generate invoice download.' });
    }
  };
  router.get('/invoices/:invoiceNumber/download', handleInvoiceDownload);
  router.get(/^\/invoices\/(.+)\/download$/, handleInvoiceDownload);
  router.get('/invoices/:invoiceNumber/pdf', handleInvoiceDownload);
  router.get(/^\/invoices\/(.+)\/pdf$/, handleInvoiceDownload);

  /**
   * Protected: Invoice email delivery endpoint.
   * Enforces principal ownership first (404 on missing/other account), then fails closed with 503
   * when transactional email delivery is unconfigured.
   */
  const handleInvoiceEmail = async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    const rawParam = typeof req.params.invoiceNumber === 'string'
      ? req.params.invoiceNumber
      : (typeof (req.params as any)[0] === 'string' ? (req.params as any)[0] : '');
    let requested = '';
    try {
      requested = decodeURIComponent(rawParam).trim();
    } catch {
      return res.status(400).json({ error: 'VALIDATION_ERROR: Invalid invoice number encoding.' });
    }
    if (!requested || !/^[a-zA-Z0-9_/-]{3,80}$/.test(requested) || requested.includes('..')) {
      return res.status(400).json({ error: 'VALIDATION_ERROR: Invalid invoice number format.' });
    }

    try {
      const invoices = await paymentGatewayService.getInvoices(principal.userId);
      const invoice = invoices.find(inv => inv.invoiceNumber === requested);
      if (!invoice || (invoice.status !== 'Paid' && invoice.status !== 'Refunded' && invoice.status !== 'Partially Refunded')) {
        return res.status(404).json({ error: 'NOT_FOUND: Invoice not found for this account.' });
      }
      if (!(process.env.RESEND_API_KEY || process.env.SMTP_HOST || process.env.SENDGRID_API_KEY)) {
        return res.status(503).json({
          error: 'EMAIL_DELIVERY_NOT_CONFIGURED',
          message: 'Transactional invoice email delivery is not configured in this environment. Use Download PDF or Print A4 instead.'
        });
      }
      return res.status(503).json({
        error: 'EMAIL_DELIVERY_NOT_CONFIGURED',
        message: 'Transactional invoice email adapter is not enabled in this release.'
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to process invoice email request.' });
    }
  };
  router.post('/invoices/:invoiceNumber/email', handleInvoiceEmail);
  router.post(/^\/invoices\/(.+)\/email$/, handleInvoiceEmail);

  /**
   * Protected: Initiate subscription checkout session.
   */
  router.post('/checkout/subscription', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    const { planId, currency, gateway, customerPhone, customerDetails, billingProfile, idempotencyKey: bodyIdempotencyKey } = req.body || {};
    if (!planId || (planId !== 'plus' && planId !== 'pro')) {
      return res.status(400).json({ error: 'Invalid planId. Must be "plus" or "pro".' });
    }

    const targetCurrency = currency === 'USD' ? 'USD' : 'INR';
    const isRehearsal = isStagingSandboxRehearsalActive();
    const isSandbox = isRehearsal || process.env.AIRA_ENABLE_TEST_FULFILLMENT === 'true' || process.env.NODE_ENV === 'test';
    const providerDecision = resolveCheckoutProviderForRegion({
      currency: targetCurrency,
      country: billingProfile?.country || customerDetails?.country,
      requestedGateway: gateway,
      isSandbox,
      internationalUsdEnabled: isSandbox || isInternationalUsdBillingEnabled()
    });
    if (!providerDecision.allowed) {
      return res.status(providerDecision.code === 'UNSUPPORTED_INTERNATIONAL_GATEWAY' ? 400 : 503).json({
        error: providerDecision.code,
        message: providerDecision.message
      });
    }
    const resolvedGateway = providerDecision.gateway;
    const rawPhone = customerPhone || customerDetails?.phone;
    const clientOpKey = (req.headers['x-idempotency-key'] as string) || bodyIdempotencyKey;

    // Security: Client-supplied email must not forge or override authenticated account email
    const principalEmail = (principal as any)?.email;
    const clientEmail = customerDetails?.email;
    if (clientEmail && principalEmail) {
      if (clientEmail.trim().toLowerCase() !== principalEmail.trim().toLowerCase()) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Client-supplied email does not match authenticated account email. Forged email addresses are not permitted.'
        });
      }
    }

    if (resolvedGateway === 'cashfree') {
      const phoneValidation = validateAndNormalizeIndianPhone(rawPhone);
      if (!phoneValidation.isValid) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: phoneValidation.error || 'A valid 10-digit mobile phone number is required for Cashfree subscription e-mandate registration.'
        });
      }
    }

    const mergedBillingProfile = billingProfile || (
      (customerDetails?.stateCode || customerDetails?.billingState || customerDetails?.gstin || customerDetails?.customerGstin)
        ? {
            legalName: customerDetails?.legalName || customerDetails?.name,
            addressLine1: customerDetails?.addressLine1 || customerDetails?.address,
            city: customerDetails?.city,
            stateCode: customerDetails?.stateCode || customerDetails?.billingState,
            postalCode: customerDetails?.postalCode,
            country: customerDetails?.country || (currency === 'USD' ? 'US' : 'IN'),
            customerGstin: customerDetails?.customerGstin || customerDetails?.gstin
          }
        : undefined
    );

    try {
      const checkout = await paymentGatewayService.createSubscriptionCheckout(
        principal.userId,
        planId,
        currency === 'USD' ? 'USD' : 'INR',
        resolvedGateway,
        principal,
        {
          phone: rawPhone,
          email: principalEmail || clientEmail,
          name: (principal as any)?.name || customerDetails?.name
        },
        clientOpKey,
        mergedBillingProfile
      );
      res.json(checkout);
    } catch (err: any) {
      const isIdempotencyConflict = err?.message?.startsWith('IDEMPOTENCY_KEY_PAYLOAD_MISMATCH') || err?.message?.startsWith('IDEMPOTENCY_CONFLICT');
      const isPaidPeriodActive = err?.message?.startsWith('PAID_PERIOD_STILL_ACTIVE');
      const isValidationError = err?.message?.startsWith('VALIDATION_ERROR');
      const isRehearsalDenied = err?.message?.startsWith('REHEARSAL_') || err?.message?.includes('SECURITY_VIOLATION');
      const isBillingUnavailable = err?.message?.startsWith('BILLING_UNAVAILABLE');
      const isConcurrent = err?.message?.startsWith('CONCURRENT_CHECKOUT_IN_PROGRESS');
      const isAmbiguous = err?.message?.startsWith('GATEWAY_AMBIGUOUS_OUTCOME');
      const status = (isIdempotencyConflict || isPaidPeriodActive || isConcurrent) ? 409 : (isValidationError ? 400 : (isBillingUnavailable ? 503 : (isRehearsalDenied ? 403 : (isAmbiguous ? 504 : 500))));

      if (status === 500) {
        console.error('[BillingRoutes] Subscription checkout failed unexpectedly:', {
          principalId: principal.userId,
          planId,
          gateway: resolvedGateway,
          error: err?.message,
          stack: err?.stack
        });
      }

      const concurrentLifecycle = isConcurrent
        ? await paymentGatewayService.getCustomerBillingLifecycleState(principal.userId).catch(() => null)
        : null;
      const pendingSub = concurrentLifecycle?.pendingSubscription || null;
      const friendlyConcurrentMsg = pendingSub
        ? (pendingSub.hasAuthorizedMandate
            ? `You already have an authorized e-mandate for ${pendingSub.planId === 'pro' ? 'AIRA Pro' : 'AIRA Plus'} via ${pendingSub.gateway === 'cashfree' ? 'Cashfree' : 'Razorpay'}. Verify its status or cancel that pending mandate before starting another checkout.`
            : `You have an unfinished ${pendingSub.planId === 'pro' ? 'AIRA Pro' : 'AIRA Plus'} checkout with ${pendingSub.gateway === 'cashfree' ? 'Cashfree' : 'Razorpay'}. Verify its status or cancel the pending checkout to switch plans or payment methods.`)
        : 'Another checkout session is already open for your account. Verify or cancel it before starting a new checkout.';

      res.status(status).json({
        error: isIdempotencyConflict
          ? 'IDEMPOTENCY_CONFLICT'
          : (isPaidPeriodActive
            ? 'PAID_PERIOD_STILL_ACTIVE'
            : (isValidationError
              ? 'VALIDATION_ERROR'
              : (isConcurrent
                ? 'CONCURRENT_CHECKOUT_IN_PROGRESS'
                : (isBillingUnavailable
                  ? 'BILLING_UNAVAILABLE'
                  : (isRehearsalDenied
                    ? 'REHEARSAL_REJECTED'
                    : (isAmbiguous ? 'GATEWAY_AMBIGUOUS_OUTCOME' : 'CHECKOUT_FAILED')))))),
        message: status === 500
          ? 'Unable to initiate subscription checkout with the payment provider. Please try again later or contact support.'
          : err.message,
        ...(isConcurrent ? { customerMessage: friendlyConcurrentMsg, pendingSubscription: pendingSub } : {})
      });
    }
  });

  /**
   * Protected: Safe checkout lease release on modal close (V-07).
   * Verifies authenticated principal ownership, prevents premature release during dispatch,
   * preserves unresolved ambiguous states, and never cancels remote provider mandates.
   */
  router.post('/checkout/release-lease', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    const { operationId } = req.body || {};

    try {
      const result = await paymentGatewayService.releaseCheckoutLease(principal.userId, operationId);
      res.json(result);
    } catch (err: any) {
      const isRejected = err?.message?.startsWith('LEASE_RELEASE_REJECTED');
      const isMismatch = err?.message?.startsWith('OWNERSHIP_MISMATCH');
      const status = isMismatch ? 403 : (isRejected ? 409 : 500);
      res.status(status).json({
        error: isMismatch ? 'OWNERSHIP_MISMATCH' : (isRejected ? 'LEASE_RELEASE_REJECTED' : 'LEASE_RELEASE_FAILED'),
        message: err.message
      });
    }
  });

  /**
   * Protected: Cancel subscription at period end.
   */
  router.post('/subscription/cancel', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const result = await paymentGatewayService.cancelSubscription(principal.userId);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Subscription cancellation failed.' });
    }
  });

  /**
   * Operator / Admin: Production Payment Readiness Audit.
   */
  router.get('/readiness', (req: Request, res: Response) => {
    const principal = req.principal;
    const isOperator =
      principal &&
      ((principal.roles || []).some(r => r === 'admin' || r === 'operator') ||
        principal.userId === 'admin');

    if (!isOperator) {
      return res.status(403).json({ error: 'Operator authorization required.' });
    }

    const report = productionReadinessService.audit();
    res.json(report);
  });

  /**
   * Public Webhook: Razorpay raw body verified webhook.
   */
  router.post('/webhook/razorpay', async (req: Request, res: Response) => {
    const signature = req.headers['x-razorpay-signature'] as string;
    const rawBody = extractRawWebhookBody(req);
    if (rawBody === null) {
      return res.status(400).json({ error: 'WEBHOOK_RAW_BODY_REQUIRED: Unparsed raw request body is required for cryptographic HMAC verification.' });
    }

    try {
      const result = await paymentGatewayService.processRazorpayWebhook(rawBody, signature);
      res.status(200).json({ ok: true, ...result });
    } catch (err: any) {
      console.error('[RazorpayWebhookError]', err.message);
      const isTerminal = isTerminalError(err);
      const isForbidden = err?.message?.startsWith('FORBIDDEN_WEBHOOK');
      const isUnavailable = err?.message?.startsWith('BILLING_UNAVAILABLE');
      const statusCode = isForbidden ? 403 : isTerminal ? 400 : isUnavailable ? 503 : 500;
      res.status(statusCode).json({ error: err.message });
    }
  });

  /**
   * Public Webhook: Cashfree raw body verified webhook.
   */
  router.post('/webhook/cashfree', async (req: Request, res: Response) => {
    const signature = (req.headers['x-webhook-signature'] || req.headers['x-cashfree-signature']) as string;
    const timestamp = (req.headers['x-webhook-timestamp'] || req.headers['x-cashfree-timestamp']) as string;
    const idempotencyHeader = (
      req.headers['x-idempotency-key'] ||
      req.headers['x-idempotency-header'] ||
      req.headers['idempotency-key'] ||
      req.headers['x-webhook-event-id'] ||
      req.headers['x-event-id']
    ) as string | undefined;
    const rawBody = extractRawWebhookBody(req);
    if (rawBody === null) {
      return res.status(400).json({ error: 'WEBHOOK_RAW_BODY_REQUIRED: Unparsed raw request body is required for cryptographic HMAC verification.' });
    }

    try {
      const result = await paymentGatewayService.processCashfreeWebhook(
        rawBody,
        signature,
        timestamp,
        idempotencyHeader ? { idempotencyHeader } : undefined
      );
      res.status(200).json({ ok: true, ...result });
    } catch (err: any) {
      console.error('[CashfreeWebhookError]', err.message);
      const isTerminal = isTerminalError(err);
      const isForbidden = err?.message?.startsWith('FORBIDDEN_WEBHOOK');
      const isUnavailable = err?.message?.startsWith('BILLING_UNAVAILABLE');
      const statusCode = isForbidden ? 403 : isTerminal ? 400 : isUnavailable ? 503 : 500;
      res.status(statusCode).json({ error: err.message });
    }
  });

  const cashfreeReturnHandler = createCashfreeReturnHandler();
  router.get('/cashfree/return', cashfreeReturnHandler);
  router.post('/cashfree/return', cashfreeReturnHandler);

  /**
   * Protected: Allow owning customer to query provider status & expire abandoned unpaid pending sessions.
   */
  router.post('/subscriptions/:subscriptionId/reconcile', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    const subscriptionId = typeof req.params.subscriptionId === 'string' ? req.params.subscriptionId.trim() : '';
    if (!subscriptionId) {
      return res.status(400).json({ error: 'VALIDATION_ERROR: subscriptionId is required.' });
    }

    try {
      const result = await paymentGatewayService.reconcileCustomerPendingSubscription(
        principal.userId,
        subscriptionId
      );
      res.json(result);
    } catch (err: any) {
      const status = err?.message?.startsWith('OWNERSHIP_MISMATCH')
        ? 403
        : err?.message?.startsWith('NOT_FOUND')
          ? 404
          : 400;
      res.status(status).json({ error: err.message || 'Reconciliation failed.' });
    }
  });

  /**
   * Protected: Safely cancel an abandoned/unpaid pending checkout after authoritative provider verification.
   * Distinct from cancelling an active paid subscription; preserves transaction history and aborts on payment evidence.
   */
  router.post('/subscriptions/:subscriptionId/cancel-pending', async (req: Request, res: Response) => {
    const principal = req.principal;
    if (!principal) return res.status(401).json({ error: 'Unauthorized' });

    const subscriptionId = typeof req.params.subscriptionId === 'string' ? req.params.subscriptionId.trim() : '';
    if (!subscriptionId) {
      return res.status(400).json({ error: 'VALIDATION_ERROR: subscriptionId is required.' });
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 120) : undefined;
    const allowCancelAuthorizedMandate = req.body?.allowCancelAuthorizedMandate === true;

    try {
      const result = await paymentGatewayService.cancelPendingCheckout(
        principal.userId,
        subscriptionId,
        { reason, allowCancelAuthorizedMandate }
      );
      const status = result.cancelled ? 200 : 409;
      res.status(status).json(result);
    } catch (err: any) {
      const status = err?.message?.startsWith('OWNERSHIP_MISMATCH')
        ? 403
        : err?.message?.startsWith('NOT_FOUND')
          ? 404
          : 400;
      res.status(status).json({ error: err.message || 'Failed to cancel pending checkout.' });
    }
  });

  /**
   * Internal / Operator: Authoritative reconciliation for ambiguous or pending subscriptions (V-01).
   */
  router.post('/internal/reconcile-ambiguous', createInternalReconcileAmbiguousHandler());

  /**
   * Internal / Scheduled Worker: Process durable outbox queues (V-02).
   */
  const processOutboxHandler = createWorkerOutboxHandler();
  router.get('/worker/process-outbox', processOutboxHandler);
  router.post('/worker/process-outbox', processOutboxHandler);

  /**
   * Internal / Operator: Authenticated recovery for stuck RETRYABLE payment events.
   * Requires admin or auditor role authorization.
   */
  router.post('/operator/recover-event', async (req: Request, res: Response) => {
    const principal = req.principal;

    // Role-based authorization check (follows existing operator auth pattern)
    const isAuthorizedOperator =
      principal &&
      ((principal.roles || []).some((r) => r === 'admin' || r === 'auditor') ||
        principal.userId === 'admin');

    if (!isAuthorizedOperator) {
      return res.status(401).json({ error: 'UNAUTHORIZED: Operator requires admin or auditor role.' });
    }

    // Input validation
    const { eventId, gateway, rawBody, signature, timestamp } = req.body || {};
    if (!eventId || typeof eventId !== 'string') {
      return res.status(400).json({ error: 'VALIDATION_ERROR: eventId is required.' });
    }
    if (!gateway || !['razorpay', 'cashfree'].includes(gateway)) {
      return res.status(400).json({ error: 'VALIDATION_ERROR: gateway must be razorpay or cashfree.' });
    }

    // Reject trust boundary violations for internal fields
    if (req.body?.trustedServerVerified !== undefined) {
      return res.status(400).json({ error: 'TRUST_BOUNDARY_VIOLATION: trustedServerVerified cannot be supplied externally.' });
    }

    try {
      const operator = {
        principalId: (principal as any).userId || (principal as any).id || 'unknown',
        roles: principal.roles || [],
        sessionId: (req.headers['x-session-id'] as string) || undefined,
      };

      const result = await paymentGatewayService.reprocessEventAsOperator(
        eventId,
        operator,
        gateway as 'razorpay' | 'cashfree',
        rawBody as string | undefined,
        signature as string | undefined,
        timestamp as string | undefined
      );

      // Map recovery status to HTTP status code
      let httpStatus = 200;
      if (result.status === 'UNAUTHORIZED') httpStatus = 403;
      else if (result.status === 'NOT_FOUND') httpStatus = 404;
      else if (result.status === 'SIGNATURE_INVALID') httpStatus = 422;
      else if (result.status === 'TERMINAL_REJECTED') httpStatus = 403;
      else if (result.status === 'ALREADY_PROCESSED') httpStatus = 409;

      res.status(httpStatus).json({
        status: result.status,
        eventId: result.eventId,
        reason: result.reason,
        operatorId: result.operatorId,
        recoveredAt: result.recoveredAt,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'INTERNAL_ERROR: Recovery operation failed unexpectedly.' });
    }
  });

  return router;
}
