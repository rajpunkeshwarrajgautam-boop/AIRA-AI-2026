/**
 * Migration 039 — auth_rate_limits table for shared multi-instance rate limiting.
 *
 * Atomic counters backed by Neon PostgreSQL so all Vercel serverless instances
 * share the same rate-limit state, eliminating per-instance counter leakage.
 */

import type { Knex } from 'knex'

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('auth_rate_limits'))) {
    await knex.schema.createTable('auth_rate_limits', (table) => {
      table.string('key').primary().collate('default')
      table.integer('count').notNullable().unsigned().defaultTo(1)
      table.timestamp('expires_at', { useTz: true }).notNullable()
    })
  }

  // B-tree index on expires_at for bounded cleanup queries.
  // Uses a regular (non-partial) index because NOW() is STABLE, not IMMUTABLE —
  // PostgreSQL rejects partial indexes with non-immutable predicate functions.
  await knex.schema.raw(
    'CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expires ON auth_rate_limits (expires_at)'
  )
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('auth_rate_limits')
}
