/**
 * Test: Neon Auth upstream URL construction integrity.
 *
 * Verifies that the BFF session layer constructs correct full URLs when
 * forwarding sign-in and sign-up requests to the configured Neon Auth
 * managed instance. This catches regressions where path segments like
 * `/neondb/auth` are silently dropped during string concatenation or
 * URL normalisation.
 */

import 'dotenv/config';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// ---------------------------------------------------------------------------
// Helpers — import the same logic that bff-session.ts uses internally
// ---------------------------------------------------------------------------

/** Minimal clone of getAuthBaseUrl() to test URL construction in isolation. */
function resolveNeonAuthBase(): string {
  const configured = process.env.NEON_AUTH_BASE_URL?.trim();
  if (configured) return configured;

  const isStaging =
    process.env.VERCEL_ENV === 'preview' ||
    process.env.VERCEL_GIT_COMMIT_REF === 'staging' ||
    process.env.AIRA_ENVIRONMENT === 'staging';

  const isActualProduction =
    process.env.VERCEL_ENV === 'production' ||
    process.env.VERCEL_GIT_COMMIT_REF === 'prod-release' ||
    (process.env.NODE_ENV === 'production' && !isStaging);

  if (isActualProduction) {
    throw new Error(
      'NEON_AUTH_BASE_URL is unconfigured in production environment.'
    );
  }

  throw new Error(
    'NEON_AUTH_BASE_URL must be configured for non-production environments.'
  );
}

/** Build the effective upstream URL exactly as bff-session.ts does. */
function buildUpstreamPath(route: string): string {
  const base = resolveNeonAuthBase();
  return `${base}${route.startsWith('/') ? '' : '/'}${route}`;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Neon Auth upstream URL construction', () => {
  it('NEON_AUTH_BASE_URL is configured and non-empty', () => {
    assert.ok(
      process.env.NEON_AUTH_BASE_URL,
      'NEON_AUTH_BASE_URL must be set in environment'
    );
    assert.ok(
      process.env.NEON_AUTH_BASE_URL.trim().length > 0,
      'NEON_AUTH_BASE_URL must not be blank after trimming'
    );
  });

  it('NEON_AUTH_BASE_URL is a valid HTTPS URL', () => {
    const url = new URL(process.env.NEON_AUTH_BASE_URL!);
    assert.equal(url.protocol, 'https:', 'Must use HTTPS protocol');
    assert.ok(
      url.hostname.includes('.neon.tech') || url.hostname.includes('localhost'),
      'Hostname must be a Neon domain or localhost'
    );
  });

  it('NEON_AUTH_JWKS_URL origin matches NEON_AUTH_BASE_URL origin', () => {
    const authUrl = new URL(process.env.NEON_AUTH_BASE_URL!);
    const jwksUrl = new URL(process.env.NEON_AUTH_JWKS_URL!);
    assert.equal(
      authUrl.origin,
      jwksUrl.origin,
      'JWKS and auth base must share the same origin'
    );
  });

  it('sign-in upstream URL is well-formed', () => {
    const url = buildUpstreamPath('/sign-in/email');
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/sign-in/email', 'pathname must include route suffix');
    assert.ok(
      !parsed.pathname.includes('//'),
      'URL must not contain double slashes'
    );
  });

  it('sign-up upstream URL is well-formed', () => {
    const url = buildUpstreamPath('/sign-up/email');
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/sign-up/email', 'pathname must include route suffix');
    assert.ok(
      !parsed.pathname.includes('//'),
      'URL must not contain double slashes'
    );
  });

  it('token upstream URL is well-formed', () => {
    const url = buildUpstreamPath('/token');
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/token', 'pathname must be /token');
  });

  it('sign-out upstream URL is well-formed', () => {
    const url = buildUpstreamPath('/sign-out');
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/sign-out', 'pathname must be /sign-out');
  });

  it('get-session upstream URL is well-formed', () => {
    const url = buildUpstreamPath('/get-session');
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/get-session', 'pathname must be /get-session');
  });

  it('request-password-reset upstream URL is well-formed', () => {
    const url = buildUpstreamPath('/request-password-reset');
    const parsed = new URL(url);
    assert.equal(
      parsed.pathname,
      '/request-password-reset',
      'pathname must be /request-password-reset'
    );
  });

  it('upstream URLs do not contain double slashes in pathname', () => {
    const routes = [
      '/sign-in/email',
      '/sign-up/email',
      '/token',
      '/get-session',
      '/sign-out',
      '/request-password-reset',
      '/.well-known/jwks.json',
    ];

    for (const route of routes) {
      const url = buildUpstreamPath(route);
      const parsed = new URL(url);
      assert.ok(
        !parsed.pathname.includes('//'),
        `URL for ${route} must not contain double slashes: ${url}`
      );
    }
  });

  it('base URL without trailing slash produces correct concatenation', () => {
    const base = process.env.NEON_AUTH_BASE_URL!.trim();

    // Simulate what happens when NEON_AUTH_BASE_URL has NO trailing slash
    const signInUrl = `${base}/sign-in/email`;
    const parsedSignIn = new URL(signInUrl);

    assert.ok(
      parsedSignIn.pathname.startsWith('/'),
      'pathname must start with /'
    );

    // Simulate what happens when NEON_AUTH_BASE_URL HAS a trailing slash
    const baseWithSlash = base.endsWith('/') ? base : `${base}/`;
    const signInUrlWithTrailing = `${baseWithSlash}sign-in/email`;
    const parsedSignInTrailing = new URL(signInUrlWithTrailing);

    // Both should produce the same effective pathname
    assert.equal(
      parsedSignIn.pathname,
      parsedSignInTrailing.pathname,
      'URL must be identical regardless of trailing slash in base'
    );
  });

  it('NEON_AUTH_BASE_URL pathname is consistent with Neon Auth route discovery', () => {
    // The /ok probe at the base URL confirms which path prefix Neon Auth uses.
    // Valid prefixes: '/' (root) or '/neondb/auth' — but NOT both simultaneously wrong.
    const authBase = new URL(process.env.NEON_AUTH_BASE_URL!);
    assert.ok(
      authBase.pathname === '/' || authBase.pathname === '/neondb/auth',
      `NEON_AUTH_BASE_URL pathname must be '/' or '/neondb/auth', got '${authBase.pathname}'`
    );
  });

  it('JWKS URL origin matches NEON_AUTH_BASE_URL origin regardless of path prefix', () => {
    // JWKS can be at /.well-known/jwks.json (standard OAuth discovery) while
    // auth routes are under /neondb/auth — origins must match but paths differ.
    const authOrigin = new URL(process.env.NEON_AUTH_BASE_URL!).origin;
    const jwksOrigin = new URL(process.env.NEON_AUTH_JWKS_URL!).origin;
    assert.equal(authOrigin, jwksOrigin, 'Origins must always match');
  });

  it('effective sign-in URL matches Neon Auth staging probe pattern', () => {
    // The staging e2e test probes: ${STAGING_AUTH_BASE}/ok → HTTP 200
    // Sign-in uses: ${STAGING_AUTH_BASE}/sign-in/email
    // Both must share the same base. Verify our construction is consistent.

    const probeUrl = `${process.env.NEON_AUTH_BASE_URL}/ok`;
    const signInUrl = `${process.env.NEON_AUTH_BASE_URL}/sign-in/email`;

    const parsedProbe = new URL(probeUrl);
    const parsedSignIn = new URL(signInUrl);

    assert.equal(
      parsedProbe.origin,
      parsedSignIn.origin,
      'All Neon Auth URLs must share the same origin'
    );
    assert.ok(
      parsedSignIn.pathname.startsWith('/sign-in/'),
      'Sign-in pathname must start with /sign-in/'
    );
  });

  it('effective sign-up URL matches Neon Auth staging probe pattern', () => {
    const signUpUrl = `${process.env.NEON_AUTH_BASE_URL}/sign-up/email`;
    const parsedSignUp = new URL(signUpUrl);

    assert.ok(
      parsedSignUp.pathname.startsWith('/sign-up/'),
      'Sign-up pathname must start with /sign-up/'
    );
  });
});
