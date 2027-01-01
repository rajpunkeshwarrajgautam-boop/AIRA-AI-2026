import test from 'node:test';
import assert from 'node:assert/strict';

// This suite exercises the actual client with mocked HTTP transport only.
// It does not claim to verify provider delivery or real browser cookie policy.
process.env.NEON_AUTH_BASE_URL ||= 'https://neonauth.example.test';
const { NeonAuthClient } = await import('../src/lib/neonAuth.js');

const profile = { id: 'otp-user', email: 'otp-user@example.test', name: 'OTP User' };
const code = '908172';
const authenticated = { status: 'AUTHENTICATED', user: profile, csrfToken: 'csrf-fixture' };

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

function bffClient() {
  const client = new NeonAuthClient();
  client.enableBffMode(true);
  return client;
}

test('OTP request uses the first-party route and generic response', async (t) => {
  const client = bffClient();
  const fetch = t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.ok(String(url).endsWith('/api/auth/email-otp/send-code'));
    assert.equal(init?.credentials, 'include');
    assert.deepEqual(JSON.parse(String(init?.body)), { email: profile.email });
    return json({ status: 'CODE_SENT', message: 'Check your email.' });
  });
  const result = await client.sendOtpCode({ email: '  ' + profile.email + '  ' });
  assert.equal(result.status, true);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(client.getCurrentUser(), null);
});

test('OTP request exposes a safe BFF error and rejects malformed success', async (t) => {
  const client = bffClient();
  const fetch = t.mock.method(globalThis, 'fetch', async () => json({ error: 'Email service unavailable.' }, 503));
  await assert.rejects(client.sendOtpCode({ email: profile.email }), /Email service unavailable/);
  fetch.mock.mockImplementation(async () => json({ status: 'UNKNOWN' }));
  await assert.rejects(client.sendOtpCode({ email: profile.email }), /Could not request/);
  assert.equal(client.getCurrentUser(), null);
});

test('OTP rejection does not establish session or probe unrelated routes', async (t) => {
  const client = bffClient();
  const fetch = t.mock.method(globalThis, 'fetch', async () => json({ error: 'Invalid verification code' }, 400));
  await assert.rejects(client.signInWithOtp({ email: profile.email, code }), /Invalid verification code/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(client.getCurrentUser(), null);
});

test('OTP success requires the cookie-backed BFF session and same identity', async (t) => {
  const client = bffClient();
  let serverState: unknown = { status: 'ANONYMOUS' };
  const fetch = t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(init?.credentials, 'include');
    if (String(url).endsWith('/api/auth/email-otp/sign-in')) {
      assert.deepEqual(JSON.parse(String(init?.body)), { email: profile.email, code });
      return json(authenticated);
    }
    assert.ok(String(url).endsWith('/api/auth/session'));
    assert.equal(init?.method, 'GET');
    return json(serverState);
  });
  await assert.rejects(client.signInWithOtp({ email: profile.email, code }), /valid account session/);
  assert.equal(client.getCurrentUser(), null);
  serverState = { ...authenticated, user: { ...profile, id: 'different-user' } };
  await assert.rejects(client.signInWithOtp({ email: profile.email, code }), /valid account session/);
  assert.equal(client.getCurrentUser(), null);
  serverState = authenticated;
  const result = await client.signInWithOtp({ email: profile.email, code });
  assert.deepEqual(result.user, profile);
  assert.equal(result.session.token, 'bff_session');
  assert.equal(client.getCsrfToken(), authenticated.csrfToken);
  assert.equal(fetch.mock.callCount(), 6);
});

test('Direct provider transport uses native otp field rather than BFF code field', async (t) => {
  const client = new NeonAuthClient();
  client.setBaseUrl('https://neonauth.example.test');
  const fetch = t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(url), 'https://neonauth.example.test/sign-in/email-otp');
    assert.deepEqual(JSON.parse(String(init?.body)), { email: profile.email, otp: code });
    return json({ message: 'Invalid OTP' }, 400);
  });
  await assert.rejects(client.signInWithOtp({ email: profile.email, code }), /Invalid OTP/);
  assert.equal(client.getCurrentUser(), null);
  assert.equal(fetch.mock.callCount(), 1);
});
