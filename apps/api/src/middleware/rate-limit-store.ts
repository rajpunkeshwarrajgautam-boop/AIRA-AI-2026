/**
 * Shared multi-instance rate-limit counter store backed by Neon PostgreSQL.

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

export type RateLimitErrorHandler = (error: unknown) => boolean

function defaultOnError (_error: unknown): boolean {
  return false // re-throw -> fail-closed
}

/** Minimal express-rate-limit v7 Store for Neon PostgreSQL. */
export class PostgresRateLimitStore {
  isShared = true as const
  private client: Knex
  /** Namespace prefix (e.g. "signup:") to isolate this limiter's keys in the shared table. */
  readonly namespacePrefix: string
  /** Window duration captured via express-rate-limit v7 init() hook - used for expiry calculation. */
  private _windowMs = 60 * 60 * 1000 // default 1 hour
  /** Error handler called when DB operations fail. Default is fail-closed (re-throws). */
  readonly onError: RateLimitErrorHandler

  constructor (client?: Knex, namespacePrefix: string = '', onError?: RateLimitErrorHandler) {
    this.client = client || db
    this.namespacePrefix = namespacePrefix
    this.onError = onError ?? defaultOnError
  }

  /** Called by express-rate-limit v7 when the limiter is created - captures windowMs. */
  init (options: { windowMs: number }): void {
    this._windowMs = options.windowMs
  }

  async increment (key: string): Promise<IncrementResponse> {
    const now = new Date()
    // Use the limiter's configured windowMs for expiry so each policy has its own TTL.
    const futureExpiry = new Date(now.getTime() + this._windowMs)
    const fullKey = this.namespacePrefix ? `${this.namespacePrefix}:${key}` : key

    try {
      // Atomic upsert with expired-counter reset:
      // - If the existing row's expires_at has passed, atomically reset count to 1 (fresh window).
      // - Otherwise increment normally.
      // - Always extend expires_at by this limiter's windowMs (not hardcoded '1 hour').
      const result = await this.client.raw(
        `INSERT INTO auth_rate_limits (key, count, expires_at) VALUES ($1, 1, $2)
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN auth_rate_limits.expires_at < NOW() THEN 1 ELSE GREATEST(auth_rate_limits.count, 0) + 1 END,
           expires_at = LEAST(
             auth_rate_limits.expires_at,
             NOW() + ($3 || ' milliseconds')::INTERVAL
           )
         RETURNING count, expires_at`,
        [fullKey, futureExpiry, this._windowMs],
      )

      const row = result?.rows?.[0] ?? result?.[0]
      if (!row) throw new Error('PostgresRateLimitStore.increment: no rows returned')
      return { totalHits: Number(row.count), resetTime: new Date(row.expires_at) }

    } catch (error: unknown) {
      const suppressed = this.onError(error)
      if (!suppressed) throw error
      // If onError returns true, we must still return a valid response.
      // Fail-closed means deny the request - express-rate-limit will call our custom handler.
      // Return totalHits=Infinity to force rate-limit rejection.
      return { totalHits: Infinity, resetTime: undefined }
    }
  }

  async decrement (key: string): Promise<void> {
    const fullKey = this.namespacePrefix ? `${this.namespacePrefix}:${key}` : key
    try {
      await this.client('auth_rate_limits')
        .where({ key: fullKey })
        .update('count', this.client.raw("GREATEST(count - 1, 0)"))
    } catch (error: unknown) {
      const suppressed = this.onError(error)
      if (!suppressed) throw error
    }
  }

  async resetKey (key: string): Promise<void> {
    const fullKey = this.namespacePrefix ? `${this.namespacePrefix}:${key}` : key
    try {
      await this.client('auth_rate_limits').where({ key: fullKey }).delete()
    } catch (error: unknown) {
      const suppressed = this.onError(error)
      if (!suppressed) throw error
    }
  }

  /** Reset all counters - bounded by expires_at index, not a full table scan. */
  async resetAll (): Promise<void> {
    await this.client('auth_rate_limits')
      .where('expires_at', '<', new Date())
      .delete()
  }

  /** Periodic cleanup of expired entries with bounded batch size to prevent unbounded scans on large tables. */
  async cleanupExpired (batchSize: number = 1000): Promise<number> {
    let totalDeleted = 0
    let deleted: number

    do {
      // Fetch expired keys first, then delete by key list - avoids LIMIT on DELETE which PG doesn't support.
      const expiredKeys = await this.client('auth_rate_limits')
        .select('key')
        .where('expires_at', '<', new Date())
        .limit(batchSize)

      deleted = 0
      if (expiredKeys.length > 0) {
        await this.client('auth_rate_limits')
          .whereIn('key', expiredKeys.map(k => k.key))
          .delete()
        deleted = expiredKeys.length
      }
      totalDeleted += deleted
    } while (deleted === batchSize)

    return totalDeleted
  }
}
