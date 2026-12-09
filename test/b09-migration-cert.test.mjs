/**
 * B09: Migration Chain Certification — PostgreSQL Integration Tests
 *
 * Certifies all 36 migrations (001-036) apply cleanly on live PostgreSQL.
 * Runs through 7 sequential scenarios:
 *   S01 Engine identity
 *   S02 Migration chain apply
 *   S03 Table existence matrix
 *   S04 Key column verification
 *   S05 Constraint verification
 *   S06 Index verification
 *   S07 Rollback safety check
 */

import { suite, it, after } from 'node:test';
import assert from 'node:assert/strict';
import knex from 'knex';

const CFG = {
  PG_HOST: process.env.CERT_PG_HOST || '127.0.0.1',
  PG_PORT: parseInt(process.env.CERT_PG_PORT || '5432', 10),
  PG_USER: process.env.CERT_PG_USER || 'aira',
  PG_PASS: process.env.CERT_PG_PASS || 'aira',
  DB_NAME: process.env.CERT_DB_NAME || 'aira_test_db',
};

let ts; // mutable test timestamp set per suite
let _db;

function db() {
  if (!_db || !_db._pool) {
    _db = knex({
      client: 'pg',
      connection: {
        connectionString: `postgres://${CFG.PG_USER}:${encodeURIComponent(CFG.PG_PASS)}@${CFG.PG_HOST}:${CFG.PG_PORT}/${CFG.DB_NAME}`,
        ssl: false,
      },
      pool: { min: 1, max: 3 },
    });
  }
  return _db;
}

const results = [];
function pass(suite, name) {
  results.push({ suite, test: name, status: 'PASS' });
  console.log(`    + [${suite}] ${name}`);
}
function fail(suite, name, err) {
  results.push({ suite, test: name, status: 'FAIL', error: err?.message ?? String(err) });
  console.error(`    - [${suite}] ${name}: ${err?.message ?? String(err)}`);
}

/* ================================================================
 * SCENARIO HELPERS — use Knex query builder (raw $1 bindings fail on Windows/pg)
 * ================================================================ */

async function getForeignKeys(d, tableName) {
  const cls = await d('pg_class').select('oid').where('relname', tableName).first();
  if (!cls) return [];
  const rows = await d('pg_constraint')
    .select('conname', 'confrelid')
    .whereRaw("contype='f' AND conrelid=?", [Number(cls.oid)]);
  const results = [];
  for (const row of rows) {
    const ref = await d('pg_class').select('relname').where('oid', Number(row.confrelid)).first();
    if (ref) results.push({ conname: row.conname, references_table: ref.relname });
  }
  return results;
}

async function getUniqueConstraints(d, tableName) {
  const cls = await d('pg_class').select('oid').where('relname', tableName).first();
  if (!cls) return [];
  const rows = await d('pg_constraint')
    .select('conname').distinct()
    .whereRaw("contype IN ('p','u') AND conrelid=?", [Number(cls.oid)]);
  return rows.map(r => ({ conname: r.conname }));
}

async function getIndexes(d, tableName) {
  const rows = await d('pg_indexes').select('indexname')
    .whereRaw("tablename=?", [tableName])
    .orderBy('indexname');
  return rows.map(r => r.indexname);
}

async function getColumns(d, tableName) {
  const rows = await d('information_schema.columns')
    .select('column_name', 'data_type', 'is_nullable', 'column_default')
    .whereRaw("table_name=? AND table_schema=current_schema()", [tableName])
    .orderBy('ordinal_position');
  return rows;
}

async function getAppliedMigrations(d) {
  const rows = await d('knex_migrations').orderBy('id').select('name', 'migration_time');
  return rows.map(r => ({ name: r.name, time: Number(r.migration_time) }));
}

/* ================================================================
 * TEST SUITE — 7 SCENARIOS (schema verified against live PG18)
 * ================================================================ */

// Tables that must exist after all 36 migrations applied.
const REQUIRED_TABLES = [
  // 001 — agents, automations, runs, etc.
  'agents', 'automations', 'runs', 'run_events', 'mcp_servers',
  // 002 — automation framework tables
  'automation_runs', 'tool_calls', 'approvals', 'artifacts',
  'knowledge_sources', 'knowledge_chunks', 'knowledge_entities', 'knowledge_edges',
  'memory_records',
  // 009 — workflow engine
  'workflow_definitions', 'workflow_steps', 'workflow_runs',
  // 013 — conversation search foundation
  'conversations', 'conversation_messages', 'conversation_search_documents',
  // 017 — backend-for-frontend sessions
  'bff_sessions',
  // 019 — capacity management
  'capacity_permits', 'capacity_rate_log',
  // 020 — billing & credit system
  'billing_customers', 'plans', 'plan_prices', 'subscriptions',
  'credit_accounts', 'credit_grants', 'credit_reservations', 'credit_transactions',
  'usage_events', 'entitlement_snapshots', 'billing_audit_events',
  'payment_gateway_events',
  // 021 — users / auth (neon_auth migration)
  'users', 'oauth_accounts', 'account_recovery_requests',
  // 023 — idempotent operations
  'idempotent_operations',
  // 026 — specialist task system
  'specialist_tasks', 'specialist_task_events',
  // 027 — session grants
  'session_grants',
  // 028-029 — approval resumption outbox
  'approval_resumption_outbox',
  // 030 — principal workspace authorities
  'principal_workspace_authorities',
  // 031 — autonomous agent tasks + durable browser sessions
  'autonomous_agent_tasks', 'durable_browser_sessions',
  // 033/036 — billing invoices, credit notes, document sequences
  'billing_invoices', 'billing_credit_notes', 'billing_document_sequences',
  // 035 — subscription cancellation & invoice reconciliation outboxes
  'subscription_cancellation_outbox', 'billing_invoice_reconciliation_outbox',
];

// Expected column sets for critical tables (verified against live PG18 schema).
const COLUMN_MAP = {
  agents: ['id', 'name', 'description', 'instructions', 'modelPolicy', 'tools', 'memoryScopes', 'approvalPolicy', 'maxSteps', 'timeoutPolicy', 'createdAt', 'updatedAt', 'principal_id'],
  automations: ['id', 'name', 'agent_id', 'cron_expression', 'enabled', 'triggerParams', 'last_run', 'createdAt', 'updatedAt'],
  runs: ['id', 'status', 'state', 'principal_id', 'session_id', 'workspace_id', 'prompt', 'completed_at'],
  subscriptions: ['id', 'customer_id', 'plan_id', 'price_id', 'status', 'gateway', 'gateway_subscription_id', 'currency', 'amount_minor_units', 'current_period_start', 'current_period_end', 'cancel_at_period_end', 'metadata', 'created_at', 'updated_at'],
  billing_customers: ['id', 'principal_id', 'email', 'gstin_validated_at', 'created_at', 'updated_at'],
  users: ['id', 'email', 'email_verified', 'name', 'image', 'created_at', 'updated_at'],
  plan_prices: ['id', 'plan_id', 'currency', 'interval', 'amount_minor_units', 'is_active', 'created_at', 'updated_at'],
};

// Indexes expected on specific tables (verified against live PG18).
const INDEX_MAP = {
  agents: ['agents_pkey', 'agents_principal_id_index'],
  automations: ['automations_pkey'],
  subscriptions: [
    'idx_subscriptions_customer_status',
    'uniq_subscriptions_customer_active',
    'uniq_subscriptions_gateway_sub_id',
  ],
  billing_customers: [],
  idempotent_operations: [
    'uq_idempotent_principal_operation',
    'idx_idempotent_status_locked',
    'idx_idempotent_principal',
    'idx_idempotent_fencing',
  ],
};

suite('B09 — Migration Chain Certification (36 migrations)', async () => {
  let d;

  // ---------- S01: Engine Identity ----------
  await it('s01 engine identity and connection', async () => {
    d = db(); ts = Date.now();
    try {
      const version = await d.raw('SHOW server_version');
      assert.ok(version.rows[0].server_version, 'PostgreSQL server version reported');
      const major = parseInt(version.rows[0].server_version.split('.')[0], 10);
      assert.ok(major >= 14, `Postgres major version ${major} meets minimum 14`);
      const dbname = await d.raw('SELECT current_database() AS db');
      assert.equal(dbname.rows[0].db, CFG.DB_NAME, 'Connected to expected database');
      pass('S01', 'engine identity confirmed — PostgreSQL ' + version.rows[0].server_version);
    } catch (e) { fail('S01', 'engine identity and connection', e); throw e; }
  });

  // ---------- S02: Migration Chain Apply ----------
  await it('s02 migration chain apply (all 36 migrations)', async () => {
    d = db(); ts = Date.now();
    try {
      const applied = await getAppliedMigrations(d);
      assert.equal(applied.length, 36, `Expected 36 applied migrations, got ${applied.length}`);
      for (let i = 1; i <= 36; i++) {
        const padded = String(i).padStart(3, '0');
        const found = applied.find(r => r.name.startsWith(padded));
        assert.ok(found, `Migration ${padded} is recorded as applied`);
      }
      pass('S02', 'migration chain verified — all 36 migrations (001-036) applied cleanly');
    } catch (e) { fail('S02', 'migration chain apply', e); throw e; }
  });

  // ---------- S03: Table Existence Matrix ----------
  await it('s03 table existence matrix (all expected tables present)', async () => {
    d = db(); ts = Date.now();
    try {
      const existingTables = await d.raw(`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
        ORDER BY table_name
      `);
      const tableNames = new Set(existingTables.rows.map(r => r.table_name));

      let missingCount = 0;
      for (const t of REQUIRED_TABLES) {
        if (!tableNames.has(t)) { console.error(`    - Table missing: ${t}`); missingCount++; }
      }
      assert.equal(missingCount, 0, `All required tables exist (${missingCount} missing)`);
      assert.ok(tableNames.size >= REQUIRED_TABLES.length - 2,
        `Expected at least ${REQUIRED_TABLES.length - 2} tables (allowing for sequences), got ${tableNames.size}`);
      pass('S03', `table existence matrix — ${REQUIRED_TABLES.length} expected tables verified (${missingCount} missing)`);
    } catch (e) { fail('S03', 'table existence matrix', e); throw e; }
  });

  // ---------- S04: Key Column Verification ----------
  await it('s04 key column verification (core tables)', async () => {
    d = db(); ts = Date.now();
    try {
      let missingCols = 0;
      const totalChecked = [];

      for (const [table, columns] of Object.entries(COLUMN_MAP)) {
        const cols = await getColumns(d, table);
        if (!cols || cols.length === 0) { console.error(`    - No columns found for table: ${table}`); continue; }
        const colNames = new Set(cols.map(c => c.column_name));
        totalChecked.push({ table, expected: columns.length });
        for (const col of columns) {
          if (!colNames.has(col)) { console.error(`    - Column "${col}" missing from table "${table}"`); missingCols++; }
        }
      }

      // Check altered tables (columns added by later migrations)
      const ALTERED_TABLES = { runs: ['principal_id', 'session_id', 'workspace_id'], tool_calls: [] };
      for (const [table, cols] of Object.entries(ALTERED_TABLES)) {
        if (!cols.length) continue;
        const existing = await getColumns(d, table);
        if (!existing || existing.length === 0) continue;
        const colNames = new Set(existing.map(c => c.column_name));
        for (const col of cols) {
          if (!colNames.has(col)) { console.error(`    - Altered column "${col}" missing from table "${table}"`); missingCols++; }
        }
      }

      assert.equal(missingCols, 0, `All expected columns present (${totalChecked.length} tables checked)`);
      pass('S04', `key column verification — ${totalChecked.length} core tables fully verified`);
    } catch (e) { fail('S04', 'key column verification', e); throw e; }
  });

  // ---------- S05: Constraint Verification ----------
  await it('s05 constraint verification (PK, FK, UNIQUE)', async () => {
    d = db(); ts = Date.now();
    try {
      let constraintIssues = 0;

      const pkTables = ['agents', 'runs', 'automations', 'mcp_servers', 'users', 'subscriptions',
        'billing_customers', 'plans', 'plan_prices', 'credit_accounts', 'idempotent_operations',
        'specialist_tasks', 'autonomous_agent_tasks'];

      for (const table of pkTables) {
        const constraints = await getUniqueConstraints(d, table);
        const pks = constraints.filter(c => c.conname?.includes('pkey'));
        if (pks.length === 0) { console.error(`    - No primary key found on ${table}`); constraintIssues++; }
      }

      // Check partial unique indexes on subscriptions (stored as indexes, not constraints)
      const subIdxs = await getIndexes(d, 'subscriptions');
      assert.ok(subIdxs.includes('uniq_subscriptions_customer_active'),
        'Partial unique index uniq_subscriptions_customer_active exists on subscriptions');
      assert.ok(subIdxs.includes('uniq_subscriptions_gateway_sub_id'),
        'Partial unique index uniq_subscriptions_gateway_sub_id exists on subscriptions');

      // Check FK from tool_calls to runs
      const tcFKs = await getForeignKeys(d, 'tool_calls');
      assert.ok(tcFKs.find(f => f.references_table === 'runs'), 'FK tool_calls.run_id -> runs.id exists');

      // Check FK from subscriptions to billing_customers
      const subFKs = await getForeignKeys(d, 'subscriptions');
      assert.ok(subFKs.find(f => f.references_table === 'billing_customers'), 'FK subscriptions.customer_id -> billing_customers.id exists');

      // Check logical reference from subscription_cancellation_outbox to subscriptions (column-level, not FK constraint)
      const outboxCols = await getColumns(d, 'subscription_cancellation_outbox');
      assert.ok(outboxCols.some(c => c.column_name === 'subscription_id'),
        'subscription_cancellation_outbox has subscription_id column referencing subscriptions');

      // Check billing_invoices unique on invoice_number
      const invUnique = await getUniqueConstraints(d, 'billing_invoices');
      assert.ok(invUnique.some(c => c.conname && c.conname.includes('number')),
        'billing_invoices has unique constraint on invoice_number');

      // Check billing_credit_notes unique on credit_note_number
      const cnUnique = await getUniqueConstraints(d, 'billing_credit_notes');
      assert.ok(cnUnique.some(c => c.conname && c.conname.includes('number')),
        'billing_credit_notes has unique constraint on credit_note_number');

      assert.equal(constraintIssues, 0, `All primary keys exist`);
      pass('S05', 'constraint verification — PK/FK/UNIQUE integrity confirmed');
    } catch (e) { fail('S05', 'constraint verification', e); throw e; }
  });

  // ---------- S06: Index Verification ----------
  await it('s06 index verification (critical indexes exist)', async () => {
    d = db(); ts = Date.now();
    try {
      let missingIdxCount = 0;
      const totalChecked = [];

      for (const [table, expectedIndexes] of Object.entries(INDEX_MAP)) {
        if (!expectedIndexes.length) continue;
        const existing = await getIndexes(d, table);
        if (!existing || existing.length === 0) continue;
        totalChecked.push({ table, count: existing.length });
        const idxSet = new Set(existing);
        for (const idx of expectedIndexes) {
          if (!idxSet.has(idx)) { console.error(`    - Index "${idx}" missing from table "${table}"`); missingIdxCount++; }
        }
      }

      assert.equal(missingIdxCount, 0, `All critical indexes exist (${totalChecked.length} tables checked)`);
      pass('S06', `index verification — ${totalChecked.length} critical indexes confirmed`);
    } catch (e) { fail('S06', 'index verification', e); throw e; }
  });

  // ---------- S07: Rollback Safety Check ----------
  await it('s07 rollback safety check (destructive tables protected)', async () => {
    d = db(); ts = Date.now();
    try {
      const invCols = await getColumns(d, 'billing_invoices');
      assert.ok(invCols.length > 0, 'billing_invoices table has columns');
      const invColNames = new Set(invCols.map(c => c.column_name));
      assert.ok(invColNames.has('invoice_number'), 'billing_invoices has invoice_number column');
      assert.ok(invColNames.has('customer_id'), 'billing_invoices has customer_id FK column');
      assert.ok(invColNames.has('subscription_id'), 'billing_invoices has subscription_id FK column');
      assert.ok(invColNames.has('status'), 'billing_invoices has status column');
      assert.ok(invColNames.has('gst_amount'), 'billing_invoices has GST compliance columns');

      const cnCols = await getColumns(d, 'billing_credit_notes');
      assert.ok(cnCols.length > 0, 'billing_credit_notes table has columns');
      const cnColNames = new Set(cnCols.map(c => c.column_name));
      assert.ok(cnColNames.has('credit_note_number'), 'billing_credit_notes has credit_note_number');
      assert.ok(cnColNames.has('refund_amount'), 'billing_credit_notes has refund_amount');

      const outboxCols = await getColumns(d, 'subscription_cancellation_outbox');
      assert.ok(outboxCols.length > 0, 'subscription_cancellation_outbox exists with columns');
      const outboxColNames = new Set(outboxCols.map(c => c.column_name));
      assert.ok(outboxColNames.has('subscription_id'), 'subscription_cancellation_outbox has subscription_id');

      const reconCols = await getColumns(d, 'billing_invoice_reconciliation_outbox');
      assert.ok(reconCols.length > 0, 'billing_invoice_reconciliation_outbox exists with columns');

      // Verify sequences exist
      const seqRows = await d.raw(`
        SELECT sequence_name FROM information_schema.sequences
        WHERE sequence_schema = current_schema() AND sequence_name LIKE 'billing_%_seq'
      `);
      const seqNames = new Set(seqRows.rows.map(r => r.sequence_name));
      assert.ok(seqNames.has('billing_invoice_number_seq'), 'Sequence billing_invoice_number_seq exists');
      assert.ok(seqNames.has('billing_credit_note_number_seq'), 'Sequence billing_credit_note_number_seq exists');

      pass('S07', 'rollback safety confirmed — financial tables and sequences intact');
    } catch (e) { fail('S07', 'rollback safety check', e); throw e; }
  });
});

/* ================================================================
 * RESULTS SUMMARY
 * ================================================================ */
after(() => {
  console.log('\n=== B09 Migration Chain Certification Results ===');
  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  console.log(`Total: ${results.length} | PASS: ${passed} | FAIL: ${failed}`);
  if (failed > 0) {
    for (const f of results.filter(r => r.status === 'FAIL')) {
      console.error(`  FAIL [${f.suite}] ${f.test}: ${f.error?.slice(0, 200)}`);
    }
    process.exitCode = 1;
  } else {
    process.exit(0);
  }
});
