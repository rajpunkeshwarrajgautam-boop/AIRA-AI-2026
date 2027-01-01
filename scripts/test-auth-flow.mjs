import { chromium } from 'playwright';

const BASE = 'https://staging.virexaaiventures.com';

async function run() {
  const browser = await chromium.launch({ headless: true });

  try {
    let page = await browser.newPage();

    // Navigate to staging
    console.log('Navigating...');
    await page.goto(BASE, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('body', { state: 'visible', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2000);

    // Click the "Sign in" button (Button[8] from previous investigation)
    console.log('\n=== CLICKING SIGN IN ===');
    const signInBtn = page.getByRole('button', { name: /sign.?in.*persistent/i }).first();

    if (!await signInBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      // Fallback: find by aria-label or text content
      const altSignIn = page.locator('*').filter({ hasText: 'Sign in' }).locator('button, a').first();
      if (await altSignIn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await altSignIn.click();
        console.log('Clicked alternative sign-in element');
      } else {
        // Try clicking the Guest Workspace button directly
        const guestBtn = page.getByRole('button', { name: /guest workspace/i }).first();
        if (await guestBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
          await guestBtn.click();
          console.log('Clicked Guest Workspace button');
        } else {
          // Last resort: click by aria-label from previous investigation
          const fallback = page.locator('*').filter({ hasText: 'Sign in' }).first();
          if (await fallback.isVisible({ timeout: 3000 }).catch(() => false)) {
            await fallback.click();
            console.log('Clicked fallback element');
          } else {
            throw new Error('Could not find sign-in button');
          }
        }
      }
    } else {
      await signInBtn.click();
      console.log('Clicked Sign in button');
    }

    // Wait for any auth dialog to appear
    await page.waitForTimeout(2000);

    // Check what appeared after clicking sign-in
    const bodyText = await page.locator('body').textContent();
    console.log(`\nBody text after click (first 3000 chars):\n${bodyText.substring(0, 3000)}`);

    // Look for auth-related elements that appeared
    console.log('\n=== POST-CLICK ELEMENTS ===');

    const allButtons = await page.locator('button').all();
    let foundAuthElements = false;
    for (let i = 0; i < Math.min(allButtons.length, 50); i++) {
      const text = await allButtons[i].textContent().catch(() => '');
      const ariaLabel = await allButtons[i].getAttribute('aria-label').catch(() => '');
      if (/google|github|oauth|otp|email|password|login/i.test((text + ' ' + (ariaLabel || '')).toLowerCase())) {
        console.log(`  Button: text="${(text||'').trim().substring(0,60)}" aria-label="${ariaLabel}"`);
        foundAuthElements = true;
      }
    }

    if (!foundAuthElements) {
      // Check for links with auth-related hrefs
      const allLinks = await page.locator('a[href]').all();
      for (let i = 0; i < Math.min(allLinks.length, 30); i++) {
        const text = await allLinks[i].textContent().catch(() => '');
        const href = await allLinks[i].getAttribute('href').catch(() => '');
        if (/google|github|oauth|otp|login/i.test((text + ' ' + (href || '')).toLowerCase())) {
          console.log(`  Link: text="${(text||'').trim().substring(0,60)}" href="${href}"`);
          foundAuthElements = true;
        }
      }
    }

    // Check for any dialog/modal that appeared
    const dialogs = await page.locator('[role="dialog"], [role="menu"], [role="listbox"]').all();
    console.log(`\nDialogs/menus after click: ${dialogs.length}`);
    for (let i = 0; i < Math.min(dialogs.length, 5); i++) {
      const role = await dialogs[i].getAttribute('role').catch(() => '');
      const text = await dialogs[i].textContent().catch(() => '');
      console.log(`  Dialog[${i}] (${role}): ${(text||'').trim().substring(0,200)}`);
    }

    // Check for any new inputs (email/password fields)
    const inputs = await page.locator('input[type="email"], input[type="password"]').all();
    console.log(`\nAuth inputs found: ${inputs.length}`);
    for (let i = 0; i < Math.min(inputs.length, 10); i++) {
      const type = await inputs[i].getAttribute('type');
      const placeholder = await inputs[i].getAttribute('placeholder').catch(() => '');
      console.log(`  Input[${i}]: type="${type}" placeholder="${(placeholder||'').substring(0,60)}"`);
    }

    // Screenshot the auth dialog/state
    await page.screenshot({ path: 'D:/AIRA-DEPENDENCY-CERT/test-results/auth-dialog.png', fullPage: true });
    console.log('\nAuth dialog screenshot saved');

    // Check for Google OAuth button specifically
    const googleBtn = page.getByRole('button', { name: /google/i }).first();
    if (await googleBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      console.log('\nGoogle OAuth button found!');

      // Get its href/action info
      const parentDiv = await googleBtn.evaluate(el => el.parentElement?.tagName);
      const outerHTML = await googleBtn.evaluate(el => el.outerHTML.substring(0, 300));
      console.log(`Parent: ${parentDiv}`);
      console.log(`Outer HTML: ${outerHTML}`);
    } else {
      // Check for Google icon/image buttons
      const googleImg = page.locator('img[alt*="google"], img[src*="google"]').first();
      if (await googleImg.isVisible({ timeout: 3000 }).catch(() => false)) {
        console.log('\nGoogle OAuth image button found!');
      } else {
        // Check for any social login buttons by class name
        const socialBtns = await page.locator('button[class*="google"], a[class*="google"]').all();
        console.log(`\nGoogle elements via class: ${socialBtns.length}`);

        // Broader search - look at all button classes
        const allBtnClasses = [];
        for (const btn of await page.locator('button').all()) {
          const cls = await btn.getAttribute('class').catch(() => '');
          if (cls) allBtnClasses.push(cls.substring(0, 100));
        }
        console.log(`All button classes: ${JSON.stringify(allBtnClasses.slice(0, 20))}`);
      }
    }

    // Check for GitHub OAuth similarly
    const githubBtn = page.getByRole('button', { name: /github/i }).first();
    if (await githubBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      console.log('\nGitHub OAuth button found!');
    } else {
      const ghImg = page.locator('img[alt*="github"], img[src*="github"]').first();
      if (await ghImg.isVisible({ timeout: 3000 }).catch(() => false)) {
        console.log('\nGitHub OAuth image button found!');
      } else {
        const ghBtns = await page.locator('button[class*="github"], a[class*="github"]').all();
        console.log(`\nGitHub elements via class: ${ghBtns.length}`);
      }
    }

    // Check for OTP option
    const otpLink = page.getByRole('link', { name: /otp/i }).first();
    if (await otpLink.isVisible({ timeout: 3000 }).catch(() => false)) {
      console.log('\nOTP link found!');
    } else {
      // Check for OTP in button text or aria-label
      const allBtns = await page.locator('button').all();
      for (const btn of allBtns) {
        const text = await btn.textContent().catch(() => '');
        const ariaLabel = await btn.getAttribute('aria-label').catch(() => '');
        if (/otp/i.test((text + ' ' + (ariaLabel || '')).toLowerCase())) {
          console.log(`OTP found in button: "${(text||'').trim()}"`);
          break;
        }
      }
    }

  } finally {
    await browser.close();
  }
}

run().catch(err => {
  console.error('Auth flow test failed:', err.message);
  process.exit(1);
});
