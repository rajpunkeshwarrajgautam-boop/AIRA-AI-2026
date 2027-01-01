import knex from 'knex';
import * as path from 'path';
import * as fs from 'fs';
import { pathToFileURL } from 'url';

const DATABASE_URL = 'postgres://aira:aira@localhost:5433/aira_rehearsal';
const migrationsDir = path.resolve('packages/db/src/migrations');

/**
 * Reject production and staging database connections before any write.
 * This script must only ever run against isolated rehearsal databases.
 */
function rejectProductionAndStaging(connStr: string): void {
  if (!connStr || typeof connStr !== 'string') {
    throw new Error('[SAFETY_BLOCK] DATABASE_URL is missing or empty.');
  }

  let parsed: URL;
  try {
    parsed = new URL(connStr);
  } catch {
    throw new Error('[SAFETY_BLOCK] DATABASE_URL is not a valid parseable PostgreSQL URL.');
  }

  const host = parsed.hostname.toLowerCase();
  const endpointPrefix = host.split('.')[0].replace('-pooler', '');

  // Production Neon endpoint
  if (endpointPrefix === 'ep-withered-art-b36ox90b' || host.includes('old-sky-50952395')) {
    throw new Error(`[SAFETY_BLOCK] Refusing to connect to production Neon endpoint "${host}". This script only targets isolated rehearsal databases.`);
  }

  // Staging Neon endpoint
  if (endpointPrefix === 'ep-shiny-bird-b3xundyt' || host.includes('mute-frost-50372225')) {
    throw new Error(`[SAFETY_BLOCK] Refusing to connect to staging Neon endpoint "${host}". This script only targets isolated rehearsal databases.`);
  }

  // Must be local/container host for rehearsal
  const isLocal = host === '127.0.0.1' || host === 'localhost' || host === 'postgres';
  if (!isLocal) {
    throw new Error(`[SAFETY_BLOCK] Unrecognized host "${host}". This script only targets isolated rehearsal databases (localhost/127.0.0.1/postgres).`);
  }
}

const BASELINE_MIGRATIONS = [
  '001_initial_schema',
  '002_certification_schema',
  '003_phase3_2_schema',
  '004_phase3_3_schema',
  '005_phase3_3_run_event_sequence',
  '006_phase3_3_runs_artifacts_compat',
  '007_phase3_3_task5_recovery',
  '008_phase3_3_task6_identity',
  '009_workflow_engine_schema',
  '010_workflow_runs_artifacts',
  '011_tool_gateway_schema',
  '012_runs_prompt_text',
  '013_conversation_search_foundation',
  '014_conversation_search_pgvector',
  '015_conversation_search_tenant_ids',
  '016_knowledge_memory_principal_isolation',
  '017_durable_bff_sessions',
  '018_add_principal_id_to_agents',
  '019_capacity_guard_schema',
  '020_commercial_billing_ledger',
  '021_direct_oauth_identity_model',
  '022_migrate_legacy_oauth_accounts',
  '023_idempotent_operations',
  '024_reconcile_runs_prompt_text',
  '025_reconcile_tool_calls_schema',
  '026_specialist_durable_execution_schema',
  '027_atomic_approval_decisions',
  '028_approval_resumption_outbox',
  '029_authoritative_approval_resumption_targets',
  '030_principal_workspace_authority',
  '031_autonomous_agent_tasks',
  '032_reconcile_workflow_run_artifacts',
];

const db = knex({
  client: 'pg',
  connection: DATABASE_URL,
  ssl: false,
  pool: { min: 0, max: 5 },
});

async function ensureTrackingTables() {
  await db.schema.createTableIfNotExists('knex_migrations', (table) => {
    table.increments('id').primary();
    table.string('name', 255);
    table.integer('batch');
    table.timestamp('migration_time', { useTz: true });
  });
  await db.schema.createTableIfNotExists('knex_migrations_lock', (table) => {
    table.integer('index').primary();
    table.integer('is_locked');
  });
  const lockCount = await db('knex_migrations_lock').count('* as count').first();
  if (Number(lockCount?.count || 0) === 0) {
    await db('knex_migrations_lock').insert({ index: 1, is_locked: 0 });
  }
}

async function getAppliedNames(): Promise<Set<string>> {
  const rows = await db('knex_migrations').select('name');
  return new Set(rows.map((r) => String(r.name)));
}

async function applyMigration(name: string, batch: number): Promise<void> {
  const files = fs.readdirSync(migrationsDir).filter((f) => f.startsWith(name + '.') || f === name + '.ts');
  if (files.length === 0) throw new Error(`Migration file not found for ${name}`);
  const file = path.join(migrationsDir, files[0]);
  console.log(`\n=== Applying migration: ${name} ===`);
  console.log(`File: ${file}`);

  const mod = await import(pathToFileURL(file).href);
  if (!mod.up || typeof mod.up !== 'function') {
    throw new Error(`Migration ${name} does not export up() function`);
  }

  await mod.up(db);

  const existing = await db('knex_migrations').where({ name }).first();
  if (!existing) {
    await db('knex_migrations').insert({
      name,
      batch,
      migration_time: new Date(),
    });
    console.log(`  Recorded ${name} in knex_migrations (batch ${batch})`);
  } else {
    console.log(`  ${name} already in knex_migrations, skipping record`);
  }

  console.log(`  Migration ${name} applied successfully`);
}

async function main() {
  try {
    // Safety: reject production/staging databases before any write
    rejectProductionAndStaging(DATABASE_URL);

    await ensureTrackingTables();
    console.log('Tracking tables ensured');

    const appliedBefore = await getAppliedNames();
    console.log(`Already applied: ${[...appliedBefore].join(', ') || '(none)'}`);

    let batch = 1;
    const existingBatches = await db('knex_migrations').max('batch as maxBatch').first();
    if (existingBatches?.maxBatch !== null && existingBatches?.maxBatch !== undefined) {
      batch = Number(existingBatches.maxBatch) + 1;
    }

    for (const name of BASELINE_MIGRATIONS) {
      if (appliedBefore.has(name)) {
        console.log(`Skipping ${name} (already applied)`);
        continue;
      }
      await applyMigration(name, batch);
      batch += 1;
    }

    const afterBaseline = await getAppliedNames();
    console.log(`\n=== After baseline: ${afterBaseline.size} migrations applied ===`);

    if (afterBaseline.size !== 32) {
      throw new Error(`Expected 32 baseline migrations, got ${afterBaseline.size}`);
    }
    console.log('BASELINE VERIFIED: 32/32 migrations applied');
  } catch (error) {
    console.error('BASELINE MIGRATION FAILED:', error.message);
    process.exit(1);
  } finally {
    await db.destroy();
  }
}

main();
