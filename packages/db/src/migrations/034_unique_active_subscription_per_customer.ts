import { Knex } from 'knex';

/**
 * AIRA AI 2026 — Migration 034: Enforce Single Active Subscription per Customer
 * and Provider Subscription Uniqueness
 *
 * Implements:
 * 1. Preflight duplicate check: Fails closed if multiple active subscriptions exist for any customer.
 * 2. Partial unique index: At most one 'active' subscription per customer_id.
 * 3. Composite unique index: Unique (gateway, gateway_subscription_id) where not null.
 *
 * Safety: Uses a non-blocking advisory lock to prevent concurrent migration runs from creating
 * the partial unique index simultaneously (which would cause a serialization failure). The preflight
 * check and index creation run in the same implicit transaction boundary so that if the preflight
 * fails, no index is partially created. Application writes are protected by the resulting constraint;
 * this migration does not attempt to lock out application writes during execution — it relies on the
 * expand-only deployment pattern (no concurrent deploys) and the unique index itself as the final guard.
 */
export async function up(knex: Knex): Promise<void> {
  const hasSubs = await knex.schema.hasTable('subscriptions');
  if (hasSubs) {
    // Acquire a non-blocking advisory lock to serialize against other migration runs.
    // This prevents two concurrent migrations from both passing the preflight and then
    // colliding on CREATE UNIQUE INDEX, which would cause a serialization failure.
    const lockResult = await knex.raw('SELECT pg_try_advisory_lock(2026034)');
    if (!lockResult?.rows?.[0]?.pg_try_advisory_lock) {
      throw new Error(
        'MIGRATION_034_CONCURRENT_BLOCKED: Another migration is running. Retry after the other deployment completes.'
      );
    }

    try {
      // Preflight check: Ensure no customer currently has multiple active subscriptions
      const activeDuplicates = await knex('subscriptions')
        .where('status', 'active')
        .groupBy('customer_id')
        .havingRaw('count(*) > 1')
        .select('customer_id')
        .count('* as count');

      if (activeDuplicates && activeDuplicates.length > 0) {
        throw new Error(
          `MIGRATION_034_PREFLIGHT_FAILED: Found ${activeDuplicates.length} customer(s) with multiple active subscriptions. Historical records must not be deleted automatically.`
        );
      }

      // 1. Create partial unique index: At most one 'active' subscription per customer
      await knex.raw(`
        CREATE UNIQUE INDEX IF NOT EXISTS uniq_subscriptions_customer_active
        ON subscriptions (customer_id)
        WHERE status = 'active';
      `);

      // 2. Create composite unique index: (gateway, gateway_subscription_id) where gateway_subscription_id is not null
      await knex.raw(`
        CREATE UNIQUE INDEX IF NOT EXISTS uniq_subscriptions_gateway_sub_id
        ON subscriptions (gateway, gateway_subscription_id)
        WHERE gateway_subscription_id IS NOT NULL;
      `);
    } finally {
      // Release advisory lock (best-effort — ignore release errors if already released or session ended)
      try {
        await knex.raw('SELECT pg_advisory_unlock(2026034)');
      } catch {}
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  const hasSubs = await knex.schema.hasTable('subscriptions');
  if (hasSubs) {
    // Data-presence guard consistent with migrations 033 and 036.
    // Dropping the partial unique index could allow duplicate active subscriptions,
    // violating financial integrity invariants established by this migration.
    const subCount = await knex('subscriptions').count('* as count').first();
    const count = Number(subCount?.count || 0);
    if (count > 0) {
      throw new Error(
        `MIGRATION_034_ROLLBACK_BLOCKED: subscriptions table contains ${count} record(s). Dropping the active-subscription uniqueness constraint on a populated table risks duplicate active subscriptions and financial integrity violations. Use forward migration or administrative remediation.`
      );
    }

    await knex.raw('DROP INDEX IF EXISTS uniq_subscriptions_customer_active;');
    await knex.raw('DROP INDEX IF EXISTS uniq_subscriptions_gateway_sub_id;');
  }
}
