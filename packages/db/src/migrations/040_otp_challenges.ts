/**
 * Migration 040 — otp_challenges table for email OTP verification flow.
 *
 * Stores one-time password challenges during the sign-up flow:
 * - key: lowercased email (e.g. "otp:user@example.com")
 * - code_hash: SHA-256 hash of the plaintext OTP code
 * - expires_at: 5-minute TTL from challenge creation
 * - attempts: counter bounded to 5 max
 */

import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('otp_challenges'))) {
    await knex.schema.createTable('otp_challenges', (table) => {
      table.string('key').primary().collate('default')
      table.string('code_hash', 64).notNullable()
      table.timestamp('expires_at', { useTz: true }).notNullable()
      table.integer('attempts').notNullable().unsigned().defaultTo(0)
    })

    // B-tree index for bounded cleanup of expired challenges
    await knex.schema.raw(
      'CREATE INDEX IF NOT EXISTS idx_otp_challenges_expires ON otp_challenges (expires_at)'
    )
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('otp_challenges')
}
