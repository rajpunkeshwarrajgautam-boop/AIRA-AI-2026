/**
 * AIRA AI 2026 - Shared Multi-Instance Auth Rate-Limit Store Tests
 *
 * Verifies:
 * 1. Atomic expired-counter reset (RISK-1 req #1)
 * 2. Bounded cleanup execution mechanism (RISK-1 req #2)
 * 3. Database failure behavior - fail-closed (RISK-1 req #3)
 * 4. Concurrent request verification across processes (RISK-1 req #4)
 */

import './setup-disposable-db.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { db, closeDb } from '../packages/db/src/index.js'
import { makeLimiter } from '../apps/api/src/middleware/rate-limit.js'
import { PostgresRateLimitStore } from '../apps/api/src/middleware/rate-limit-store.js'

const TEST_TABLE = 'auth_rate_limits'

const TABLE_DDL = `
  CREATE TABLE IF NOT EXISTS ${TEST_TABLE} (
    key VARCHAR PRIMARY KEY,
    count INT NOT NULL DEFAULT 1,
    expires_at TIMESTAMP NOT NULL
  )
`

const INDEX_DDL = `CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expires ON ${TEST_TABLE} (expires_at)`

let disposableVerified = false

async function setupTable () {
  // These tests delete test-table rows. Refuse every remote or non-test DB.
  const target = new URL(process.env.DATABASE_URL || '')
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname), 'Loopback disposable DB required')
  assert.equal(target.pathname, '/aira_test_db', 'aira_test_db required')
  const identity = await db.raw('SELECT current_database() AS db_name, version() AS version')
  assert.equal(identity.rows[0].db_name, 'aira_test_db')
  assert.match(identity.rows[0].version, /PostgreSQL/i)
  disposableVerified = true
  await db.raw(TABLE_DDL)
  await db.raw(INDEX_DDL)
}

async function clearTable () {
  if (!disposableVerified) return
  await db(TEST_TABLE).delete()
}

test.describe('PostgresRateLimitStore - express-rate-limit v7 Store interface', () => {
  test.before(async () => {
    process.env.AIRA_SESSION_SECRET = 'test-secret-at-least-32-characters-long-for-testing'
    await setupTable()
  })

  test.after(async () => {
    await clearTable()
  })

  test('increment returns totalHits and resetTime matching ClientRateLimitInfo', async () => {
    const store = new PostgresRateLimitStore()
    const result = await store.increment('test-key-increment')

    assert.ok(typeof result.totalHits === 'number', 'totalHits must be a number')
    assert.strictEqual(result.totalHits, 1, 'first increment should yield totalHits=1')
    assert.ok(result.resetTime instanceof Date, 'resetTime must be a Date instance')
    assert.ok(result.resetTime.getTime() > Date.now(), 'resetTime must be in the future')

    // Second increment on same key
    const result2 = await store.increment('test-key-increment')
    assert.strictEqual(result2.totalHits, 2, 'second increment should yield totalHits=2')
  })

  test('decrement reduces count by one without going below zero', async () => {
    const store = new PostgresRateLimitStore()
    await store.increment('test-key-decrement')
    await store.increment('test-key-decrement')
    assert.strictEqual((await store.increment('test-key-decrement')).totalHits, 3)

    await store.decrement('test-key-decrement')
    const afterDec = await db(TEST_TABLE).where({ key: 'test-key-decrement' }).first()
    assert.strictEqual(Number(afterDec.count), 2, 'count should decrease by 1')
  })

  test('resetKey removes the counter entry entirely', async () => {
    const store = new PostgresRateLimitStore()
    await store.increment('test-key-reset')
    assert.ok(await db(TEST_TABLE).where({ key: 'test-key-reset' }).first(), 'row should exist before reset')

    await store.resetKey('test-key-reset')
    assert.strictEqual(await db(TEST_TABLE).where({ key: 'test-key-reset' }).first(), undefined, 'row should be deleted after reset')
  })

  test('resetAll removes only expired entries', async () => {
    const now = new Date()

    // Insert a non-expired row (expires in the future)
    await db(TEST_TABLE).insert({ key: 'test-active', count: 5, expires_at: new Date(now.getTime() + 3600_000) })
    // Insert an expired row
    await db(TEST_TABLE).insert({ key: 'test-expired', count: 10, expires_at: new Date(now.getTime() - 3600_000) })

    const store = new PostgresRateLimitStore()
    await store.resetAll()

    const activeRow = await db(TEST_TABLE).where({ key: 'test-active' }).first()
    assert.ok(activeRow, 'non-expired row should survive resetAll')

    const expiredRow = await db(TEST_TABLE).where({ key: 'test-expired' }).first()
    assert.strictEqual(expiredRow, undefined, 'expired row should be removed by resetAll')
  })

  test('cleanupExpired returns count of deleted rows', async () => {
    const now = new Date()
    await db(TEST_TABLE).insert([
      { key: 'test-cleanup-1', count: 1, expires_at: new Date(now.getTime() - 3600_000) },
      { key: 'test-cleanup-2', count: 2, expires_at: new Date(now.getTime() - 7200_000) },
    ])

    const store = new PostgresRateLimitStore()
    const deleted = await store.cleanupExpired()
    assert.strictEqual(deleted, 2, 'cleanupExpired should return number of deleted rows')
  })

  test('isShared is true (required by express-rate-limit v7)', async () => {
    const store = new PostgresRateLimitStore()
    assert.strictEqual(store.isShared, true, 'isShared must be true for shared counter stores')
  })
})

test.describe('Two independent instances sharing the same database', () => {
  test.before(async () => {
    process.env.AIRA_SESSION_SECRET = 'test-secret-at-least-32-characters-long-for-testing'
    await setupTable()
  })

  test.after(async () => {
    await clearTable()
  })

  test('two stores sharing a key converge on the same count', async () => {
    // Simulate two independent Vercel serverless instances
    const instanceA = new PostgresRateLimitStore()
    const instanceB = new PostgresRateLimitStore()

    // Instance A increments 3 times
    for (let i = 0; i < 3; i++) {
      const res = await instanceA.increment('shared-key')
      assert.strictEqual(res.totalHits, i + 1)
    }

    // Instance B reads the same key - should see count=3 and increment to 4
    const bFirst = await instanceB.increment('shared-key')
    assert.strictEqual(bFirst.totalHits, 4, "Instance B must see Instance A's increments")

    // Instance A increments again - should be 5
    const aSecond = await instanceA.increment('shared-key')
    assert.strictEqual(aSecond.totalHits, 5, 'Atomic counter must converge across instances')
  })

  test('different keys maintain independent counters', async () => {
    const store1 = new PostgresRateLimitStore()
    const store2 = new PostgresRateLimitStore()

    await store1.increment('key-ip-1')
    await store1.increment('key-ip-1')
    await store2.increment('key-ip-2')

    const row1 = await db(TEST_TABLE).where({ key: 'key-ip-1' }).first()
    const row2 = await db(TEST_TABLE).where({ key: 'key-ip-2' }).first()

    assert.strictEqual(Number(row1.count), 2, 'key-ip-1 should have count=2')
    assert.strictEqual(Number(row2.count), 1, 'key-ip-2 should have count=1')
  })

  test('resetKey on one instance clears the key for all instances', async () => {
    const storeA = new PostgresRateLimitStore()
    const storeB = new PostgresRateLimitStore()

    await storeA.increment('shared-reset-key')
    assert.strictEqual((await storeA.increment('shared-reset-key')).totalHits, 2)

    // Instance B resets the key
    await storeB.resetKey('shared-reset-key')

    // Instance A should see count=1 on next increment (insert creates fresh row)
    const afterReset = await storeA.increment('shared-reset-key')
    assert.strictEqual(afterReset.totalHits, 1, 'After reset, counter starts at 1 again')
  })

  test('concurrent increments produce correct totals', async () => {
    const instances = Array.from({ length: 5 }, () => new PostgresRateLimitStore())
    const key = 'concurrent-key'

    // Fire all increments simultaneously (simulates concurrent serverless invocations)
    await Promise.all(instances.map(inst => inst.increment(key)))

    const row = await db(TEST_TABLE).where({ key }).first()
    assert.strictEqual(Number(row.count), 5, 'Five concurrent increments must yield count=5')
  })
})

test.describe('RISK-1: Atomic expired-counter reset', () => {
  test.before(async () => {
    process.env.AIRA_SESSION_SECRET = 'test-secret-at-least-32-characters-long-for-testing'
    await setupTable()
  })

  test.after(async () => {
    await clearTable()
  })

  test('expired counter resets to 1 instead of incrementing', async () => {
    const store = new PostgresRateLimitStore()
    const now = new Date()

    // Insert a row that has already expired (count = 10)
    await db(TEST_TABLE).insert({ key: 'expired-key', count: 10, expires_at: new Date(now.getTime() - 3600_000) })

    // Increment the expired key - should reset to 1, not increment from 10
    const result = await store.increment('expired-key')
    assert.strictEqual(result.totalHits, 1, 'Expired counter should reset to 1, not increment from 10')

    // Verify the row was actually updated in DB
    const row = await db(TEST_TABLE).where({ key: 'expired-key' }).first()
    assert.strictEqual(Number(row.count), 1, 'DB count should be reset to 1')
    assert.ok(result.resetTime && result.resetTime.getTime() > now.getTime(), 'reset expiry must advance to a live window')
    const subsequent = await store.increment('expired-key')
    assert.equal(subsequent.totalHits, 2, 'the next request must consume the new window quota')
    assert.equal(subsequent.resetTime?.getTime(), result.resetTime?.getTime(), 'fixed-window expiry is unchanged by another request')
  })

  test('cleanupExpired respects batch size and processes all rows', async () => {
    const now = new Date()

    // Insert 5 expired rows
    for (let i = 1; i <= 5; i++) {
      await db(TEST_TABLE).insert({ key: `batch-expired-${i}`, count: 1, expires_at: new Date(now.getTime() - i * 3600_000) })
    }

    const store = new PostgresRateLimitStore()
    // Use batch size of 2 - should process all 5 rows in 3 batches (2+2+1)
    const deleted = await store.cleanupExpired(2)
    assert.strictEqual(deleted, 5, 'All 5 expired rows should be cleaned up despite batch size of 2')
  })

  test('database failure returns Infinity totalHits (fail-closed)', async () => {
    // Create a store with a custom onError that simulates DB failure
    const fakeDb = { raw: async () => { throw new Error('connection refused') } }
    // onError returns true to suppress the error and return fail-closed response
    const store = new PostgresRateLimitStore(fakeDb as any, 'test:', () => true)

    // When DB fails and onError suppresses the error, increment returns Infinity
    const result = await store.increment('fail-closed-key')
    assert.strictEqual(result.totalHits, Infinity, 'DB failure should return totalHits=Infinity (deny request)')
  })

  test('concurrent increments on expired keys produce correct totals', async () => {
    const now = new Date()

    // Insert an expired row that multiple concurrent processes will try to increment
    await db(TEST_TABLE).insert({ key: 'concurrent-expired-key', count: 99, expires_at: new Date(now.getTime() - 3600_000) })

    // 10 concurrent processes all try to increment the same expired key
    const instances = Array.from({ length: 10 }, () => new PostgresRateLimitStore())
    await Promise.all(instances.map(inst => inst.increment('concurrent-expired-key')))

    // Only the first contender resets; the remaining contenders increment the new live window.
    const row = await db(TEST_TABLE).where({ key: 'concurrent-expired-key' }).first()
    assert.strictEqual(Number(row.count), 10, 'Ten concurrent increments on expired key should yield count=10 (each started fresh at 1)')
  })
})

test.describe('Auth middleware HTTP status and fail-closed behavior', () => {
  test.before(setupTable)
  test.after(clearTable)

  async function runRequests(limiter: ReturnType<typeof makeLimiter>, requestCount: number): Promise<{ statuses: number[]; handlerCalls: number }> {
    const app = express()
    let handlerCalls = 0
    app.post('/otp', limiter, (_req, res) => {
      handlerCalls++
      res.status(200).json({ ok: true })
    })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      assert.ok(address && typeof address !== 'string')
      const statuses: number[] = []
      for (let i = 0; i < requestCount; i++) {
        const response = await fetch(`http://127.0.0.1:${address.port}/otp`, { method: 'POST' })
        statuses.push(response.status)
        await response.text()
      }
      return { statuses, handlerCalls }
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  }

  test('real PostgreSQL limit blocks the fourth request with 429 after reset', async () => {
    const store = new PostgresRateLimitStore(db, 'http-rate-limit-regression')
    const limiter = makeLimiter(60_000, 3, 'http-test', store)
    await db(TEST_TABLE).insert({
      key: 'http-rate-limit-regression:127.0.0.1',
      count: 99,
      expires_at: new Date(Date.now() - 60_000)
    })
    const result = await runRequests(limiter, 4)
    assert.deepEqual(result.statuses, [200, 200, 200, 429])
    assert.equal(result.handlerCalls, 3)
  })

  test('store failure blocks the request with 503 and never runs the auth handler', async () => {
    const failedDb = { raw: async () => { throw new Error('test database offline') } }
    const store = new PostgresRateLimitStore(failedDb as any, 'http-failure-regression')
    const result = await runRequests(makeLimiter(60_000, 3, 'http-failure', store), 1)
    assert.deepEqual(result.statuses, [503])
    assert.equal(result.handlerCalls, 0)
  })
})

test.after(async () => {
  await closeDb()
})
