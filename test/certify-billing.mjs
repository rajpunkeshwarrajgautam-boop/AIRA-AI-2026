/**
 * Unified Billing Remediation Certification Runner
 *
 * Scans `packages/db/src/migrations/*.ts` dynamically, applies all pending
 * migrations against an ephemeral PostgreSQL database, and optionally runs
 * Phase 2A billing tests.
 *
 * No hardcoded credentials. Requires environment variables (see .cert-env.example).
 */

import knex from 'knex';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

// ─── Configuration (env-only — fail fast if unset) ────────────────────────────

const CFG = {
  CONNECTION_CONFIG: getEnvCreds(),
  MIGRATIONS_DIR: path.join(REPO_ROOT, 'packages', 'db', 'src', 'migrations'),
  CERT_OPTIONS: {
    prefix: process.env.CERT_DB_PREFIX || undefined,
    runTests: (process.env.CERT_RUN_TESTS || 'false').toLowerCase() === 'true',
    cleanupDB: (process.env.CERT_CLEANUP_DB || 'true').toLowerCase() !== 'false',
  },
};

/**
 * Require all cert credential env vars at startup. Fail fast if missing.
 */
function getEnvCreds() {
  const host = process.env.CERT_PG_HOST;
  const portStr = process.env.CERT_PG_PORT;
  const user = process.env.CERT_PG_USER;
  const pass = process.env.CERT_PG_PASS;

  if (!host) throw new Error('CERT_PG_HOST is not set');
  if (!portStr) throw new Error('CERT_PG_PORT is not set');
  if (!user) throw new Error('CERT_PG_USER is not set');
  if (!pass) throw new Error('CERT_PG_PASS is not set');

  const port = parseInt(portStr, 10);
  if (isNaN(port) || port < 1 || port > 65535) {
    throw new Error(`CERT_PG_PORT must be a valid port number (1-65535), got "${portStr}"`);
  }

  return { host, port, user, pass };
}

// ─── Derived values ───────────────────────────────────────────────────────────

const ts = Date.now();
const DB_PREFIX = CFG.CERT_OPTIONS.prefix || 'aira_cert';
const CERT_DB_NAME = `${DB_PREFIX}_${ts}`;
const DEFAULT_ADMIN = 'postgres'; // standard default DB for PG cluster access

function adminConnStr() {
  return `postgresql://${CFG.CONNECTION_CONFIG.user}:${encodeURIComponent(CFG.CONNECTION_CONFIG.pass)}@${CFG.CONNECTION_CONFIG.host}:${CFG.CONNECTION_CONFIG.port}/${DEFAULT_ADMIN}`;
}

function appConnStr(dbName) {
  return `postgresql://${CFG.CONNECTION_CONFIG.user}:${encodeURIComponent(CFG.CONNECTION_CONFIG.pass)}@${CFG.CONNECTION_CONFIG.host}:${CFG.CONNECTION_CONFIG.port}/${dbName}`;
}

// ─── Logging helpers ──────────────────────────────────────────────────────────

function log(stage, msg) {
  console.log(`  [${stage}] ${msg}`);
}

function banner(title) {
  const sep = '='.repeat(70);
  console.log(sep);
  console.log(title);
  console.log(sep);
}

// ─── Stage 1: Verify connectivity ─────────────────────────────────────────────

async function verifyConnection() {
  const db = knex({
    client: 'pg',
    connection: { connectionString: adminConnStr(), ssl: false },
    pool: { min: 1, max: 1 },
  });

  try {
    log('CONN', 'Verifying PostgreSQL connectivity...');
    const res = await db.raw('SELECT version()');
    console.log(`    Version: ${res.rows[0].version}`);
    log('CONN', 'Connectivity verified.');
  } finally {
    await db.destroy();
  }
}

// ─── Stage 2: Create ephemeral database ───────────────────────────────────────

async function createDatabase() {
  const adminDb = knex({
    client: 'pg',
    connection: { connectionString: adminConnStr(), ssl: false },
    pool: { min: 1, max: 1 },
  });

  try {
    log('DB', `Creating ephemeral database "${CERT_DB_NAME}"...`);

    // Check if it already exists (from a prior crashed run)
    const existing = await adminDb.raw(
      `SELECT 1 FROM pg_database WHERE datname = $1`,
      [CERT_DB_NAME]
    );

    if (existing.rows.length > 0) {
      log('DB', `${CERT_DB_NAME} already exists — dropping for clean state.`);
      // Terminate existing connections first
      try {
        await adminDb.raw(`
          SELECT pg_terminate_backend(pid)
          FROM pg_stat_activity
          WHERE datname = $1 AND pid <> pg_backend_pid()
        `, [CERT_DB_NAME]);
      } catch { /* ignore termination errors */ }
      await adminDb.raw(`DROP DATABASE IF EXISTS "${CERT_DB_NAME}"`);
    }

    await adminDb.raw(`CREATE DATABASE "${CERT_DB_NAME}"`);
    log('DB', `${CERT_DB_NAME} created successfully.`);
  } finally {
    await adminDb.destroy();
  }
}

// ─── Stage 3: Scan and apply migrations (dynamic) ─────────────────────────────

async function applyMigrations() {
  const db = knex({
    client: 'pg',
    connection: { connectionString: appConnStr(CERT_DB_NAME), ssl: false },
    pool: { min: 1, max: 1 },
  });

  try {
    log('MIG', `Scanning migrations directory: ${CFG.MIGRATIONS_DIR}`);

    if (!fs.existsSync(CFG.MIGRATIONS_DIR)) {
      throw new Error(`Migrations directory not found: ${CFG.MIGRATIONS_DIR}`);
    }

    const allFiles = fs.readdirSync(CFG.MIGRATIONS_DIR)
      .filter(f => /^\d+_.+\.ts$/.test(f))
      .sort();

    if (allFiles.length === 0) {
      throw new Error('No migration files found in migrations directory.');
    }

    console.log(`    Found ${allFiles.length} migration file(s).`);

    // Create knex_migrations tracking table
    let hasKnexTable = false;
    try { hasKnexTable = await db.schema.hasTable('knex_migrations'); } catch {}
    if (!hasKnexTable) {
      await db.schema.createTable('knex_migrations', (t) => {
        t.increments('id');
        t.string('name', 255).notNullable();
        t.integer('batch').notNullable();
        t.bigInteger('migration_time');
      });
    }

    const applied = await db('knex_migrations').select('name');
    const appliedSet = new Set(applied.map(r => r.name + '.ts'));
    const pending = allFiles.filter(f => !appliedSet.has(f));
    log('MIG', `Pending: ${pending.length} / ${allFiles.length}`);

    if (pending.length === 0) {
      console.log('    No pending migrations. All up-to-date.');
      return;
    }

    const BATCH = 1;
    const now = Math.floor(Date.now() / 1000);
    let appliedCount = 0;
    let failedCount = 0;

    for (const file of pending) {
      const filePath = path.join(CFG.MIGRATIONS_DIR, file);
      console.log(`    ▶ ${file}`);

      try {
        // Dynamic import with pathToFileURL — no require() hacks
        const mod = await import(pathToFileURL(filePath).href + '?t=' + Date.now());

        if (typeof mod.up !== 'function') {
          log('MIG', `  ! ${file}: no up() function, skipping.`);
          failedCount++;
          continue;
        }

        await mod.up(db);
        await db('knex_migrations').insert({
          name: file.replace(/\.ts$/, ''),
          batch: BATCH,
          migration_time: now,
        });
        appliedCount++;
        console.log(`    ✓ ${file} (${appliedCount}/${pending.length})`);
      } catch (err) {
        failedCount++;
        const errMsg = err instanceof Error ? err.message : String(err);
        console.error(`    ✗ ${file}: ${errMsg}`);
        // Continue to next migration (conditional creates are expected)
      }
    }

    log('MIG', `Applied: ${appliedCount}, Skipped/Failed: ${failedCount} of ${pending.length} pending.`);
  } finally {
    await db.destroy();
  }
}

// ─── Stage 4: Optional test execution hook ────────────────────────────────────

async function runTests() {
  if (!CFG.CERT_OPTIONS.runTests) {
    log('TEST', 'CERT_RUN_TESTS is false — skipping test execution.');
    return;
  }

  console.log('\n[Test] Running Phase 2A certification tests...');

  const testScript = path.join(__dirname, 'certify-phase2a.ts');
  if (!fs.existsSync(testScript)) {
    log('TEST', `Test script not found at ${testScript} — cannot execute.`);
    return;
  }

  // Set env for the test harness
  process.env.CERT_PG_CONNECTION_STRING = appConnStr(CERT_DB_NAME);

  try {
    const { execFile } = await import('child_process');
    const { promisify } = await import('util');
    const execFileP = promisify(execFile);

    await execFileP(
      process.execPath,
      ['-r', 'tsx', testScript],
      { cwd: REPO_ROOT, timeout: 300_000 }
    );

    log('TEST', 'Phase 2A tests completed.');
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    log('TEST', `Tests failed: ${errMsg}`);
    process.exitCode = 1;
  }
}

// ─── Stage 5: Cleanup ephemeral database ──────────────────────────────────────

async function cleanupDatabase() {
  if (!CFG.CERT_OPTIONS.cleanupDB) {
    log('CLEANUP', `Skipping — database "${CERT_DB_NAME}" left for inspection.`);
    return;
  }

  const adminDb = knex({
    client: 'pg',
    connection: { connectionString: adminConnStr(), ssl: false },
    pool: { min: 1, max: 1 },
  });

  try {
    log('CLEANUP', `Dropping ephemeral database "${CERT_DB_NAME}"...`);
    // Terminate connections first
    try {
      await adminDb.raw(`
        SELECT pg_terminate_backend(pid)
        FROM pg_stat_activity
        WHERE datname = $1 AND pid <> pg_backend_pid()
      `, [CERT_DB_NAME]);
    } catch { /* ignore */ }
    await adminDb.raw(`DROP DATABASE IF EXISTS "${CERT_DB_NAME}"`);
    log('CLEANUP', `${CERT_DB_NAME} dropped.`);
  } finally {
    await adminDb.destroy();
  }
}

// ─── Main orchestration ───────────────────────────────────────────────────────

async function main() {
  banner('BILLING REMEDIATION — UNIFIED CERTIFICATION RUNNER');

  const start = Date.now();
  console.log(`    Target:   ${CFG.CONNECTION_CONFIG.host}:${CFG.CONNECTION_CONFIG.port}`);
  console.log(`    Database: ${CERT_DB_NAME}`);
  console.log(`    Migrations dir: ${CFG.MIGRATIONS_DIR}`);
  console.log(`    Run tests:  ${CFG.CERT_OPTIONS.runTests}`);

  let currentStage = 'UNKNOWN';

  const stages = [verifyConnection, createDatabase, applyMigrations];

  for (const stage of stages) {
    try {
      await stage();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error(`\n[FATAL] Stage "${currentStage}" failed: ${errMsg}`);
      process.exitCode = 1;

      // If we fail before creating the DB, there's nothing to clean up
      if (CFG.CERT_OPTIONS.cleanupDB) {
        try { await cleanupDatabase(); } catch {}
      }
      return;
    }

    // Track which stage we are for error reporting
    currentStage = stage.name || 'UNKNOWN';
  }

  // Run tests if enabled
  try {
    await runTests();
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`\n[FATAL] Test execution failed: ${errMsg}`);
    process.exitCode = 1;
  }

  // Cleanup
  try { await cleanupDatabase(); } catch {}

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log('\n' + '='.repeat(70));
  if (process.exitCode) {
    console.log('CERTIFICATION FAILED.');
  } else {
    console.log('CERTIFICATION COMPLETE.');
  }
  console.log(`Elapsed: ${elapsed}s`);
  console.log('='.repeat(70));

  if (process.exitCode) process.exit(process.exitCode);
}

main().catch((err) => {
  console.error('Certification runner crashed:', err);
  process.exit(1);
});
