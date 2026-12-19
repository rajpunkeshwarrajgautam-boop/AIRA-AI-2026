// Test JWT token exchange mechanisms against staging Neon Auth
const BASE = 'https://ep-shiny-bird-b3xundyt.neonauth.c-4.ap-southeast-1.aws.neon.tech/neondb/auth';

async function main() {
  // Step 1: Sign in to get session cookie and token
  console.log('[1] Signing in...');
  const signinRes = await fetch(`${BASE}/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
    body: JSON.stringify({ email: 'sint-test@aira.local', password: 'SintTest123!' })
  });
  console.log('Sign-in status:', signinRes.status);

  const cookieHeader = signinRes.headers.get('set-cookie') || '';
  console.log('Set-Cookie present:', !!cookieHeader);
  console.log('Set-Cookie (truncated):', cookieHeader.substring(0, 80) + '...');

  const data = await signinRes.json();
  const sessionToken = data.token;
  console.log('Session token length:', sessionToken?.length);
  console.log('User ID:', data.user?.id);

  // Step 2: Test /token with Bearer header (current code pattern)
  console.log('\n[2] Testing /token with Authorization: Bearer...');
  const tokenBearerRes = await fetch(`${BASE}/token`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${sessionToken}`,
      'Origin': 'http://localhost:5173'
    }
  });
  console.log('Status:', tokenBearerRes.status);
  const bearerBody = await tokenBearerRes.json();
  console.log('Response:', JSON.stringify(bearerBody).substring(0, 200));

  // Step 3: Test /token with Cookie only (no Bearer)
  console.log('\n[3] Testing /token with Cookie only...');
  const tokenCookieRes = await fetch(`${BASE}/token`, {
    method: 'GET',
    headers: {
      'Cookie': cookieHeader,
      'Origin': 'http://localhost:5173'
    }
  });
  console.log('Status:', tokenCookieRes.status);
  const cookieBody = await tokenCookieRes.json();
  console.log('Response:', JSON.stringify(cookieBody).substring(0, 200));

  // Step 4: Test /token with both Bearer + Cookie
  console.log('\n[4] Testing /token with Bearer + Cookie...');
  const tokenBothRes = await fetch(`${BASE}/token`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${sessionToken}`,
      'Cookie': cookieHeader,
      'Origin': 'http://localhost:5173'
    }
  });
  console.log('Status:', tokenBothRes.status);
  const bothBody = await tokenBothRes.json();
  console.log('Response:', JSON.stringify(bothBody).substring(0, 200));

  // Step 5: Test /get-session for set-auth-jwt header
  console.log('\n[5] Testing /get-session with Cookie...');
  const sessionRes = await fetch(`${BASE}/get-session`, {
    method: 'GET',
    headers: {
      'Cookie': cookieHeader,
      'Origin': 'http://localhost:5173'
    }
  });
  console.log('Status:', sessionRes.status);
  const setAuthJwt = sessionRes.headers.get('set-auth-jwt');
  console.log('set-auth-jwt header:', setAuthJwt ? 'PRESENT (JWT!)' : 'ABSENT');

  if (setAuthJwt) {
    const jwtParts = setAuthJwt.split('.');
    console.log('JWT parts count:', jwtParts.length);
    if (jwtParts.length === 3) {
      const payload = JSON.parse(Buffer.from(jwtParts[1], 'base64url').toString());
      console.log('JWT sub:', payload.sub);
      console.log('JWT iss:', payload.iss);
      console.log('JWT aud:', payload.aud);
    }
  }

  const sessionData = await sessionRes.json();
  console.log('/get-session user id:', sessionData?.user?.id || 'NONE');
}

main().catch(err => { console.error('Error:', err.message); process.exit(1); });
