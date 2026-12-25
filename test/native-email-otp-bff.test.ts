import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import type { Request, Response } from 'express'
import {
  bffSessionStore,
  handleBffSession,
  type BffServerSession
} from '../apps/api/src/auth/bff-session.js'
import { handleEmailOtpSendCode, handleEmailOtpSignIn } from '../apps/api/src/auth/email-otp-handler.js'
import { clearJwksCacheForTesting } from '../apps/api/src/auth/neon-auth-principal.js'

const base = 'https://neon-auth-fixture.example.test'
const email = 'email-otp@example.test'
const profile = { id: 'native_otp_user', email, name: 'OTP Test' }
const userCode = String(123456)
const sessionToken = randomUUID()
const upstreamCookie = 'neon.session=' + randomUUID()
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'native-otp-test-key', alg: 'EdDSA', use: 'sig' }

const changedEnv = ['NEON_AUTH_BASE_URL', 'NEON_AUTH_JWKS_URL', 'AIRA_SESSION_SECRET', 'NODE_ENV', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF', 'AIRA_ENVIRONMENT', 'VERCEL'] as const
const originalEnv = Object.fromEntries(changedEnv.map(key => [key, process.env[key]]))

test.before(() => {
  process.env.NEON_AUTH_BASE_URL = base
  process.env.NEON_AUTH_JWKS_URL = base + '/.well-known/jwks.json'
  process.env.AIRA_SESSION_SECRET = randomBytes(32).toString('hex')
  process.env.NODE_ENV = 'test'
  delete process.env.VERCEL_ENV
  delete process.env.VERCEL_GIT_COMMIT_REF
  delete process.env.AIRA_ENVIRONMENT
  delete process.env.VERCEL
})

test.after(() => {
  for (const key of changedEnv) {
    const value = originalEnv[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  clearJwksCacheForTesting()
})

function request(body: unknown, extraHeaders: Record<string, string> = {}): Request {
  return {
    method: 'POST',
    headers: {
      origin: 'http://localhost:5173',
      'x-aira-csrf-protection': '1',
      ...extraHeaders
    },
    body
  } as Request
}

function response() {
  const captured: { status: number; body: unknown; headers: Record<string, string | string[]> } = {
    status: 0, body: undefined, headers: {}
  }
  const mockRes = {
    setHeader(name: string, value: string | string[]) { captured.headers[name.toLowerCase()] = value },
    getHeader(name: string) { return captured.headers[name.toLowerCase()] },
    status(status: number) { captured.status = status; return this },
    json(body: unknown) { captured.body = body; return this }
  } as unknown as Response
  return { captured, mockRes }
}

function jwtFor(subject: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', kid: jwk.kid })).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const payload = Buffer.from(JSON.stringify({ sub: subject, iss: base, aud: base, iat: now, exp: now + 3600, email })).toString('base64url')
  const signature = sign(null, Buffer.from(header + '.' + payload), privateKey).toString('base64url')
  return header + '.' + payload + '.' + signature
}

/** Strict mock of the documented upstream HTTP contract, never calls a live account. */
function mockUpstream(subject = profile.id) {
  const calls: string[] = []
  const fn = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    if (url === base + '/sign-in/email-otp') {
      assert.deepEqual(JSON.parse(String(init?.body)), { email, otp: userCode, name: 'OTP Test' })
      const headers = new Headers({ 'Content-Type': 'application/json' })
      headers.append('Set-Cookie', upstreamCookie + '; Path=/; Secure; HttpOnly; SameSite=Lax')
      headers.append('Set-Cookie', 'neon.preference=one; Path=/; Secure')
      return new globalThis.Response(JSON.stringify({ token: sessionToken, user: profile }), { status: 200, headers })
    }
    if (url === base + '/token') {
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('Cookie'), upstreamCookie + '; neon.preference=one')
      assert.equal(headers.has('Authorization'), false, 'opaque session token is not bearer auth')
      return globalThis.Response.json({ token: jwtFor(subject) })
    }
    if (url === base + '/.well-known/jwks.json') {
      return globalThis.Response.json({ keys: [jwk] })
    }
    throw new Error('Unexpected upstream endpoint')
  }
  return { fn, calls }
}

test('native OTP sends exact upstream fields, verifies JWT, persists session and sets first-party cookie', async t => {
  clearJwksCacheForTesting()
  const { fn, calls } = mockUpstream()
  t.mock.method(globalThis, 'fetch', fn)
  const sessions = new Map<string, BffServerSession>()
  t.mock.method(bffSessionStore, 'set', async (session: BffServerSession) => { sessions.set(session.id, session) })
  t.mock.method(bffSessionStore, 'get', async (id: string) => sessions.get(id) || null)

  const { captured, mockRes } = response()
  await handleEmailOtpSignIn(request({ email, code: userCode, name: profile.name }), mockRes)

  assert.equal(captured.status, 200)
  assert.equal(sessions.size, 1)
  assert.deepEqual(calls, [base + '/sign-in/email-otp', base + '/token', base + '/.well-known/jwks.json'])
  const body = captured.body as { status: string; user: typeof profile; csrfToken: string }
  assert.deepEqual(Object.keys(body).sort(), ['csrfToken', 'status', 'user'])
  assert.equal(body.status, 'AUTHENTICATED')
  assert.deepEqual(body.user, profile)
  assert.ok(body.csrfToken)
  assert.ok(!JSON.stringify(body).includes(sessionToken))

  const cookieHeader = String(captured.headers['set-cookie'])
  assert.match(cookieHeader, /HttpOnly/)
  assert.match(cookieHeader, /SameSite=Lax/)
  assert.ok(!cookieHeader.includes(sessionToken))
  assert.ok(!cookieHeader.includes(upstreamCookie))

  // The cookie resolves to the just-persisted BFF account after browser reload.
  const restore = response()
  const req = { method: 'GET', headers: { cookie: cookieHeader.split(';', 1)[0] } } as Request
  await handleBffSession(req, restore.mockRes)
  assert.equal(restore.captured.status, 200)
  assert.equal((restore.captured.body as { status: string }).status, 'AUTHENTICATED')
  assert.equal((restore.captured.body as { user: { id: string } }).user.id, profile.id)
})

test('upstream identity/JWT mismatch cannot persist or issue session cookie', async t => {
  clearJwksCacheForTesting()
  const { fn } = mockUpstream('different_user')
  t.mock.method(globalThis, 'fetch', fn)
  const persist = t.mock.method(bffSessionStore, 'set', async () => { throw new Error('must not persist') })
  const { captured, mockRes } = response()
  await handleEmailOtpSignIn(request({ email, code: userCode, name: profile.name }), mockRes)
  assert.equal(captured.status, 502)
  assert.equal(persist.mock.callCount(), 0)
  assert.equal(captured.headers['set-cookie'], undefined)
})

test('durable session-store failure never issues a cookie or authenticated response', async t => {
  clearJwksCacheForTesting()
  const { fn } = mockUpstream()
  t.mock.method(globalThis, 'fetch', fn)
  const persist = t.mock.method(bffSessionStore, 'set', async () => { throw new Error('disposable store failure') })
  const { captured, mockRes } = response()
  await handleEmailOtpSignIn(request({ email, code: userCode, name: profile.name }), mockRes)
  assert.equal(captured.status, 503)
  assert.equal(persist.mock.callCount(), 1)
  assert.equal(captured.headers['set-cookie'], undefined)
})

test('invalid, expired and replay-rejected upstream OTPs map to the same response', async t => {
  let upstreamStatus = 400
  t.mock.method(globalThis, 'fetch', async () => new globalThis.Response('rejected', { status: upstreamStatus }))
  const persist = t.mock.method(bffSessionStore, 'set', async () => { throw new Error('must not persist') })
  const results = []
  for (const status of [400, 401, 403]) {
    upstreamStatus = status
    const { captured, mockRes } = response()
    await handleEmailOtpSignIn(request({ email, code: userCode }), mockRes)
    results.push({ status: captured.status, body: captured.body })
    assert.equal(captured.headers['set-cookie'], undefined)
  }
  assert.deepEqual(results, Array.from({ length: 3 }, () => ({ status: 400, body: { error: 'Invalid verification code' } })))
  assert.equal(persist.mock.callCount(), 0)
})

test('send-code status/body remain identical under existing/new address or upstream failures', async t => {
  let upstreamStatus = 200
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init?: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init?.body)), { email, type: 'sign-in' })
    if (upstreamStatus === 0) throw new Error('fixture transport failed')
    return new globalThis.Response('{}', { status: upstreamStatus })
  })
  const results = []
  for (const status of [200, 400, 404, 429, 503, 0]) {
    upstreamStatus = status
    const { captured, mockRes } = response()
    await handleEmailOtpSendCode(request({ email }), mockRes)
    results.push({ status: captured.status, body: captured.body })
    assert.equal(captured.headers['set-cookie'], undefined)
  }
  assert.equal(results[0].status, 200)
  for (const result of results) assert.deepEqual(result, results[0])
})

test('unsafe origin and invalid OTP payload reject before contacting Neon', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not call upstream') })
  const cross = response()
  await handleEmailOtpSendCode(request({ email }, { origin: 'https://untrusted.example.test' }), cross.mockRes)
  assert.equal(cross.captured.status, 403)
  const invalid = response()
  await handleEmailOtpSignIn(request({ email, code: 'invalid' }), invalid.mockRes)
  assert.equal(invalid.captured.status, 400)
  assert.equal(upstream.mock.callCount(), 0)
})
