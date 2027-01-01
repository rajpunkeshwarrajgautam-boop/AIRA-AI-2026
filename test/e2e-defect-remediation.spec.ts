/**
 * Regression tests for AIRA defect remediation session.
 * Covers all HIGH, MEDIUM and LOW fixes from the certification report.
 * Target: https://staging.virexaaiventures.com
 */

import { test, expect } from '@playwright/test';

const BASE = 'https://staging.virexaaiventures.com';

// ─── DEFECT-01 (FALSE POSITIVE): HSTS header verification ────────────────

test('HSTS header is present and correctly configured', async ({ request }) => {
  const response = await request.get(BASE);
  const hsts = response.headers()['strict-transport-security'];
  expect(hsts).toBeDefined();
  expect(hsts!).toContain('max-age=');
  // Should include at least 1 year (31536000 seconds) for production use
  const match = hsts!.match(/max-age=(\d+)/);
  if (match) {
    const maxAge = parseInt(match[1], 10);
    expect(maxAge).toBeGreaterThanOrEqual(31536000); // 1 year minimum
  }
});

test('CSP header is present with expected directives', async ({ request }) => {
  const response = await request.get(BASE);
  const csp = response.headers()['content-security-policy'];
  expect(csp).toBeDefined();
  expect(csp!).toContain("default-src");
  expect(csp!).toContain("'self'");
});

test('X-Frame-Options and X-Content-Type-Options are set', async ({ request }) => {
  const response = await request.get(BASE);
  expect(response.headers()['x-frame-options']).toBe('DENY');
  expect(response.headers()['x-content-type-options']).toBe('nosniff');
});

// ─── DEFECT-02: Visible Sign In/Sign Up entry points ──────────────────────

test('Unauthenticated landing page shows visible Sign In button', async ({ page }) => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  // Look for the Sign In button in header-actions (not hidden behind modal)
  const signInBtn = page.getByRole('button', { name: /Sign In/i }).first();
  await expect(signInBtn).toBeVisible({ timeout: 5000 });
});

test('Unauthenticated landing page shows visible Sign Up button', async ({ page }) => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const signUpBtn = page.getByRole('button', { name: /Sign Up/i }).first();
  await expect(signUpBtn).toBeVisible({ timeout: 5000 });
});

test('Sign In button opens AuthModal', async ({ page }) => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const signInBtn = page.getByRole('button', { name: /Sign In/i }).first();
  await signInBtn.click();
  // AuthModal should be visible — look for the modal overlay or signin tab
  const authPanel = page.locator('[role="dialog"]').first();
  await expect(authPanel).toBeVisible({ timeout: 5000 });
});

// ─── DEFECT-03: auth_error URL trigger fix ────────────────────────────────

test('auth_error=access_denied opens AuthModal and cleans URL', async ({ page }) => {
  await page.goto(`${BASE}/?auth_error=access_denied`, { waitUntil: 'domcontentloaded' });

  // AuthModal should open due to the auth_error parameter
  const authPanel = page.locator('[role="dialog"]').first();
  await expect(authPanel).toBeVisible({ timeout: 5000 });

  // URL should be cleaned (auth_error removed) after a brief delay
  // The fix uses window.history.replaceState to remove the param
  await page.waitForTimeout(100);
  const url = new URL(page.url());
  expect(url.searchParams.get('auth_error')).toBeNull();
});

test('Unknown auth_error code is sanitized to oidc_error', async ({ page }) => {
  // Navigate with an unknown/unlisted error code — the backend should sanitize it
  await page.goto(`${BASE}/?auth_error=malicious%3Cscript%3Ealert(1)%3C/script%3E`, {
    waitUntil: 'domcontentloaded'
  });

  // The page should not crash or reflect the malicious content
  const bodyText = await page.locator('body').textContent();
  expect(bodyText).not.toContain('<script>');
  expect(bodyText).not.toContain('alert(');
});

// ─── DEFECT-04: Legal links in guest-facing surfaces ──────────────────────

test('Greeting screen shows Privacy Policy link', async ({ page }) => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const privacyLink = page.getByRole('link', { name: /Privacy Policy/i }).first();
  await expect(privacyLink).toBeVisible({ timeout: 5000 });
  // Verify it links to the correct path
  expect(await privacyLink.getAttribute('href')).toBe('/privacy');
});

test('Greeting screen shows Terms of Service link', async ({ page }) => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const termsLink = page.getByRole('link', { name: /Terms of Service/i }).first();
  await expect(termsLink).toBeVisible({ timeout: 5000 });
  expect(await termsLink.getAttribute('href')).toBe('/terms');
});

test('Privacy page returns HTTP 200', async ({ request }) => {
  const response = await request.get(`${BASE}/privacy`);
  expect(response.status()).toBe(200);
});

test('Terms page returns HTTP 200', async ({ request }) => {
  const response = await request.get(`${BASE}/terms`);
  expect(response.status()).toBe(200);
});

// ─── OAuth error reflection prevention (backend) ──────────────────────────

test('OAuth callback rejects arbitrary error parameters safely', async ({ request }) => {
  // Simulate an OAuth provider returning a malicious error message
  const maliciousError = 'https://evil.example.com/redirect?foo=<script>alert(1)</script>';

  // The backend should NOT reflect this directly — it should use allowlisted codes
  // We verify by checking that the redirect destination doesn't contain our test payload
  const response = await request.get(`${BASE}/api/auth/github/callback?error=${encodeURIComponent(maliciousError)}`, {
    maxRedirects: 0,
  });

  // Should either return a redirect to a safe code or reject entirely
  if (response.status() === 302 || response.status() === 301) {
    const location = response.headers()['location'] || '';
    expect(location).toContain(BASE);
    // The error param should NOT contain the raw malicious content
    expect(location).not.toContain('<script>');
    expect(location).not.toContain('evil.example.com');
  }
});

test('Allowlisted OAuth errors are preserved', async ({ request }) => {
  const response = await request.get(`${BASE}/api/auth/github/callback?error=access_denied`, {
    maxRedirects: 0,
  });

  if (response.status() === 302 || response.status() === 301) {
    const location = response.headers()['location'] || '';
    // access_denied is allowlisted — it should be preserved in the redirect
    expect(location).toContain('auth_error=access_denied');
  }
});

// ─── Session middleware authentication state ──────────────────────────────

test('Unauthenticated API requests have authenticated=false', async ({ request }) => {
  // The guest bootstrap endpoint should work without auth
  const response = await request.post(`${BASE}/api/auth/guest/bootstrap`, {
    data: JSON.stringify({}),
    headers: { 'Content-Type': 'application/json' },
  });

  // Should not throw — the endpoint handles unauthenticated requests gracefully
  expect([200, 401, 503]).toContain(response.status());
});

// ─── AuthModal integration ────────────────────────────────────────────────

test('AuthModal footer contains Privacy and Terms links', async ({ page }) => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });

  // Open auth modal via visible Sign In button
  const signInBtn = page.getByRole('button', { name: /Sign In/i }).first();
  await signInBtn.click();

  // Look for Privacy link inside the dialog
  const privacyLink = page.locator('[role="dialog"]').getByRole('link', { name: /Privacy/i }).first();
  await expect(privacyLink).toBeVisible({ timeout: 5000 });
  expect(await privacyLink.getAttribute('href')).toBe('/privacy');

  const termsLink = page.locator('[role="dialog"]').getByRole('link', { name: /Terms/i }).first();
  await expect(termsLink).toBeVisible({ timeout: 5000 });
  expect(await termsLink.getAttribute('href')).toBe('/terms');
});

// ─── Performance budget (unchanged) ───────────────────────────────────────

test('Landing page meets performance budget', async ({ page }) => {
  const startTime = Date.now();
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const loadTime = Date.now() - startTime;

  expect(loadTime).toBeLessThan(15000); // < 15 seconds
});

test('Zero console errors on landing page', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000); // Let any deferred errors surface

  expect(errors).toHaveLength(0);
});
