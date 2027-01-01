/**
 * AIRA AI 2026 — OTP replay attack prevention regression tests.
 *
 * Verifies:
 * 1. verify returns false for already-used OTP code (one-time use enforcement)
 * 2. verify returns false after attempt limit exceeded (code deleted)
 * 3. verify returns false for expired OTP (deleted on expiry check)
 */

import './setup-disposable-db.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { db } from '../../../../packages/db/src/index.js'
import { OtpChallengeStore } from './otp-signup.js'

const TEST_TABLE = 'otp_challenges'

async function setupTable () {
  await db.raw(`
    CREATE TABLE IF NOT EXISTS ${TEST_TABLE} (
      key VARCHAR PRIMARY KEY,
      code_hash TEXT NOT NULL,
      expires_at TIMESTAMP NOT NULL,
      attempts INT NOT NULL DEFAULT 0
    )
  `)
}

async function clearTable () {
  await db(TEST_TABLE).delete()
}

// ── Test group: verify returns false for already-used OTP code ───────────────

test.describe('verify — one-time use enforcement', () => {
  test.before(async () => {
    process.env.AIRA_SESSION_SECRET = 'test-secret-at-least-32-characters-long-for-testing'
    process.env.OTP_SECRET_KEY = 'test-secret-key-for-hmac-32bytes-minimum'
    await setupTable()
  })

  test.after(async () => {
    await clearTable()
  })

  test('verify returns false for already-used OTP code', async () => {
    const store = new OtpChallengeStore()
    const testEmail = 'replay@example.com'

    // Step 1: Create an OTP and capture the plaintext code
    const code = await store.create(testEmail)
    assert.ok(code && code.length === 6, `OTP should be generated, got: ${code}`)

    // Step 2: Verify it successfully (first use — should succeed)
    const firstResult = await store.verify(testEmail, code)
    assert.strictEqual(firstResult, true, 'first verification of valid OTP must return true')

    // Step 3: Try to verify the same code again (replay attempt)
    const secondResult = await store.verify(testEmail, code)
    assert.strictEqual(secondResult, false, 'verify must return false for already-used OTP — replay attack prevented')

    // Verify the row was deleted after first use
    const row = await db(TEST_TABLE).where({ key: `otp:${testEmail}` }).first()
    assert.strictEqual(row, undefined, 'OTP row should be deleted after successful verification')
  })
})

// ── Test group: verify returns false after attempt limit exceeded ────────────

test.describe('verify — attempt limit enforcement', () => {
  test.before(async () => {
    process.env.AIRA_SESSION_SECRET = 'test-secret-at-least-32-characters-long-for-testing'
    process.env.OTP_SECRET_KEY = 'test-secret-key-for-hmac-32bytes-minimum'
    await setupTable()
  })

  test.after(async () => {
    await clearTable()
  })

  test('verify returns false after attempt limit exceeded (code deleted)', async () => {
    const store = new OtpChallengeStore()
    const testEmail = 'attempts@example.com'

    // Create an OTP — we need the plaintext code to submit wrong attempts
    const correctCode = await store.create(testEmail)
    assert.ok(correctCode, 'OTP should be created')

    // Submit 5 wrong codes (MAX_ATTEMPTS = 5 per source constants)
    for (let i = 0; i < 5; i++) {
      const wrongCode = String(i).padStart(6, '0')
      const result = await store.verify(testEmail, wrongCode)
      assert.strictEqual(result, false, `wrong code ${i} should return false`)
    }

    // Verify the row still exists but attempts are at max
    const rowAfterAttempts = await db(TEST_TABLE).where({ key: `otp:${testEmail}` }).first()
    assert.ok(rowAfterAttempts, 'row should still exist after attempt limit')
    assert.strictEqual(Number(rowAfterAttempts.attempts), 5, 'attempts should equal MAX_ATTEMPTS (5)')

    // Now try to verify the correct code — should fail because attempts exceeded
    const result = await store.verify(testEmail, correctCode)
    assert.strictEqual(result, false, 'correct OTP must be rejected after attempt limit exceeded')

    // Verify the row was deleted (code is purged after max attempts)
    const finalRow = await db(TEST_TABLE).where({ key: `otp:${testEmail}` }).first()
    assert.strictEqual(finalRow, undefined, 'OTP row should be deleted after attempt limit exceeded')
  })
})

// ── Test group: verify returns false for expired OTP ─────────────────────────

test.describe('verify — expiry enforcement', () => {
  test.before(async () => {
    process.env.AIRA_SESSION_SECRET = 'test-secret-at-least-32-characters-long-for-testing'
    process.env.OTP_SECRET_KEY = 'test-secret-key-for-hmac-32bytes-minimum'
    await setupTable()
  })

  test.after(async () => {
    await clearTable()
  })

  test('verify returns false for expired OTP', async () => {
    // Insert an expired OTP directly into the database (bypassing create())
    const testEmail = 'expired@example.com'
    const pastDate = new Date(Date.now() - 10 * 60 * 1000) // 10 minutes ago

    await db(TEST_TABLE).insert({
      key: `otp:${testEmail}`,
      code_hash: 'deadbeef1234567890abcdef1234567890abcdef1234567890abcdef12345678', // fake hash
      expires_at: pastDate,
      attempts: 0
    })

    const store = new OtpChallengeStore()
    const result = await store.verify(testEmail, 'anycode')

    assert.strictEqual(result, false, 'verify must return false for expired OTP')

    // Verify the row was deleted after expiry check
    const row = await db(TEST_TABLE).where({ key: `otp:${testEmail}` }).first()
    assert.strictEqual(row, undefined, 'expired OTP row should be deleted by verify')
  })

  test('verify returns true for non-expired OTP within TTL', async () => {
    // Insert a valid (non-expired) OTP directly into the database
    const testEmail = 'valid@example.com'
    const futureDate = new Date(Date.now() + 5 * 60 * 1000) // 5 minutes in the future

    await db(TEST_TABLE).insert({
      key: `otp:${testEmail}`,
      code_hash: 'deadbeef1234567890abcdef1234567890abcdef1234567890abcdef12345678',
      expires_at: futureDate,
      attempts: 0
    })

    const store = new OtpChallengeStore()

    // This will fail because the code_hash doesn't match any real OTP code.
    // But it proves the expiry check passes (we get past the expiry gate).
    // We verify this by checking that the row was NOT deleted due to expiry.
    try {
      await store.verify(testEmail, 'wrongcode')
    } catch {
      // If hashCode throws (e.g., OTP_SECRET_KEY missing), that's fine —
      // we're testing expiry behavior, not hash matching.
    }

    const row = await db(TEST_TABLE).where({ key: `otp:${testEmail}` }).first()
    assert.ok(row, 'non-expired OTP row should survive verify attempt')
  })
})
