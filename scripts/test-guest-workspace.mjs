import { chromium } from 'playwright';

const BASE = 'https://staging.virexaaiventures.com';

async function run() {
  const browser = await chromium.launch({ headless: true });

  try {
    let page = await browser.newPage();

    console.log('Navigating...');
    await page.goto(BASE, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('body', { state: 'visible', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2000);

    // Click "Guest Workspace" button to open workspace switcher
    console.log('\n=== CLICKING GUEST WORKSPACE ===');
    const guestBtn = page.getByRole('button', { name: /guest workspace/i }).first();

    if (await guestBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await guestBtn.click();
      console.log('Clicked Guest Workspace button');
    } else {
      // Try by text content
      const alt = page.locator('*').filter({ hasText: 'Guest Workspace' }).locator('button, [role="button"]').first();
      if (await alt.isVisible({ timeout: 3000 }).catch(() => false)) {
        await alt.click();
        console.log('Clicked alternative Guest Workspace element');
      } else {
        throw new Error('Could not find Guest Workspace button');
      }
    }

    // Wait for dropdown/menu to appear
    await page.waitForTimeout(2000);

    const bodyText = await page.locator('body').textContent();
    console.log(`\nBody text after click (first 3000 chars):\n${bodyText.substring(0, 3000)}`);

    // Check for new elements
    console.log('\n=== POST-CLICK ELEMENTS ===');

    const allButtons = await page.locator('button').all();
    let foundSignIn = false;
    for (let i = 0; i < Math.min(allButtons.length, 60); i++) {
      const text = await allButtons[i].textContent().catch(() => '');
      const ariaLabel = await allButtons[i].getAttribute('aria-label').catch(() => '');
      if (/sign.?in|google|github|otp/i.test((text + ' ' + (ariaLabel || '')).toLowerCase())) {
        console.log(`  Button: text="${(text||'').trim().substring(0,60)}" aria-label="${ariaLabel}"`);
        foundSignIn = true;
      }
    }

    if (!foundSignIn) {
      // Check for links with auth-related content
      const allLinks = await page.locator('a[href]').all();
      for (let i = 0; i < Math.min(allLinks.length, 30); i++) {
        const text = await allLinks[i].textContent().catch(() => '');
        const href = await allLinks[i].getAttribute('href').catch(() => '');
        if (/sign.?in|google|github|otp/i.test((text + ' ' + (href || '')).toLowerCase())) {
          console.log(`  Link: text="${(text||'').trim().substring(0,60)}" href="${href}"`);
          foundSignIn = true;
        }
      }
    }

    // Check for any dropdown/menu that appeared
    const menus = await page.locator('[role="menu"], [role="listbox"], [role="dialog"]').all();
    console.log(`\nMenus/dialogs: ${menus.length}`);
    for (let i = 0; i < Math.min(menus.length, 5); i++) {
      const role = await menus[i].getAttribute('role').catch(() => '');
      const text = await menus[i].textContent().catch(() => '');
      console.log(`  Menu[${i}] (${role}): ${(text||'').trim().substring(0,200)}`);
    }

    // Check for any new inputs (email/password fields in auth form)
    const emailInputs = await page.locator('input[type="email"]').all();
    const passInputs = await page.locator('input[type="password"]').all();
    console.log(`\nEmail inputs: ${emailInputs.length}, Password inputs: ${passInputs.length}`);

    // Screenshot the workspace switcher
    await page.screenshot({ path: 'D:/AIRA-DEPENDENCY-CERT/test-results/workspace-switcher.png', fullPage: true });
    console.log('\nWorkspace switcher screenshot saved');

  } finally {
    await browser.close();
  }
}

run().catch(err => {
  console.error('Guest workspace test failed:', err.message);
  process.exit(1);
});
