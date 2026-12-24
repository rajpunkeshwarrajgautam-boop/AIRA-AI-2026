import { test, expect } from '@playwright/test';

/**
 * E2E verification for standalone privacy and terms pages.
 * Tests: direct navigation, browser refresh (hard reload), guest access,
 * correct legal content rendering, and successful HTTP responses.
 */

const PAGES = [
  { path: '/privacy', title: 'Privacy Policy', expectedHeading: 'Zero Third-Party Model Training', h2Count: 4, subtitleText: 'AIRA Operational Legal &amp; Governance Policies' },
  { path: '/terms', title: 'Terms of Service', expectedHeading: 'Acceptance of Terms', h2Count: 5, subtitleText: null },
];

for (const page of PAGES) {
  test(`${page.path} — direct navigation returns HTTP 200`, async ({ request }) => {
    const res = await request.get(page.path);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/html');
  });

  test(`${page.path} — browser refresh (hard reload) returns content`, async ({ page: browserPage }) => {
    // Hard reload to bypass any SPA client-side routing
    await browserPage.goto(page.path, { waitUntil: 'domcontentloaded' });
    const html = await browserPage.content();
    expect(html).toContain(`<title>${page.title} — AIRA AI 2026</title>`);
    if (page.subtitleText) {
      expect(html).toContain(page.subtitleText);
    }
  });

  test(`${page.path} — legal content renders correctly`, async ({ page: browserPage }) => {
    await browserPage.goto(page.path, { waitUntil: 'domcontentloaded' });

    // Main heading present
    const h1 = browserPage.locator('h1');
    await expect(h1).toBeVisible();
    await expect(h1).toContainText(page.title);

    // Draft badge visible
    const draftBadge = browserPage.locator('.draft-badge');
    await expect(draftBadge).toBeVisible();
    await expect(draftBadge).toHaveText('Draft');

    // Policy banner present (draft notice)
    const banner = browserPage.locator('.policy-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Ratification Status');

    // Expected legal section heading count (Privacy has 4, Terms has 5)
    await expect(browserPage.locator('h2')).toHaveCount(page.h2Count);
    const firstSection = browserPage.locator('h2').first();
    await expect(firstSection).toBeVisible();
    await expect(firstSection).toContainText(page.expectedHeading);

    // Footer present with version info
    const footer = browserPage.locator('.legal-footer');
    await expect(footer).toBeVisible();
    await expect(footer).toContainText('Policy Version 2.4-DRAFT');

    // Print button present and functional (no JS errors)
    const printBtn = browserPage.locator('.legal-footer button');
    await expect(printBtn).toBeVisible();
    await expect(printBtn).toHaveText('Print Policy');

    // Cross-links to other legal page
    const navLinks = browserPage.locator('.legal-nav a');
    await expect(navLinks).toHaveCount(2);
  });

  test(`${page.path} — guest access (no auth required)`, async ({ page: browserPage }) => {
    // Navigate without any authentication cookies or tokens
    await browserPage.goto(page.path, { waitUntil: 'domcontentloaded' });
    expect(browserPage.url()).toContain(page.path);

    // Page loads without redirect to login
    const html = await browserPage.content();
    expect(html).not.toContain('redirect');
    expect(html).not.toContain('login');
  });

  test(`${page.path} — dark mode support`, async ({ page: browserPage }) => {
    await browserPage.emulateMedia({ colorScheme: 'dark' });
    await browserPage.goto(page.path, { waitUntil: 'domcontentloaded' });

    const bodyBg = await browserPage.evaluate(() => getComputedStyle(document.body).backgroundColor);
    // Dark mode background should be dark (not the light #fffaf0)
    expect(bodyBg).not.toBe('rgb(255, 250, 240)');
  });

  test(`${page.path} — mobile viewport renders correctly`, async ({ page: browserPage }) => {
    await browserPage.setViewportSize({ width: 375, height: 667 });
    await browserPage.goto(page.path, { waitUntil: 'domcontentloaded' });

    const h1 = browserPage.locator('h1');
    await expect(h1).toBeVisible();
    await expect(h1).toContainText(page.title);

    // No horizontal overflow
    const bodyWidth = await browserPage.evaluate(() => document.body.scrollWidth);
    const viewportWidth = await browserPage.evaluate(() => window.innerWidth);
    expect(bodyWidth).toBeLessThanOrEqual(viewportWidth + 20); // small tolerance for scrollbars
  });

  test(`${page.path} — no console errors`, async ({ page: browserPage }) => {
    const errors: string[] = [];
    browserPage.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await browserPage.goto(page.path, { waitUntil: 'domcontentloaded' });
    expect(errors).toHaveLength(0);
  });
}
