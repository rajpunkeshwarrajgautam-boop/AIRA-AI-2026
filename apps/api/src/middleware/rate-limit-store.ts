/**
 * Shared multi-instance rate-limit counter store backed by Neon PostgreSQL.
 *
 * Implements express-rate-limit v7's Store interface (Promise-based).
 * Replaces process-local MemoryStore so counters are shared across all Vercel
 * serverless instances — eliminating per-instance leakage that lets attackers
 * bypass limits by rotating through cold instances.
 */

import type { Knex } from 'knex'
import { db } from '../../../../packages/db/src/index.js'

/** Minimal express-rate-limit v7 Store for Neon PostgreSQL. */
export class PostgresRateLimitStore {
  isShared = true as const
  private client: Knex

  constructor(client?: Knex) {
    this.client = client || db
  }

  async increment(key: string): Promise<{ totalHits: number; resetTime: Date | undefined }> {
    const now = new Date()
    // Initial expires_at is NOW()+1h. On CONFLICT, LEAST keeps the earlier expiry.
    const futureExpiry = new Date(now.getTime() + 60 * 60 * 1000)
    const result = await this.client.raw(
      "INSERT INTO auth_rate_limits (key, count, expires_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET count = GREATEST(auth_rate_limits.count, 0) + 1, expires_at = LEAST(auth_rate_limits.expires_at, NOW() + INTERVAL '1 hour') RETURNING count, expires_at",
      [key, futureExpiry],
    )
    const row = result?.rows?.[0] ?? result?.[0]
    if (!row) throw new Error('PostgresRateLimitStore.increment: no rows returned')
    return { totalHits: Number(row.count), resetTime: new Date(row.expires_at) }
  }

  async decrement(key: string): Promise<void> {
    await this.client('auth_rate_limits')
      .where({ key })
      .update('count', this.client.raw("GREATEST(count - 1, 0)"))
  }

  async resetKey(key: string): Promise<void> {
    await this.client('auth_rate_limits').where({ key }).delete()
  }

  async resetAll(): Promise<void> {
    await this.client('auth_rate_limits')
      .where('expires_at', '<', new Date())
      .delete()
  }

  /** Periodic cleanup of expired entries — call from a safe context (not per-request). */
  async cleanupExpired(): Promise<number> {
    const result = await this.client('auth_rate_limits')
      .where('expires_at', '<', new Date())
      .delete()
    return Number(result)
  }
}
