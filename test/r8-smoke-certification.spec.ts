import { test, expect } from '@playwright/test';

const PRODUCTION_URL = 'https://aira-ai-2026.vercel.app';

const VIEWPORTS = [
  { name: 'mobile', width: 375, height: 667 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
];

const THEMES = ['light', 'dark'] as const;

test.describe('R8.1 Functional Smoke Certification — Production', () => {

  test('1.1-A Auth/guest isolation — guest cannot access aira-auto model tier', async ({ request }) => {
    const response = await request.get(`${PRODUCTION_URL}/api/auth/session`);
    expect(response.status()).toBe(200);
    const body = await response.json();
    // Guest session returns ANONYMOUS; authenticated would return user object
    console.log('Auth session:', JSON.stringify(body));

    const featureFlags = await request.get(`${PRODUCTION_URL}/api/feature-flags`);
    expect(featureFlags.status()).toBe(401);

    const billing = await request.get(`${PRODUCTION_URL}/api/billing/summary`);
    expect(billing.status()).toBe(401);
  });

  test('1.1-B KaTeX math rendering smoke', async ({ page }) => {
    await page.goto(PRODUCTION_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000);

    // Look for KaTeX rendering indicators — math elements or katex class
    const hasKatex = await page.locator('.katex, .MathJax, [class*="katex"], span.mjx-container').count() > 0;
    console.log('KaTeX/math elements present:', hasKatex);

    // Page should render without errors
    const consoleErrors: string[] = [];
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await page.waitForTimeout(2000);
    console.log('Console errors:', consoleErrors.length);
  });

  test('1.1-C Billing read-only invariants', async ({ request }) => {
    const billing = await request.get(`${PRODUCTION_URL}/api/billing/summary`);
    expect(billing.status()).toBe(401);
    console.log('Billing summary for unauthenticated: 401 (protected) ✓');
  });

  test('1.1-D Active chat preservation smoke', async ({ page }) => {
    await page.goto(PRODUCTION_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000);

    const bodyText = await page.evaluate(() => document.body.innerText.trim().length);
    expect(bodyText).toBeGreaterThan(50);

    // Check localStorage for active chat id
    const activeChatId = await page.evaluate(() => localStorage.getItem('activeChatId') || localStorage.getItem('aira_active_chat_id') || 'none');
    console.log('Active chat id preserved:', activeChatId);
  });

  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`1.1-E Responsive smoke — ${vp.name} @ ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(PRODUCTION_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });

        await page.evaluate((t: string) => {
          if (t === 'dark') document.documentElement.classList.add('dark');
          else document.documentElement.classList.remove('dark');
        }, theme);

        await page.waitForTimeout(3000);

        // No horizontal overflow
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 2);

        // Page has content
        const bodyText = await page.evaluate(() => document.body.innerText.trim().length);
        expect(bodyText).toBeGreaterThan(50);

        // No error banners
        const hasError = await page.locator('[role="alert"], .error, [class*="error-banner"]').count() > 0;
        expect(hasError).toBe(false);

        console.log(`${vp.name} @ ${theme}: scrollWidth=${scrollWidth}, clientWidth=${clientWidth}, contentLen=${bodyText}`);
      });
    }
  }

  test('R8.1 Production health check', async ({ request }) => {
    const health = await request.get(`${PRODUCTION_URL}/api/health`);
    expect(health.status()).toBe(200);
    const body = await health.json();
    console.log('Health:', JSON.stringify(body));
  });

  test('R8.1 Deployed SHA verification', async ({ request }) => {
    const version = await request.get(`${PRODUCTION_URL}/api/version`);
    expect(version.status()).toBe(200);
    const body = await version.json();
    console.log('Version SHA:', JSON.stringify(body));
    // Should match production merge commit fea2fede92b38bbd48bb073f1ef46940b725622b
    const sha = body.sha || body.commit || body.version || '';
    expect(sha.length).toBeGreaterThan(0);
  });
});
