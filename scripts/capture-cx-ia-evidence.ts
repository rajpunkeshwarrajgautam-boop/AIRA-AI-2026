/**
 * AIRA AI 2026 — Global Payments & Billing V2
 * CX & Information Architecture Evidence Capture
 *
 * Captures all 13 browser acceptance screenshots required by Section 14
 * of the CX/IA Correction specification into the conversation artifact directory.
 */

import { chromium, type Browser, type Page } from 'playwright';
import { startTestServer, type TestServerState } from '../test/e2e/test-server.js';
import * as path from 'node:path';
import * as fs from 'node:fs';

const EVIDENCE_DIR = path.resolve('C:/Users/WORKSTATION/.gemini/antigravity/brain/9a10239e-9af0-4b68-9196-9678b4e3c76d/browser_evidence');
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

async function run() {
  console.log('Starting isolated test server...');
  const serverResult = await startTestServer(0);
  const testServerUrl = serverResult.url;
  const serverState: TestServerState = serverResult.state;
  console.log(`Test server running at: ${testServerUrl}`);

  console.log('Launching headless Microsoft Edge browser...');
  const browser: Browser = await chromium.launch({
    headless: true,
    channel: 'msedge'
  });

  const captured: string[] = [];

  try {
    // -----------------------------------------------------------------------
    // Helper to open Pricing Modal
    // -----------------------------------------------------------------------
    async function openPricingModal(page: Page) {
      await page.goto(testServerUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(600);

      const openSidebarBtn = page.locator('button[aria-label="Open sidebar navigation"]');
      if (await openSidebarBtn.isVisible()) {
        await openSidebarBtn.click();
        await page.waitForTimeout(300);
      }

      const accountBtn = page.locator('[data-testid="account-button"]');
      await accountBtn.waitFor({ state: 'visible', timeout: 8000 });
      await accountBtn.click();

      const viewPlansBtn = page.locator('button[role="menuitem"]:has-text("View Subscription Plans")');
      await viewPlansBtn.waitFor({ state: 'visible', timeout: 8000 });
      await viewPlansBtn.click();

      const modalTitle = page.locator('#aira-pricing-title');
      await modalTitle.waitFor({ state: 'visible', timeout: 8000 });
      await page.waitForTimeout(400);
    }

    // =======================================================================
    // 01: Desktop Plan Selection, Light Theme
    // =======================================================================
    console.log('Capturing 01_desktop_plan_selection_light.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openPricingModal(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
      await page.waitForTimeout(300);

      const filePath = path.join(EVIDENCE_DIR, '01_desktop_plan_selection_light.png');
      await page.screenshot({ path: filePath, fullPage: true });
      captured.push('01_desktop_plan_selection_light.png');
      await context.close();
    }

    // =======================================================================
    // 02: Desktop Plan Selection, Dark Theme
    // =======================================================================
    console.log('Capturing 02_desktop_plan_selection_dark.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openPricingModal(page);
      await page.evaluate(() => document.documentElement.classList.add('dark'));
      await page.waitForTimeout(300);

      const filePath = path.join(EVIDENCE_DIR, '02_desktop_plan_selection_dark.png');
      await page.screenshot({ path: filePath, fullPage: true });
      captured.push('02_desktop_plan_selection_dark.png');
      await context.close();
    }

    // =======================================================================
    // 03: Mobile Plan Selection (390x844)
    // =======================================================================
    console.log('Capturing 03_mobile_plan_selection.png...');
    {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true
      });
      const page = await context.newPage();
      await openPricingModal(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
      await page.waitForTimeout(300);

      const filePath = path.join(EVIDENCE_DIR, '03_mobile_plan_selection.png');
      await page.screenshot({ path: filePath, fullPage: false });
      captured.push('03_mobile_plan_selection.png');
      await context.close();
    }

    // =======================================================================
    // 04: Indian Individual Checkout (Stage B)
    // =======================================================================
    console.log('Capturing 04_indian_individual_checkout.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openPricingModal(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      // Click "Get Plus" or "Select Plus" to transition to dedicated checkout
      const getPlusBtn = page.locator('button:has-text("Get Plus"), button:has-text("Select Plus")').first();
      await getPlusBtn.click();
      await page.waitForTimeout(400);

      // Verify Stage B header and fields
      await page.locator('#pricing-billing-country').waitFor({ state: 'visible', timeout: 5000 });

      // Click UPI AutoPay to reveal phone input
      const upiBtn = page.locator('button:has-text("UPI AutoPay")');
      if (await upiBtn.isVisible()) {
        await upiBtn.click();
        await page.waitForTimeout(300);
      }

      await page.locator('#cashfree-phone-input').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('#gst-billing-state').waitFor({ state: 'visible', timeout: 5000 });

      // Fill in phone number and select state
      await page.locator('#cashfree-phone-input').fill('9876543210');
      await page.locator('#gst-billing-state').selectOption('09'); // Uttar Pradesh
      await page.waitForTimeout(200);

      const filePath = path.join(EVIDENCE_DIR, '04_indian_individual_checkout.png');
      await page.screenshot({ path: filePath, fullPage: true });
      captured.push('04_indian_individual_checkout.png');
      await context.close();
    }

    // =======================================================================
    // 05: Indian Business Checkout (Stage B, B2B expanded)
    // =======================================================================
    console.log('Capturing 05_indian_business_checkout.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openPricingModal(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      const getPlusBtn = page.locator('button:has-text("Get Plus"), button:has-text("Select Plus")').first();
      await getPlusBtn.click();
      await page.waitForTimeout(400);

      // Select UPI AutoPay & state
      const upiBtn = page.locator('button:has-text("UPI AutoPay")');
      if (await upiBtn.isVisible()) {
        await upiBtn.click();
        await page.waitForTimeout(300);
      }
      await page.locator('#cashfree-phone-input').fill('9876543210');
      await page.locator('#gst-billing-state').selectOption('09');

      // Expand B2B tax details
      const b2bToggle = page.locator('button:has-text("Purchasing for a business?")');
      if (await b2bToggle.isVisible()) {
        await b2bToggle.click();
        await page.waitForTimeout(300);
      }

      // Fill business details
      const businessName = page.locator('#gst-b2b-name');
      if (await businessName.isVisible()) {
        await businessName.fill('Acme Technologies India Pvt Ltd');
      }
      const gstinInput = page.locator('#gst-b2b-gstin');
      if (await gstinInput.isVisible()) {
        await gstinInput.fill('09AABCT1332L1ZV');
      }
      await page.waitForTimeout(200);

      const filePath = path.join(EVIDENCE_DIR, '05_indian_business_checkout.png');
      await page.screenshot({ path: filePath, fullPage: true });
      captured.push('05_indian_business_checkout.png');
      await context.close();
    }

    // =======================================================================
    // 06: International Individual Checkout (Stage B, USD)
    // =======================================================================
    console.log('Capturing 06_international_individual_checkout.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openPricingModal(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      const getPlusBtn = page.locator('button:has-text("Get Plus"), button:has-text("Select Plus")').first();
      await getPlusBtn.click();
      await page.waitForTimeout(400);

      // Change Country to United States (US)
      const countrySelect = page.locator('#pricing-billing-country');
      await countrySelect.selectOption('US');
      await page.waitForTimeout(400);

      const filePath = path.join(EVIDENCE_DIR, '06_international_individual_checkout.png');
      await page.screenshot({ path: filePath, fullPage: true });
      captured.push('06_international_individual_checkout.png');
      await context.close();
    }

    // =======================================================================
    // 07: International Business Checkout (Stage B, UK VAT)
    // =======================================================================
    console.log('Capturing 07_international_business_checkout.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openPricingModal(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      const getPlusBtn = page.locator('button:has-text("Get Plus"), button:has-text("Select Plus")').first();
      await getPlusBtn.click();
      await page.waitForTimeout(400);

      // Change Country to United Kingdom (GB)
      const countrySelect = page.locator('#pricing-billing-country');
      await countrySelect.selectOption('GB');
      await page.waitForTimeout(400);

      // Expand B2B tax details
      const b2bToggle = page.locator('button:has-text("Purchasing for a business?")');
      if (await b2bToggle.isVisible()) {
        await b2bToggle.click();
        await page.waitForTimeout(300);
      }

      const businessName = page.locator('#global-b2b-name');
      if (await businessName.isVisible()) {
        await businessName.fill('Global AI Labs Ltd (London)');
      }
      const taxIdInput = page.locator('#global-b2b-taxid');
      if (await taxIdInput.isVisible()) {
        await taxIdInput.fill('GB123456789');
      }
      await page.waitForTimeout(200);

      const filePath = path.join(EVIDENCE_DIR, '07_international_business_checkout.png');
      await page.screenshot({ path: filePath, fullPage: true });
      captured.push('07_international_business_checkout.png');
      await context.close();
    }

    // =======================================================================
    // Configure Test Server State for Active Plus Subscription & Invoices
    // =======================================================================
    serverState.authUser = {
      id: 'usr_mock_1',
      name: 'Alex Morgan',
      email: 'alex@example.com',
      emailVerified: true
    };
    serverState.activeSubscription = {
      id: 'sub_live_mock_plus_1',
      planId: 'plus',
      status: 'active',
      currency: 'INR',
      amount: 942.82,
      interval: 'month',
      currentPeriodStart: new Date(Date.now() - 15 * 86400000).toISOString(),
      currentPeriodEnd: new Date(Date.now() + 15 * 86400000).toISOString(),
      cancelAtPeriodEnd: false,
      gateway: 'cashfree'
    };
    serverState.paymentMethods = [
      {
        id: 'pm_cf_upi_1',
        type: 'upi_autopay',
        gateway: 'cashfree',
        vpa: 'user@okhdfcbank',
        isDefault: true,
        addedAt: '2026-11-01T00:00:00Z'
      },
      {
        id: 'pm_rzp_card_1',
        type: 'card',
        gateway: 'razorpay',
        last4: '4242',
        network: 'visa',
        isDefault: false,
        addedAt: '2026-10-15T00:00:00Z'
      }
    ];
    serverState.billingProfile = {
      country: 'IN',
      accountType: 'individual',
      stateCode: '09',
      stateName: 'Uttar Pradesh',
      isB2b: false
    };
    serverState.invoices = [
      {
        invoiceNumber: 'INV-2026-0004',
        status: 'paid',
        date: '2026-11-15',
        plan: 'AIRA Plus (Monthly)',
        currency: 'INR',
        totalAmount: 942.82,
        gstAmount: 143.82,
        isSandbox: false,
        paymentMethod: 'UPI AutoPay (Cashfree)'
      },
      {
        invoiceNumber: 'INV-2026-0005',
        status: 'paid',
        date: '2026-11-20',
        plan: 'AIRA Plus (Monthly)',
        currency: 'USD',
        totalAmount: 7.99,
        gstAmount: 0.0,
        isSandbox: false,
        paymentMethod: 'Card (Stripe / Razorpay)'
      }
    ];

    // Helper to open Settings Modal Plan Tab
    async function openSettingsPlanTab(page: Page) {
      await page.addInitScript(() => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: {
            id: 'usr_mock_1',
            name: 'Alex Morgan',
            email: 'alex@example.com'
          }
        }));
      });
      await page.goto(`${testServerUrl}/?tab=plan`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1000);

      // If settings modal didn't open via URL param, open via UI triggers
      const settingsTitle = page.locator('#aira-settings-title');
      if (!await settingsTitle.isVisible()) {
        const openSidebarBtn = page.locator('button[aria-label="Open sidebar navigation"]');
        if (await openSidebarBtn.isVisible()) {
          await openSidebarBtn.click();
          await page.waitForTimeout(300);
        }
        const settingsBtn = page.locator('button[aria-label="Open settings"], button:has-text("Settings")').first();
        if (await settingsBtn.isVisible()) {
          await settingsBtn.click();
          await page.waitForTimeout(400);
        }
        const planTab = page.locator('button[data-testid="settings-tab-plan"]');
        if (await planTab.isVisible()) {
          await planTab.click();
          await page.waitForTimeout(400);
        }
      }

      const planHeading = page.locator('h3:has-text("AIRA Plus")');
      await planHeading.waitFor({ state: 'visible', timeout: 12000 });
      await page.waitForTimeout(400);
    }

    // =======================================================================
    // 08: Subscription Management (Active Plan card, no Live Billing Active)
    // =======================================================================
    console.log('Capturing 08_subscription_management.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openSettingsPlanTab(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      const filePath = path.join(EVIDENCE_DIR, '08_subscription_management.png');
      await page.screenshot({ path: filePath, fullPage: true });
      captured.push('08_subscription_management.png');
      await context.close();
    }

    // =======================================================================
    // 09: Payment Method Management
    // =======================================================================
    console.log('Capturing 09_payment_methods.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openSettingsPlanTab(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      // Scroll to Saved Payment Methods
      const pmSection = page.locator('h4:has-text("Saved Payment Methods"), h4:has-text("Payment methods")').first();
      if (await pmSection.isVisible()) {
        await pmSection.scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(300);

      const filePath = path.join(EVIDENCE_DIR, '09_payment_methods.png');
      await page.screenshot({ path: filePath, fullPage: false });
      captured.push('09_payment_methods.png');
      await context.close();
    }

    // =======================================================================
    // 10: Collapsed Billing Information
    // =======================================================================
    console.log('Capturing 10_billing_information_collapsed.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openSettingsPlanTab(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      // Scroll to Billing information summary
      const editBtn = page.locator('button:has-text("Edit billing information")');
      if (await editBtn.isVisible()) {
        await editBtn.scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(300);

      const filePath = path.join(EVIDENCE_DIR, '10_billing_information_collapsed.png');
      await page.screenshot({ path: filePath, fullPage: false });
      captured.push('10_billing_information_collapsed.png');
      await context.close();
    }

    // =======================================================================
    // 11: Expanded Billing Information (with independent save notice)
    // =======================================================================
    console.log('Capturing 11_billing_information_expanded.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openSettingsPlanTab(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      const editBtn = page.locator('button:has-text("Edit billing information")');
      if (await editBtn.isVisible()) {
        await editBtn.scrollIntoViewIfNeeded();
        await editBtn.click();
        await page.waitForTimeout(400);
      }

      const saveBtn = page.locator('button:has-text("Save billing information")');
      if (await saveBtn.isVisible()) {
        await saveBtn.scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(300);

      const filePath = path.join(EVIDENCE_DIR, '11_billing_information_expanded.png');
      await page.screenshot({ path: filePath, fullPage: false });
      captured.push('11_billing_information_expanded.png');
      await context.close();
    }

    // =======================================================================
    // 12: Billing History (Invoices, Print invoice, Zero-rated export LUT)
    // =======================================================================
    console.log('Capturing 12_billing_history.png...');
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await openSettingsPlanTab(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));

      const historyHeading = page.locator('h4:has-text("Billing history")');
      if (await historyHeading.isVisible()) {
        await historyHeading.scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(300);

      const filePath = path.join(EVIDENCE_DIR, '12_billing_history.png');
      await page.screenshot({ path: filePath, fullPage: false });
      captured.push('12_billing_history.png');
      await context.close();
    }

    // =======================================================================
    // 13: Mobile Subscription and Billing Management (390x844)
    // =======================================================================
    console.log('Capturing 13_mobile_subscription_management.png...');
    {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true
      });
      const page = await context.newPage();
      await openSettingsPlanTab(page);
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
      await page.waitForTimeout(300);

      const filePath = path.join(EVIDENCE_DIR, '13_mobile_subscription_management.png');
      await page.screenshot({ path: filePath, fullPage: false });
      captured.push('13_mobile_subscription_management.png');
      await context.close();
    }

    console.log(`\nSuccessfully captured all ${captured.length} screenshots:`);
    captured.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));

  } finally {
    await browser.close();
    serverResult.server.close();
    console.log('Browser closed and test server stopped.');
  }
}

run().catch(err => {
  console.error('Fatal error during evidence capture:', err);
  process.exit(1);
});
