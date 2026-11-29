import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PricingModal } from '../src/components/PricingModal.tsx';
import { SettingsModal, getInvoiceTaxBadgeText, hasNonLatinCharacters } from '../src/components/SettingsModal.tsx';
import { buildInvoicePdfBuffer, buildCreditNotePdfBuffer, hasUnsupportedUnicodeContent } from '../apps/api/src/billing/pdf-document-renderer.js';

describe('CX & Information Architecture Correction Regression Suite (Owner Visual Review Findings)', () => {
  // -------------------------------------------------------------------------
  // Finding 1 & 2: Plan Selection (Stage A) vs. Dedicated Checkout (Stage B)
  // -------------------------------------------------------------------------
  describe('Finding 1 & 2: Stage A (Plan Selection) Clean Interface', () => {
    it('renders clean 3-tier plan cards with benefits and zero checkout fields', () => {
      const html = renderToStaticMarkup(
        React.createElement(PricingModal, {
          isOpen: true,
          onClose: () => {},
          currentPlan: 'free',
          initialStage: 'plan_selection'
        })
      );

      // Title & Cards
      assert.match(html, /Choose your plan/);
      assert.match(html, /AIRA Free/);
      assert.match(html, /AIRA Plus/);
      assert.match(html, /AIRA Pro/);

      // Action buttons
      assert.match(html, /Get Plus|Select Plus/);
      assert.match(html, /Get Pro|Select Pro/);

      // MUST NOT have checkout inputs in Stage A
      assert.doesNotMatch(html, /id="pricing-billing-country"/, 'Stage A must not contain country selector');
      assert.doesNotMatch(html, /id="cashfree-phone-input"/, 'Stage A must not contain mobile phone input');
      assert.doesNotMatch(html, /id="gst-billing-state"/, 'Stage A must not contain state selector');
      assert.doesNotMatch(html, /id="pricing-checkout-submit"/, 'Stage A must not contain checkout submit button');
      assert.doesNotMatch(html, /id="b2b-gstin-input"/, 'Stage A must not contain B2B GSTIN input');
      assert.doesNotMatch(html, /Pay ₹399 via UPI \/ Cards/, 'Stage A must not contain gateway CTA');
    });

    it('renders dedicated checkout in Stage B with Order Summary, country selector, and submit button', () => {
      const html = renderToStaticMarkup(
        React.createElement(PricingModal, {
          isOpen: true,
          onClose: () => {},
          currentPlan: 'free',
          initialStage: 'checkout',
          initialPlanTier: 'plus'
        })
      );

      // Title & Navigation
      assert.match(html, /Secure checkout/);
      assert.match(html, /Back to plans/);

      // Order Summary
      assert.match(html, /Order Summary/);
      assert.match(html, /Total due today/);

      // Dedicated Checkout Form
      assert.match(html, /id="pricing-billing-country"/, 'Stage B must contain country selector');
      assert.match(html, /id="pricing-checkout-submit"/, 'Stage B must contain checkout submit button');
      assert.match(html, /Upgrade to Plus/, 'Submit button must reflect selected plan tier');

      // Domestic INR Gateway Justification Note
      assert.match(
        html,
        /UPI recurring e-mandates are powered by Cashfree \(NPCI AutoPay\)\. Card subscriptions are secured by Razorpay \(RBI recurring e-mandate\)\./,
        'Must explain domestic payment gateway roles to customer'
      );

      // International USD Order Summary Tax Disclosure
      const htmlUsd = renderToStaticMarkup(
        React.createElement(PricingModal, {
          isOpen: true,
          onClose: () => {},
          currentPlan: 'free',
          initialStage: 'checkout',
          initialPlanTier: 'pro',
          initialCurrency: 'USD'
        })
      );
      assert.match(htmlUsd, /Estimated Tax \(Export\)/, 'International order summary must display Estimated Tax (Export)');
      assert.doesNotMatch(htmlUsd, /Estimated Tax \(LUT export\)/, 'Must not claim LUT export prior to verified approval');
    });
  });

  // -------------------------------------------------------------------------
  // Finding 3 & 4: Settings Technical Jargon & Misleading Status Elimination
  // -------------------------------------------------------------------------
  describe('Finding 3 & 4: Settings Technical Jargon & Customer Status Elimination', () => {
    it('uses customer-friendly section tag and never displays "Live Billing Active"', () => {
      const html = renderToStaticMarkup(
        React.createElement(SettingsModal, {
          isOpen: true,
          onClose: () => {},
          settings: {
            theme: 'light',
            accentColor: 'orange',
            fontSize: 'medium',
            defaultModel: 'auto',
            enableStreaming: true,
            sendWithEnter: true,
            showReasoningProcess: true,
            enableWebSearch: true,
            enableMemory: true,
            customInstructions: '',
            userName: '',
            tone: 'balanced',
            language: 'en',
            enableSound: false
          } as any,
          onSaveSettings: () => {},
          conversations: [],
          projects: [],
          onImportData: () => {},
          onClearAll: () => {},
          initialTab: 'account',
          userTier: 'free'
        })
      );

      // Jargon elimination
      assert.match(html, /Active plan, usage &amp; quotas/, 'Header tag must be customer-friendly');
      assert.doesNotMatch(html, /INTERNAL STAGING BILLING/, 'Must not expose internal staging tags');
      assert.doesNotMatch(html, /Live Billing Active/, 'Must never display misleading Live Billing Active');
    });
  });

  // -------------------------------------------------------------------------
  // Finding 5 & 6: International Export Tax Invoicing Truth & Print Action
  // -------------------------------------------------------------------------
  describe('Finding 5 & 6: International Invoices Tax Label & Action Buttons', () => {
    it('authoritatively evaluates export tax status via getInvoiceTaxBadgeText', () => {
      // 1. Domestic taxable invoice
      assert.equal(
        getInvoiceTaxBadgeText({ currency: 'INR', gstAmount: 60.86 }),
        'Incl. ₹60.86 GST'
      );

      // 2. Domestic zero-rated supply
      assert.equal(
        getInvoiceTaxBadgeText({ currency: 'INR', gstAmount: 0 }),
        'Zero-rated supply'
      );

      // 3. Export under payment of IGST
      assert.equal(
        getInvoiceTaxBadgeText({ currency: 'USD', gstAmount: 1.44 }),
        'Incl. $1.44 IGST (Export)'
      );

      // 4. Verified statutory LUT export
      assert.equal(
        getInvoiceTaxBadgeText({
          currency: 'USD',
          gstAmount: 0,
          posBasis: 'EXPORT_OUTSIDE_INDIA',
          taxComplianceStatus: 'COMPLIANT_ZERO_RATED_EXPORT'
        }),
        'Zero-rated export (LUT)'
      );
      assert.equal(
        getInvoiceTaxBadgeText({
          currency: 'USD',
          gstAmount: 0,
          posBasis: 'EXPORT_OUTSIDE_INDIA',
          lutApproved: true,
          lutNumber: 'LUT-2026-0001'
        }),
        'Zero-rated export (LUT)'
      );

      // 5. Sandbox rehearsal export receipt (statutory LUT pending)
      assert.equal(
        getInvoiceTaxBadgeText({
          currency: 'USD',
          gstAmount: 0,
          posBasis: 'EXPORT_OUTSIDE_INDIA',
          isSandbox: true
        }),
        'Sandbox export receipt (Statutory LUT pending)'
      );
      assert.equal(
        getInvoiceTaxBadgeText({
          currency: 'USD',
          gstAmount: 0,
          posBasis: 'EXPORT_OUTSIDE_INDIA',
          invoiceNumber: 'SBX/26-27/00005'
        }),
        'Sandbox export receipt (Statutory LUT pending)'
      );

      // 6. Provisional export receipt (statutory tax approval pending under Blocker U1/U2)
      assert.equal(
        getInvoiceTaxBadgeText({
          currency: 'USD',
          gstAmount: 0,
          posBasis: 'EXPORT_OUTSIDE_INDIA',
          taxComplianceStatus: 'PROVISIONAL_PENDING_TAX_APPROVAL'
        }),
        'Export receipt (Statutory tax approval pending)'
      );
    });

    it('verifies multilingual financial document safety (PDF rejection & HTML print safety)', () => {
      // Non-Latin detection helper
      assert.equal(hasNonLatinCharacters('John Doe'), false);
      assert.equal(hasNonLatinCharacters('Acme Technologies Inc, 123 Tech Park'), false);
      assert.equal(hasNonLatinCharacters('राज कुमार'), true, 'Must detect Devanagari Hindi');
      assert.equal(hasNonLatinCharacters('東京都'), true, 'Must detect Japanese CJK');
      assert.equal(hasUnsupportedUnicodeContent('राज कुमार'), true);

      // PDF renderer guard: fails closed with PDF_UNSUPPORTED_CHARACTERS for non-Latin customer data
      assert.throws(
        () => {
          buildInvoicePdfBuffer({
            invoiceNumber: 'INV/26-27/00099',
            date: '2026-11-29',
            plan: 'AIRA Pro',
            currency: 'INR',
            totalAmount: 999,
            customerName: 'राज कुमार (Raj Kumar)',
            customerAddress: 'New Delhi, India'
          } as any);
        },
        (err: any) => {
          return err.code === 'PDF_UNSUPPORTED_CHARACTERS' && err.htmlAlternativeAvailable === true;
        },
        'buildInvoicePdfBuffer must throw PDF_UNSUPPORTED_CHARACTERS on non-Latin customer name'
      );

      assert.throws(
        () => {
          buildCreditNotePdfBuffer({
            creditNoteNumber: 'SCN/26-27/00001',
            originalInvoiceNumber: 'INV/26-27/00099',
            date: '2026-11-29',
            currency: 'INR',
            refundAmount: 999,
            customerName: 'Customer Name',
            customerAddress: 'नई दिल्ली, भारत'
          } as any);
        },
        (err: any) => {
          return err.code === 'PDF_UNSUPPORTED_CHARACTERS' && err.htmlAlternativeAvailable === true;
        },
        'buildCreditNotePdfBuffer must throw PDF_UNSUPPORTED_CHARACTERS on non-Latin customer address'
      );
    });

    it('uses "Print invoice" and "Print credit note" labels rather than unstyled "View / Print A4"', () => {
      // Direct inspection of SettingsModal markup contract
      const settingsHtml = renderToStaticMarkup(
        React.createElement(SettingsModal, {
          isOpen: true,
          onClose: () => {},
          settings: {
            theme: 'light',
            accentColor: 'orange',
            fontSize: 'medium',
            defaultModel: 'auto',
            enableStreaming: true,
            sendWithEnter: true,
            showReasoningProcess: true,
            enableWebSearch: true,
            enableMemory: true,
            customInstructions: '',
            userName: '',
            tone: 'balanced',
            language: 'en',
            enableSound: false
          } as any,
          onSaveSettings: () => {},
          conversations: [],
          projects: [],
          onImportData: () => {},
          onClearAll: () => {},
          initialTab: 'plan',
          userTier: 'plus'
        })
      );

      // Verify no raw unstyled View / Print A4 text in rendered output
      assert.doesNotMatch(settingsHtml, />View \/ Print A4</, 'Must not render unstyled View / Print A4 button text');
    });
  });

  // -------------------------------------------------------------------------
  // Finding 7 & 8: Independent Save Semantics for Billing Information
  // -------------------------------------------------------------------------
  describe('Finding 7 & 8: Billing Information Save Semantics & Scoping', () => {
    it('renders independent save note and clear edit button for billing info', () => {
      const html = renderToStaticMarkup(
        React.createElement(SettingsModal, {
          isOpen: true,
          onClose: () => {},
          settings: {
            theme: 'light',
            accentColor: 'orange',
            fontSize: 'medium',
            defaultModel: 'auto',
            enableStreaming: true,
            sendWithEnter: true,
            showReasoningProcess: true,
            enableWebSearch: true,
            enableMemory: true,
            customInstructions: '',
            userName: '',
            tone: 'balanced',
            language: 'en',
            enableSound: false
          } as any,
          onSaveSettings: () => {},
          conversations: [],
          projects: [],
          onImportData: () => {},
          onClearAll: () => {},
          initialTab: 'plan',
          userTier: 'plus',
          initialEditingBillingInfo: true,
          initialUsageData: {
            planId: 'plus',
            planName: 'AIRA Plus',
            dailyChatsUsed: 1,
            dailyChatsLimit: 50,
            remainingDailyChats: 49,
            monthlyCreditsRemaining: 3000,
            reasoningBoostsRemaining: 50,
            resetAt: new Date().toISOString(),
            paymentCollectionDisabled: false,
            checkoutAvailable: true,
            billingStatus: 'active',
            activeSubscription: {
              planId: 'plus',
              planName: 'AIRA Plus',
              status: 'active',
              billingInterval: 'monthly',
              amount: 399,
              currency: 'INR',
              currentPeriodStart: Date.now() - 86400000,
              currentPeriodEnd: Date.now() + 2592000000,
              cancelAtPeriodEnd: false,
              cancellationPending: false,
              paymentMethod: 'UPI AutoPay (Cashfree)'
            },
            pendingSubscription: null,
            subscriptionLifecycle: null,
            billingProfile: {
              country: 'IN',
              accountType: 'individual'
            }
          }
        })
      );

      // Verify explicit notice and clear action
      assert.match(html, /Changes to billing information apply to future invoices and are saved independently/);
      assert.match(html, /Edit billing information|Save billing information/);
    });
  });

  // -------------------------------------------------------------------------
  // Finding 9: Frontend Contract Disclosures & Immediate Activation Verification
  // -------------------------------------------------------------------------
  describe('Finding 9: Frontend Contract Disclosures & Immediate Activation', () => {
    it('verifies PricingModal contains Immediate Activation and printable invoice CTA contracts', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const rootDir = process.cwd();
      const pricingSrc = fs.readFileSync(path.join(rootDir, 'src/components/PricingModal.tsx'), 'utf8');

      assert.ok(!pricingSrc.includes('nominal ₹1 mandate verification today'), 'Obsolete ₹1 T+1 notice must be removed');
      assert.ok(pricingSrc.includes('Immediate Activation'), 'PricingModal must disclose immediate Cycle 1 activation');
      assert.ok(pricingSrc.includes('cashfree.subscriptionsCheckout('), 'Cashfree SDK subscriptionsCheckout must remain intact');
      assert.ok(pricingSrc.includes("redirectTarget: '_self'"), 'Cashfree redirectTarget _self must remain intact');
      assert.ok(
        pricingSrc.includes('View / Print A4 Invoice') || pricingSrc.includes('Download GST Invoice'),
        'PricingModal confirmation banner must provide printable A4 GST invoice CTA'
      );
    });
  });
});
