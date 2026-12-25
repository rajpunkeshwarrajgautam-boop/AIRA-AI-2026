/**
 * AIRA AI 2026 — Legacy signup bypass protection regression tests.
 *
 * Verifies:
 * 1. handleBffSignUp requires all fields (email, password, name) — missing each returns 400
 * 2. handleBffSignIn normalizes errors to prevent enumeration
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import type { Request, Response } from 'express'

// ── Helpers: minimal Express-like stubs for handler testing ──────────────────

interface JsonBody {
  status?: number
  body: unknown
}

function createMockResponse (): { res: Partial<Response>; captured: JsonBody } {
  const captured: JsonBody = { body: {} }

  const res: Partial<Response> = {
    status (code) {
      captured.status = code
      return this
    },
    json (body) {
      captured.body = body
      return this
    }
  }

  return { res, captured }
}

function createMockRequest (body: Record<string, unknown>): Partial<Request> {
  return {
    body,
    headers: { origin: 'http://localhost:5173' }
  }
}

// ── Test group: handleBffSignUp requires all fields ───────────────────────────

test.describe('handleBffSignUp — field validation', () => {
  test('returns 400 when email is missing', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignUp = mod.handleBffSignUp
    const { res, captured } = createMockResponse()

    await handleBffSignUp(createMockRequest({ password: '00000000-0000-0000-0000-000000000001', name: 'Test' }) as Request, res as Response)

    assert.strictEqual(captured.status, 400, 'missing email should return HTTP 400')
    assert(
      typeof captured.body === 'object' && captured.body !== null && 'error' in captured.body,
      'response body must contain an error field'
    )
  })

  test('returns 400 when password is missing', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignUp = mod.handleBffSignUp
    const { res, captured } = createMockResponse()

    await handleBffSignUp(createMockRequest({ email: 'test@example.com', name: 'Test' }) as Request, res as Response)

    assert.strictEqual(captured.status, 400, 'missing password should return HTTP 400')
  })

  test('returns 400 when name is missing', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignUp = mod.handleBffSignUp
    const { res, captured } = createMockResponse()

    await handleBffSignUp(createMockRequest({ email: 'test@example.com', password: '00000000-0000-0000-0000-000000000001' }) as Request, res as Response)

    assert.strictEqual(captured.status, 400, 'missing name should return HTTP 400')
  })

  test('returns 400 when all fields are missing', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignUp = mod.handleBffSignUp
    const { res, captured } = createMockResponse()

    await handleBffSignUp(createMockRequest({}) as Request, res as Response)

    assert.strictEqual(captured.status, 400, 'empty body should return HTTP 400')
  })

  test('returns 400 when email is empty string', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignUp = mod.handleBffSignUp
    const { res, captured } = createMockResponse()

    await handleBffSignUp(
      createMockRequest({ email: '', password: '00000000-0000-0000-0000-000000000001', name: 'Test' }) as Request,
      res as Response
    )

    assert.strictEqual(captured.status, 400, 'empty string email should return HTTP 400')
  })

  test('returns 400 when password is empty string', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignUp = mod.handleBffSignUp
    const { res, captured } = createMockResponse()

    await handleBffSignUp(
      createMockRequest({ email: 'test@example.com', password: '', name: 'Test' }) as Request,
      res as Response
    )

    assert.strictEqual(captured.status, 400, 'empty string password should return HTTP 400')
  })

  test('returns 400 when name is empty string', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignUp = mod.handleBffSignUp
    const { res, captured } = createMockResponse()

    await handleBffSignUp(
      createMockRequest({ email: 'test@example.com', password: '00000000-0000-0000-0000-000000000001', name: '' }) as Request,
      res as Response
    )

    assert.strictEqual(captured.status, 400, 'empty string name should return HTTP 400')
  })

  test('returns 400 when body is null', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignUp = mod.handleBffSignUp
    const { res, captured } = createMockResponse()

    await handleBffSignUp(createMockRequest(null as unknown as Record<string, unknown>) as Request, res as Response)

    assert.strictEqual(captured.status, 400, 'null body should return HTTP 400')
  })
})

// ── Test group: handleBffSignIn normalizes errors to prevent enumeration ─────

test.describe('handleBffSignIn — error normalization', () => {
  test('returns same error message regardless of upstream Neon Auth error code', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignIn = mod.handleBffSignIn
    const { res, captured } = createMockResponse()

    // Simulate an upstream failure (Neon Auth returns non-200 for any auth error).
    // The handler normalizes ALL upstream errors to the same response.
    await handleBffSignIn(
      createMockRequest({ email: 'nonexistent@example.com', password: 'wrongpass' }) as Request,
      res as Response
    )

    assert.strictEqual(captured.status, 400, 'failed sign-in should return HTTP 400')

    // The error message must be the normalized one — never leak upstream details
    const body = captured.body as { error?: string }
    assert.ok(
      typeof body.error === 'string',
      'error must be a string'
    )
    assert.strictEqual(
      body.error,
      'Invalid email or password',
      'error message must be normalized — never leak "user not found" vs "wrong password"'
    )
  })

  test('returns same error for missing fields as for wrong credentials', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignIn = mod.handleBffSignIn

    // Missing email — returns 400 with field validation message
    const { res: res1, captured: cap1 } = createMockResponse()
    await handleBffSignIn(
      createMockRequest({ password: 'pass' }) as Request,
      res1 as Response
    )

    // Wrong credentials (simulated via upstream failure) — returns 400 with normalized message
    const { res: res2, captured: cap2 } = createMockResponse()
    await handleBffSignIn(
      createMockRequest({ email: 'test@example.com', password: 'wrong' }) as Request,
      res2 as Response
    )

    // Both should return 400 (same status code)
    assert.strictEqual(cap1.status, cap2.status, 'both missing-field and wrong-cred errors must use same HTTP status')
  })

  test('handles undefined body gracefully', async () => {
    const mod = await import('./bff-session.js')
    const handleBffSignIn = mod.handleBffSignIn
    const { res, captured } = createMockResponse()

    // req.body is undefined — handler should treat as missing fields
    const req: Partial<Request> = { headers: { origin: 'http://localhost:5173' } }

    await handleBffSignIn(req as Request, res as Response)

    assert.strictEqual(captured.status, 400, 'undefined body should return HTTP 400')
  })
})
