import { chromium } from 'playwright';

const BASE = 'https://staging.virexaaiventures.com';

async function run() {
  const browser = await chromium.launch({ headless: true });

  try {
    let page = await browser.newPage();

    // Test 1: Direct auth URL check
    console.log('=== TEST 1: Auth route discovery ===');
    for (const path of ['/login', '/auth', '/signin', '/signup']) {
      const resp = await page.evaluate(async (url) => {
        try {
          const r = await fetch(url, { method: 'HEAD' });
          return { status: r.status, url: r.url };
        } catch(e) {
          return { error: e.message };
        }
      }, BASE + path);
      console.log(`  ${path}:`, JSON.stringify(resp));
    }

    // Test 2: Auth via URL param (auth_error)
    console.log('\n=== TEST 2: auth_error URL trigger ===');
    await page.goto(BASE + '?auth_error=1', { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('body', { state: 'visible', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2000);

    // Check if AuthModal opened (look for dialog with auth content)
    const authDialog = page.locator('[role="dialog"]').first();
    if (await authDialog.isVisible({ timeout: 3000 }).catch(() => false)) {
      console.log('AuthModal opened via auth_error URL param!');
      const dialogText = await authDialog.textContent().catch(() => '');
      console.log(`Dialog text (first 500): ${(dialogText||'').substring(0, 500)}`);

      // Check for Google/GitHub buttons in the modal
      const googleBtn = page.getByRole('button', { name: /google/i }).first();
      if (await googleBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        console.log('Google OAuth button found in AuthModal!');

        // Get the outer HTML of Google button for evidence
        const btnHTML = await googleBtn.evaluate(el => el.outerHTML.substring(0, 400));
        console.log(`Google btn: ${btnHTML}`);
      }

      const githubBtn = page.getByRole('button', { name: /github/i }).first();
      if (await githubBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        console.log('GitHub OAuth button found in AuthModal!');
      }

      // Check for OTP option
      const otpToggle = page.locator('*').filter({ hasText: /otp/i });
      if (await otpToggle.count() > 0) {
        console.log(`OTP-related elements found: ${await otpToggle.count()}`);
      }

      await page.screenshot({ path: 'D:/AIRA-DEPENDENCY-CERT/test-results/auth-modal-opened.png', fullPage: true });
    } else {
      console.log('AuthModal NOT opened by auth_error param');
      const bodyText = await page.locator('body').textContent();
      console.log(`Body text (first 500): ${(bodyText||'').substring(0, 500)}`);
    }

    // Test 3: Guest chat - send a message and verify response area
    console.log('\n=== TEST 3: Guest Chat ===');
    await page.goto(BASE, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('body', { state: 'visible', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2000);

    // Find the chat textarea and fill it
    const chatTextarea = page.locator('textarea').first();
    if (await chatTextarea.isVisible({ timeout: 3000 }).catch(() => false)) {
      console.log('Chat textarea found');

      // Get placeholder text and inspect textarea layout
      const parentClass = await chatTextarea.evaluate(el => el.parentElement?.className || '');
      console.log(`Textarea parent class (first 200): ${parentClass.substring(0, 200)}`);
    }

    // Test 4: Model selector - click to see available models
    console.log('\n=== TEST 4: Model Selector ===');
    const modelBtn = page.getByRole('button', { name: /aira auto|selected model/i }).first();
    if (await modelBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await modelBtn.click();
      await page.waitForTimeout(1500);

      // Check for dropdown with model options
      const dropdown = page.locator('[role="listbox"], [role="menu"]').first();
      if (await dropdown.isVisible({ timeout: 3000 }).catch(() => false)) {
        console.log('Model selector dropdown opened!');
        const menuText = await dropdown.textContent().catch(() => '');
        console.log(`Menu content (first 500): ${(menuText||'').substring(0, 500)}`);

        // Check for model options in the dropdown
        const modelOptions = page.locator('[role="option"]').all();
        if (await modelOptions.length > 0) {
          console.log(`Model options found: ${modelOptions.length}`);
          for (let i = 0; i < Math.min(modelOptions.length, 10); i++) {
            const optText = await modelOptions[i].textContent().catch(() => '');
            console.log(`  Option[${i}]: ${(optText||'').trim()}`);
          }
        }

        // Screenshot the dropdown
        await page.screenshot({ path: 'D:/AIRA-DEPENDENCY-CERT/test-results/model-selector.png', fullPage: true });
      } else {
        console.log('No model selector dropdown found');
      }
    } else {
      console.log('Model selector button not found by role');

      // Try finding it by text content
      const allBtns = await page.locator('button').all();
      for (const btn of allBtns) {
        const text = await btn.textContent().catch(() => '');
        if (/aira auto|model/i.test((text||'').toLowerCase())) {
          console.log(`Found model button: "${(text||'').trim()}"`);
          break;
        }
      }
    }

    // Test 5: Agent workspace / Research mode buttons
    console.log('\n=== TEST 5: Capability Buttons ===');
    const researchBtn = page.getByRole('button', { name: 'Research' }).first();
    if (await researchBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await researchBtn.click();
      await page.waitForTimeout(1000);

      // Check for any changes in the UI
      const bodyText = await page.locator('body').textContent();
      console.log(`After Research click - body text (first 300): ${(bodyText||'').substring(0, 300)}`);

      // Go back to default view
      await page.goto(BASE, { waitUntil: 'load', timeout: 15000 });
      await page.waitForSelector('body', { state: 'visible', timeout: 10000 }).catch(() => {});
    } else {
      console.log('Research button not found');
    }

    // Test 6: Check for any visible version/build info in the DOM
    console.log('\n=== TEST 6: Version/Build Info ===');

    // Check package.json for version info in the HTML source
    const html = await page.content();
    const verMatch = html.match(/"version"\s*:\s*"([^"]+)"/);
    if (verMatch) console.log(`Version from HTML: ${verMatch[1]}`);

    // Check for any build timestamp or commit hash in the JS bundle URLs
    const jsUrls = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('script[src]')).map(s => s.src).filter(u => u.includes('/assets/'));
    });
    console.log(`JS bundles: ${jsUrls.length}`);

  } finally {
    await browser.close();
  }
}

run().catch(err => {
  console.error('Final auth test failed:', err.message);
  process.exit(1);
});
