/**
 * AIRA AI 2026 — SMTP failure handling regression tests for OTP email delivery.
 *
 * Verifies:
 * 1. sendOtpEmail throws (not silently returns) when SMTP not configured
 * 2. validateSmtpConfig correctly reports configuration state
 */

import test from 'node:test'
import assert from 'node:assert/strict'

// ── Test group: validateSmtpConfig with SMTP_HOST set ────────────────────────

test.describe('validateSmtpConfig — SMTP_HOST present', () => {
  test.before(() => {
    process.env.SMTP_HOST = 'smtp.example.com'
  })

  test('returns { ok: true } when SMTP_HOST is set', async () => {
    const mod = await import('./email-delivery.js')
    const result = mod.validateSmtpConfig()

    assert.strictEqual(result.ok, true, 'should report OK when SMTP_HOST is configured')
    assert.strictEqual(result.error, undefined, 'error field should be absent when ok=true')
  })

  test('returns { ok: false } with descriptive error when SMTP_HOST is missing', async () => {
    // Clear the env var — this import will capture the empty value
    delete process.env.SMTP_HOST
    const mod = await import('./email-delivery.js?cacheBust=' + Date.now())

    const result = mod.validateSmtpConfig()

    assert.strictEqual(result.ok, false, 'should report not OK when SMTP_HOST is missing')
    assert(typeof result.error === 'string', 'error should be a descriptive string')
    assert.ok(result.error!.includes('SMTP_HOST'), 'error message should mention SMTP_HOST')
  })

  test('returns { ok: false } with error when SMTP_PORT is invalid (zero)', async () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '0'

    const mod = await import('./email-delivery.js?cacheBust=' + Date.now())
    const result = mod.validateSmtpConfig()

    assert.strictEqual(result.ok, false)
    assert.ok(result.error!.includes('SMTP_PORT'), 'should mention SMTP_PORT in error')
  })

  test('returns { ok: false } with error when SMTP_PORT exceeds max', async () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '70000'

    const mod = await import('./email-delivery.js?cacheBust=' + Date.now())
    const result = mod.validateSmtpConfig()

    assert.strictEqual(result.ok, false)
  })
})

// ── Test group: sendOtpEmail throws when SMTP not configured ─────────────────

test.describe('sendOtpEmail — SMTP failure handling', () => {
  test('throws an Error (not silently returns) when SMTP_HOST is missing', async () => {
    // Clear env so the fresh import sees no SMTP config
    delete process.env.SMTP_HOST

    const mod = await import('./email-delivery.js?cacheBust=' + Date.now())
    const sendOtpEmail = mod.sendOtpEmail

    let threw = false
    let errorMessage = ''
    try {
      await sendOtpEmail('test@example.com', '123456')
    } catch (err: unknown) {
      threw = true
      if (err instanceof Error) {
        errorMessage = err.message
      }
    }

    assert.ok(threw, 'sendOtpEmail must throw when SMTP is not configured — never silently return')
    assert.strictEqual(
      typeof errorMessage,
      'string',
      'thrown error should have a message'
    )
    assert.ok(
      errorMessage.includes('SMTP'),
      `error message should mention SMTP: "${errorMessage}"`
    )
  })

  test('throws when SMTP_HOST is empty string', async () => {
    process.env.SMTP_HOST = ''

    const mod = await import('./email-delivery.js?cacheBust=' + Date.now())
    const sendOtpEmail = mod.sendOtpEmail

    let threw = false
    try {
      await sendOtpEmail('test@example.com', '123456')
    } catch (err: unknown) {
      threw = true
      assert.ok(err instanceof Error, 'should throw an Error instance')
    }

    assert.ok(threw, 'sendOtpEmail must throw when SMTP_HOST is empty string')
  })

  test('throws descriptive message including delivery failure details', async () => {
    // Set a valid-looking but unreachable host to trigger sendMail error path
    process.env.SMTP_HOST = '127.0.0.1'
    process.env.SMTP_PORT = '1' // invalid port — will cause connection error

    const mod = await import('./email-delivery.js?cacheBust=' + Date.now())
    const sendOtpEmail = mod.sendOtpEmail

    let threw = false
    let errorMessage = ''
    try {
      await sendOtpEmail('test@example.com', '123456')
    } catch (err: unknown) {
      threw = true
      if (err instanceof Error) {
        errorMessage = err.message
      }
    }

    assert.ok(threw, 'should throw on SMTP delivery failure')
    assert.ok(
      errorMessage.includes('delivery failed'),
      `error should mention delivery failure: "${errorMessage}"`
    )
  })
})
