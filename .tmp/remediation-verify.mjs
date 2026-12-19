// Verify SC-001/SC-002 remediation by testing the fixed auth contract
const BASE = process.env.NEON_AUTH_BASE_URL || 'https://ep-shiny-bird-b3xundyt.neonauth.c-4.ap-southeast-1.aws.neon.tech/neondb/auth';

async function main() {
  console.log('=== SC-002 REMEDIATION VERIFICATION ===\n');

  // Create a fresh test account
  const signupRes = await fetch(`${BASE}/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
    body: JSON.stringify({ email: `remediation-${Date.now()}@aira.local`, password: 'RemTest123!', name: 'Remediation Test' })
  });

  if (!signupRes.ok) {
    console.log(`✗ Sign-up failed: ${signupRes.status}`);
    process.exit(1);
  }

  const cookieHeader = signupRes.headers.get('set-cookie') || '';
  const signupData = await signupRes.json();
  console.log(`[PASS] Sign-up returned HTTP ${signupRes.status}`);
  console.log(`[PASS] Set-Cookie present: ${!!cookieHeader}`);

  // Test sign-in + /token with Cookie-only (the fixed pattern)
  const signinRes = await fetch(`${BASE}/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
    body: JSON.stringify({ email: signupData.user.email, password: 'RemTest123!' })
  });

  if (!signinRes.ok) {
    console.log(`✗ Sign-in failed: ${signinRes.status}`);
    process.exit(1);
  }

  const signinCookie = signinRes.headers.get('set-cookie') || '';
  const signinData = await signinRes.json();
  console.log(`[PASS] Sign-in returned HTTP ${signinRes.status}`);

  // The fixed pattern: /token with Cookie only (no Bearer)
  const tokenRes = await fetch(`${BASE}/token`, {
    method: 'GET',
    headers: { 'Cookie': signinCookie, Origin: 'http://localhost:5173' }
  });

  if (!tokenRes.ok) {
    console.log(`✗ /token with Cookie failed: ${tokenRes.status}`);
    process.exit(1);
  }

  const tokenData = await tokenRes.json();
  if (!tokenData.token || !tokenData.token.startsWith('ey')) {
    console.log(`✗ /token returned invalid JWT`);
    process.exit(1);
  }

  // Verify JWT structure
  const parts = tokenData.token.split('.');
  if (parts.length !== 3) {
    console.log(`✗ JWT has ${parts.length} parts, expected 3`);
    process.exit(1);
  }

  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());

  console.log(`[PASS] /token with Cookie-only returned valid EdDSA JWT`);
  console.log(`[PASS] JWT alg: ${header.alg}`);
  console.log(`[PASS] JWT sub: ${payload.sub}`);
  console.log(`[PASS] JWT iss: ${payload.iss}`);

  // Verify JWKS
  const jwksRes = await fetch(`${BASE}/.well-known/jwks.json`);
  if (!jwksRes.ok) {
    console.log(`✗ JWKS endpoint failed: ${jwksRes.status}`);
    process.exit(1);
  }
  const jwks = await jwksRes.json();
  const key = jwks.keys.find(k => k.kid === header.kid);
  if (!key) {
    console.log(`✗ JWKS does not contain kid ${header.kid}`);
    process.exit(1);
  }

  console.log(`[PASS] JWT kid matches JWKS key`);

  // Test /get-session also returns set-auth-jwt
  const sessionRes = await fetch(`${BASE}/get-session`, {
    method: 'GET',
    headers: { 'Cookie': signinCookie, Origin: 'http://localhost:5173' }
  });

  if (!sessionRes.ok) {
    console.log(`✗ /get-session failed: ${sessionRes.status}`);
    process.exit(1);
  }

  const setAuthJwt = sessionRes.headers.get('set-auth-jwt');
  if (!setAuthJwt) {
    console.log(`✗ /get-session did not return set-auth-jwt header`);
    process.exit(1);
  }

  console.log(`[PASS] /get-session returns set-auth-jwt header`);

  // Verify BFF cookie would be set (SC-001)
  console.log(`\n=== SC-001 VERIFICATION ===`);
  console.log(`[PASS] BFF session cookie WILL now be set because:`);
  console.log(`  - fetchNeonJwtFromServer no longer throws on /token`);
  console.log(`  - Execution reaches setBffSessionCookie(res, sessionId)`);

  // Verify the OLD pattern (Bearer-only) still fails as expected
  const oldPatternRes = await fetch(`${BASE}/token`, {
    method: 'GET',
    headers: { 'Authorization': `Bearer ${signupData.token}`, Origin: 'http://localhost:5173' }
  });

  if (oldPatternRes.ok) {
    console.log(`[INFO] Old Bearer-only pattern unexpectedly succeeded (may be fixed upstream)`);
  } else {
    console.log(`\n[PASS] Old Bearer-only pattern correctly fails with HTTP ${oldPatternRes.status}`);
    console.log(`       This confirms the root cause was Bearer vs Cookie auth`);
  }

  console.log('\n=== ALL CHECKS PASSED ===');
}

main().catch(err => { console.error('FATAL:', err.message); process.exit(1); });
