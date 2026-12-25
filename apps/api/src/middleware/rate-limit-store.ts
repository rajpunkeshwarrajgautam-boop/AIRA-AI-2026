/**
 * Shared multi-instance rate-limit counter store backed by Neon PostgreSQL.
 *
 * Implements express-rate-limit v7's Store interface (Promise-based).
 * Each limiter gets its own PostgresRateLimitStore instance with a unique namespace prefix,
 * so counters are isolated per policy while sharing the same Neon PostgreSQL table.
 * express-rate-limit v7 validates at creation time that no Store is reused across limiters.
 */

import type { Knex } from 'knex'
import { db } from '../../../../packages/db/src/index.js'

interface IncrementResponse {
  totalHits: number
  resetTime: Date | undefined
}

/** Minimal express-rate-limit v7 Store for Neon PostgreSQL. */
export class PostgresRateLimitStore {
  isShared = true as const
  private client: Knex
  /** Namespace prefix (e.g. "signup:") to isolate this limiter's keys in the shared table. */
  readonly namespacePrefix: string
  /** Window duration captured via express-rate-limit v7 init() hook — used for expiry calculation. */
  private _windowMs = 60 * 60 * 1000 // default 1 hour

  constructor (client?: Knex, namespacePrefix: string = '') {
    this.client = client || db
    this.namespacePrefix = namespacePrefix
  }

  /** Called by express-rate-limit v7 when the limiter is created — captures windowMs. */
  init (options: { windowMs: number }): void {
    this._windowMs = options.windowMs
  }

  async increment (key: string): Promise<IncrementResponse> {
    const now = new Date()
    // Use the limiter's configured windowMs for expiry so each policy has its own TTL.
    const futureExpiry = new Date(now.getTime() + this._windowMs)
    const fullKey = this.namespacePrefix ? `${this.namespacePrefix}:${key}` : key

    // Atomic upsert: INSERT fresh or ON CONFLICT DO UPDATE with GREATEST for safe concurrent increments.
    // Uses ? positional placeholders — $1/$2 would be interpreted as named params by Knex.raw().
    const result = await this.client.raw(
      "INSERT INTO auth_rate_limits (key, count, expires_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET count = GREATEST(auth_rate_limits.count, 0) + 1, expires_at = LEAST(auth_rate_limits.expires_at, NOW() + INTERVAL '1 hour') RETURNING count, expires_at",
      [fullKey, futureExpiry],
    )

    const row = result?.rows?.[0] ?? result?.[0]
    if (!row) throw new Error('PostgresRateLimitStore.increment: no rows returned')
    return { totalHits: Number(row.count), resetTime: new Date(row.expires_at) }
  }

  async decrement (key: string): Promise<void> {
    const fullKey = this.namespacePrefix ? `${this.namespacePrefix}:${key}` : key
    await this.client('auth_rate_limits')
      .where({ key: fullKey })
      .update('count', this.client.raw("GREATEST(count - 1, 0)"))
  }

  async resetKey (key: string): Promise<void> {
    const fullKey = this.namespacePrefix ? `${this.namespacePrefix}:${key}` : key
    await this.client('auth_rate_limits').where({ key: fullKey }).delete()
  }

  async resetAll (): Promise<void> {
    // Cleanup only expired entries (bounded by expires_at index) — not all rows.
    await this.client('auth_rate_limits')
      .where('expires_at', '<', new Date())
      .delete()
  }

  /** Periodic cleanup of expired entries — call from a safe context (not per-request). */
  async cleanupExpired (): Promise<number> {
    const result = await this.client('auth_rate_limits')
      .where('expires_at', '<', new Date())
      .delete()
    return Number(result)
  }
}
