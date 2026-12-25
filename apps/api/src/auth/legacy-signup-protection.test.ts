/**
 * Legacy password registration must not bypass native email ownership proof.
 * Explicit OTP_REQUIRED is returned for every well-formed request without
 * contacting upstream; password login remains available to existing accounts.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Request, Response } from 'express'
import { handleBffSignUp, handleBffSignIn } from './bff-session.js'

function request(body: unknown): Request {
  return {
    method: 'POST',
    body,
    headers: { origin: 'http://localhost:5173', 'x-aira-csrf-protection': '1' }
  } as Request
}

function response() {
  const captured: { status: number; body: unknown } = { status: 0, body: undefined }
  const res = {
    status(code: number) { captured.status = code; return this },
    json(body: unknown) { captured.body = body; return this }
  } as unknown as Response
  return { res, captured }
}

test('missing legacy registration fields are rejected before contacting Neon Auth', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected upstream call') })
  const fixture = randomUUID()
  for (const body of [
    {}, null, { email: 'fixture@example.test', name: 'Fixture' },
    { password: fixture, name: 'Fixture' }, { email: 'fixture@example.test', password: fixture },
    { email: '', password: fixture, name: 'Fixture' },
    { email: 'fixture@example.test', password: '', name: 'Fixture' },
    { email: 'fixture@example.test', password: fixture, name: '' }
  ]) {
    const { res, captured } = response()
    await handleBffSignUp(request(body), res)
    assert.equal(captured.status, 400)
  }
  assert.equal(upstream.mock.callCount(), 0)
})

test('well-formed legacy password registration always requires OTP and never contacts upstream', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected upstream call') })
  const outputs = []
  const fixture = randomUUID()
  for (const email of ['existing@example.test', 'new@example.test']) {
    const { res, captured } = response()
    await handleBffSignUp(request({ email, password: fixture, name: 'Fixture' }), res)
    outputs.push(captured)
  }
  assert.deepEqual(outputs[0], outputs[1])
  assert.equal(outputs[0].status, 400)
  assert.equal((outputs[0].body as { code: string }).code, 'OTP_REQUIRED')
  assert.equal(upstream.mock.callCount(), 0)
})

test('existing password sign-in normalizes upstream identity-specific errors', async t => {
  let status = 400
  const saved = process.env.NEON_AUTH_BASE_URL
  process.env.NEON_AUTH_BASE_URL = 'https://neon-fixture.example.test'
  t.after(() => {
    if (saved === undefined) delete process.env.NEON_AUTH_BASE_URL
    else process.env.NEON_AUTH_BASE_URL = saved
  })
  t.mock.method(globalThis, 'fetch', async () => new globalThis.Response('fixture failure', { status }))
  const outputs = []
  const fixture = randomUUID()
  for (status of [400, 401, 404]) {
    const { res, captured } = response()
    await handleBffSignIn(request({ email: 'fixture@example.test', password: fixture }), res)
    outputs.push(captured)
  }
  for (const result of outputs) assert.deepEqual(result, { status: 400, body: { error: 'Invalid email or password' } })
})
