/**
 * AIRA AI 2026 — Controlled Migration Runner
 *
 * Executes the exact 9 pending production migrations in order with full filename identity
 * verification, advisory lock, Knex ledger coordination, per-migration timeouts,
 * stop-on-first-failure, and no credential logging.
 *
 * Authorized migration set (exact filenames, verified against knex_migrations ledger):
 *   032_workspace_experience.ts
 *   033_billing_invoice_sequences.ts
 *   034_unique_active_subscription_per_customer.ts
 *   035_subscription_cancellation_and_invoice_outbox.ts
 *   036_gst_invoice_compliance_snapshots.ts
 *   037_workflow_runs_workspace_id.ts
 *   038_enterprise_rbac.ts
 *   039_auth_rate_limits.ts
 *   040_otp_challenges.ts
 *
 * Migration 038 down() restriction: applies to down() ONLY (requires NODE_ENV=test,
 * CI_DISPOSABLE_DATABASE=true, DATABASE_URL=ISOLATED_TEST_DATABASE_URL, plus
 * execFileSync assert-disposable-postgres check). up() has NO such restriction and is
 * safe to execute in this runner. Only up() migrations are run by this tool.
 *
 * NOT authorized: remote commit/push/merge, production compute start, production snapshot,
 * production data modification, production deployment. This script prepares and validates
 * the controlled migration sequence; execution against production requires separate owner
 * authorization via --target=production --authorize-production-migration-execution.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import knex, { Knex } from 'knex';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIGRATIONS_DIR = path.resolve(__dirname, '../packages/db/src/migrations');

export const CONTROLLED_MIGRATION_ALLOWLIST = [
  '032_workspace_experience.ts',
  '033_billing_invoice_sequences.ts',
  '034_unique_active_subscription_per_customer.ts',
  '035_subscription_cancellation_and_invoice_outbox.ts',
  '036_gst_invoice_compliance_snapshots.ts',
  '037_workflow_runs_workspace_id.ts',
  '038_enterprise_rbac.ts',
  '039_auth_rate_limits.ts',
  '040_otp_challenges.ts',
] as const;

export const ADVISORY_LOCK_KEY_1 = 1095325257; // 'AIRA' in ASCII
export const ADVISORY_LOCK_KEY_2 = 9999;       // Controlled runner (distinct from migration 032's key 32)
export const LOCK_TIMEOUT = '2s';
export const STATEMENT_TIMEOUT = '5s';

export type ControlledTargetEnvironment = 'production' | 'rehearsal' | 'disposable_test';

export interface ControlledMigrationResult {
  fileName: string;
  applied: boolean;
  status: 'SUCCESS' | 'ALREADY_APPLIED' | 'FAILED' | 'SKIPPED';
  durationMs: number;
  batch?: number;
  error?: string;
}

export interface ControlledRunnerOptions {
  connectionString: string;
  targetEnvironment: ControlledTargetEnvironment;
  authorizeProductionExecution?: boolean;
  migrationsDir?: string;
  customLockTimeout?: string;
  customStatementTimeout?: string;
}

/**
 * Sanitize a connection string for safe logging (redacts password).
 * Never log raw DATABASE_URL or credentials.
 */
function sanitizeConnectionString(connStr: string): string {
  try {
    const parsed = new URL(connStr);
    if (parsed.password) {
      parsed.password = '***REDACTED***';
    }
    return parsed.toString();
  } catch {
    return '[REDACTED_PARSE_FAILURE]';
  }
}

/**
 * Strict CLI argument parser for the controlled migration runner.
 * Enforces exact flag contracts:
 *   --target=production --authorize-production-migration-execution
 *   --target=rehearsal
 *   --target=disposable_test
 */
export function parseControlledRunnerCliArgs(argv: string[]): {
  targetEnv: ControlledTargetEnvironment;
  isProdAuth: boolean;
} {
  if (!argv || argv.length === 0) {
    throw new Error(
      '[CLI_ERROR] Missing required execution target. You must specify exact flags: ' +
      '--target=production --authorize-production-migration-execution | --target=rehearsal | --target=disposable_test'
    );
  }

  let targetEnv: ControlledTargetEnvironment | undefined;
  let isProdAuth = false;
  const seenFlags = new Set<string>();

  for (const arg of argv) {
    if (typeof arg !== 'string' || !arg.startsWith('--')) {
      throw new Error(`[CLI_ERROR] Unexpected positional argument "${arg}". Positional arguments are strictly forbidden.`);
    }

    if (seenFlags.has(arg)) {
      throw new Error(`[CLI_ERROR] Duplicate argument "${arg}" detected.`);
    }
    seenFlags.add(arg);

    if (arg === '--authorize-production-migration-execution') {
      isProdAuth = true;
    } else if (arg.startsWith('--target=')) {
      if (targetEnv !== undefined) {
        throw new Error('[CLI_ERROR] Conflicting or multiple --target arguments specified.');
      }
      const val = arg.slice('--target='.length);
      if (val === 'production' || val === 'rehearsal' || val === 'disposable_test') {
        targetEnv = val;
      } else {
        throw new Error(`[CLI_ERROR] Invalid target environment "${val}". Must be exactly "production", "rehearsal", or "disposable_test".`);
      }
    } else {
      throw new Error(`[CLI_ERROR] Unrecognized flag "${arg}". Allowed flags are --target=<environment> and --authorize-production-migration-execution.`);
    }
  }

  if (!targetEnv) {
    throw new Error('[CLI_ERROR] Missing required --target=<environment> flag.');
  }

  if (targetEnv === 'production') {
    if (!isProdAuth) {
      throw new Error(
        '[CLI_ERROR] Target is "production" but mandatory authorization flag ' +
        '"--authorize-production-migration-execution" was not provided. Production execution is rejected.'
      );
    }
  } else if (isProdAuth) {
    throw new Error(
      `[CLI_ERROR] Conflicting options: authorization flag "--authorize-production-migration-execution" ` +
      `is only permitted with --target=production, but target is "${targetEnv}".`
    );
  }

  return { targetEnv, isProdAuth };
}

/**
 * Validate connection string identity for the target environment before connecting.
 * No credentials are logged — host/endpoint/database name only.
 */
export function validateTargetConnectionUrl(targetEnv: ControlledTargetEnvironment, connStr: string): void {
  if (!connStr || typeof connStr !== 'string') {
    throw new Error('[SECURITY_HALT] Connection string is missing or empty.');
  }

  let parsed: URL;
  try {
    parsed = new URL(connStr);
  } catch {
    throw new Error('[SECURITY_HALT] Connection string is not a valid parseable PostgreSQL URL.');
  }

  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, '');
  const endpointPrefix = host.split('.')[0].replace('-pooler', '');

  if (targetEnv === 'production') {
    if (endpointPrefix !== 'ep-withered-art-b36ox90b') {
      throw new Error(
        `[SECURITY_HALT] Target endpoint "${endpointPrefix}" does not match canonical Neon production endpoint "ep-withered-art-b36ox90b".`
      );
    }
    if (!host.endsWith('.neon.tech')) {
      throw new Error(`[SECURITY_HALT] Production hostname "${host}" must reside on the .neon.tech domain.`);
    }
    if (dbName !== 'neondb') {
      throw new Error(`[SECURITY_HALT] Production database name "${dbName}" does not match canonical production database "neondb".`);
    }
  } else if (targetEnv === 'rehearsal') {
    if (!host.endsWith('.neon.tech')) {
      throw new Error(`[SECURITY_HALT] Rehearsal hostname "${host}" must reside on the .neon.tech domain.`);
    }
  } else if (targetEnv === 'disposable_test') {
    const isLocalOrCi = host === '127.0.0.1' || host === 'localhost' || host === 'postgres';
    if (!isLocalOrCi) {
      throw new Error(
        `[SECURITY_HALT] Disposable test target hostname "${host}" is not a recognized local or CI container host (127.0.0.1, localhost, postgres).`
      );
    }
  }
}

/**
 * Full filename identity verification: every allowlist file must exist on disk in the
 * migrations directory. Returns the sorted list of all migration files found on disk.
 */
function verifyAllowlistFilesOnDisk(migrationsDir: string): string[] {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`[CATALOG_HALT] Migrations directory "${migrationsDir}" does not exist. Fail closed.`);
  }

  const filesOnDisk = fs.readdirSync(migrationsDir).filter((f: string) => /^\d+_.+\.ts$/.test(f)).sort();
  if (filesOnDisk.length === 0) {
    throw new Error(`[CATALOG_HALT] No migration files found in "${migrationsDir}". Fail closed.`);
  }

  const missing: string[] = [];
  for (const allowed of CONTROLLED_MIGRATION_ALLOWLIST) {
    if (!filesOnDisk.includes(allowed)) {
      missing.push(allowed);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `[CATALOG_HALT] Missing authorized migration file(s) on disk: ${missing.join(', ')}. Fail closed.`
    );
  }

  return filesOnDisk;
}

/**
 * Create a Knex instance connected to the target database with bounded single-connection pooling.
 */
function createTargetKnex(connStr: string): Knex {
  return knex({
    client: 'pg',
    connection: {
      connectionString: connStr,
      ssl: connStr.includes('neon.tech') || connStr.includes('sslmode=require') || connStr.includes('sslmode=verify-full')
        ? { rejectUnauthorized: true }
        : false,
    },
    pool: {
      min: 1,
      max: 1,
      acquireTimeoutMillis: 30000,
    },
  });
}

/**
 * Execute the controlled migration runner for all allowlist migrations in order.
 *
 * Guarantees:
 *   - Advisory lock provides mutual exclusion against concurrent migration runners
 *   - Knex migrations lock coordinates against standard knex migrate commands
 *   - Each migration runs in its own atomic transaction with SET LOCAL timeouts
 *   - knex_migrations ledger is checked before and updated after each migration
 *   - Stop on first failure: no further migrations are executed after any error
 *   - No credentials are logged at any point
 *   - Migration 038's disposable-DB restriction applies to down() only; up() is unrestricted
 */
export async function executeControlledMigrationRunner(options: ControlledRunnerOptions): Promise<{
  results: ControlledMigrationResult[];
  overallStatus: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  durationMs: number;
}> {
  const startMs = Date.now();
  const lockTimeout = options.customLockTimeout || LOCK_TIMEOUT;
  const stmtTimeout = options.customStatementTimeout || STATEMENT_TIMEOUT;
  const migrationsDir = options.migrationsDir || MIGRATIONS_DIR;

  console.log('========================================================================');
  console.log('  AIRA AI 2026 — CONTROLLED MIGRATION RUNNER');
  console.log('========================================================================');
  console.log(`Target environment: ${options.targetEnvironment.toUpperCase()}`);
  console.log(`Connection: ${sanitizeConnectionString(options.connectionString)}`);
  console.log(`Allowlist: ${CONTROLLED_MIGRATION_ALLOWLIST.length} migration(s)`);
  console.log('');

  // Authorization gate check
  if (options.targetEnvironment === 'production' && !options.authorizeProductionExecution) {
    throw new Error('[SAFETY_BLOCK] Production execution is NOT authorized. Missing explicit --authorize-production-migration-execution flag.');
  }

  // Pre-connection URL identity check
  validateTargetConnectionUrl(options.targetEnvironment, options.connectionString);

  // Verify allowlist files exist on disk (full filename identity)
  const filesOnDisk = verifyAllowlistFilesOnDisk(migrationsDir);
  console.log(`[1/${CONTROLLED_MIGRATION_ALLOWLIST.length + 4}] Full filename identity verified: all ${CONTROLLED_MIGRATION_ALLOWLIST.length} allowlist files present on disk.`);

  // Connect to target database
  const migrationDb = createTargetKnex(options.connectionString);

  let advisoryLockAcquired = false;
  let knexLockAcquired = false;
  const results: ControlledMigrationResult[] = [];

  try {
    // Set session-level bounded locking immediately
    await migrationDb.raw(`SET lock_timeout = '${lockTimeout}'`);
    await migrationDb.raw(`SET statement_timeout = '${stmtTimeout}'`);

    // Database identity check post-connect
    const identRes = await migrationDb.raw(`
      SELECT current_database() as db_name, current_user as db_user, current_setting('server_version') as server_version
    `);
    const ident = identRes.rows[0];
    console.log(`[2/${CONTROLLED_MIGRATION_ALLOWLIST.length + 4}] Target Database Identity: db=${ident.db_name}, user=${ident.db_user}, version=${ident.server_version}`);

    if (options.targetEnvironment === 'production') {
      if (ident.db_name !== 'neondb') {
        throw new Error(`[SAFETY_BLOCK] Target database "${ident.db_name}" does not match canonical production database "neondb".`);
      }
    }

    // Acquire exclusive advisory lock for runner mutual exclusion
    console.log(`[3/${CONTROLLED_MIGRATION_ALLOWLIST.length + 4}] Acquiring session advisory lock (AIRA-CONTROLLED-RUNNER)...`);
    const lockRes = await migrationDb.raw('SELECT pg_try_advisory_lock(?, ?) as acquired', [
      ADVISORY_LOCK_KEY_1,
      ADVISORY_LOCK_KEY_2,
    ]);
    if (!lockRes.rows[0].acquired) {
      throw new Error('[CONCURRENCY_HALT] Could not acquire migration advisory lock. Another migration runner is currently active.');
    }
    advisoryLockAcquired = true;
    console.log('  ✓ Advisory lock acquired (runner mutual exclusion verified).');

    // Check Knex migration lock table exists and has correct structure
    const hasKnexLockTable = await migrationDb.raw(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'knex_migrations_lock'
      ) as exists
    `);
    if (!hasKnexLockTable.rows[0].exists) {
      throw new Error('[KNEX_LOCK_TABLE_MISSING] Table "knex_migrations_lock" does not exist in target database. Fail closed.');
    }

    const lockColsRes = await migrationDb.raw(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'knex_migrations_lock'
    `);
    const lockColNames = new Set(lockColsRes.rows.map((r: { column_name: string }) => r.column_name));
    if (!lockColNames.has('index') || !lockColNames.has('is_locked')) {
      throw new Error(
        `[KNEX_LOCK_TABLE_CORRUPT] Table "knex_migrations_lock" has unexpected structure. Missing required columns "index" and "is_locked" (found: ${Array.from(lockColNames).join(', ')}). Fail closed.`
      );
    }

    const lockStatus = await migrationDb.raw('SELECT index, is_locked FROM knex_migrations_lock WHERE index = 1');
    if (lockStatus.rows.length === 0) {
      throw new Error('[KNEX_LOCK_ROW_MISSING] Table "knex_migrations_lock" lacks required coordination lock row (index = 1). Fail closed.');
    }
    if (lockStatus.rows[0].is_locked === 1) {
      throw new Error('[KNEX_LOCK_ACTIVE] Another Knex migration process is holding knex_migrations_lock (is_locked=1). Aborting.');
    }

    const claimRes = await migrationDb.raw(
      'UPDATE knex_migrations_lock SET is_locked = 1 WHERE is_locked = 0 AND index = 1 RETURNING is_locked'
    );
    if (claimRes.rowCount === 0) {
      throw new Error('[KNEX_LOCK_ACTIVE] Another Knex migration process acquired knex_migrations_lock concurrently. Aborting.');
    }
    knexLockAcquired = true;
    console.log('  ✓ Knex migrations lock acquired (standard Knex runners coordinated and blocked).');

    // Inspect knex_migrations ledger
    console.log(`[4/${CONTROLLED_MIGRATION_ALLOWLIST.length + 4}] Inspecting Knex migration ledger...`);
    const hasKnexMigrations = await migrationDb.raw(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'knex_migrations'
      ) as exists
    `);
    if (!hasKnexMigrations.rows[0].exists) {
      throw new Error('[CATALOG_HALT] knex_migrations table missing from target database. Fail closed.');
    }

    const appliedRows = await migrationDb('knex_migrations').select('id', 'name', 'batch').orderBy('id', 'asc');
    const appliedNames = new Set<string>();
    const seenNames = new Set<string>();
    for (const row of appliedRows) {
      if (seenNames.has(row.name)) {
        throw new Error(`[CATALOG_HALT] Duplicate migration record detected in knex_migrations ledger: "${row.name}". Fail closed.`);
      }
      seenNames.add(row.name);
      if (!row.id || typeof row.batch !== 'number' || row.batch < 0) {
        throw new Error(
          `[CATALOG_HALT] Inconsistent migration record detected in knex_migrations ledger: id=${row.id}, name="${row.name}", batch=${row.batch}. Fail closed.`
        );
      }
      appliedNames.add(row.name);
    }

    console.log(`  Ledger contains ${appliedNames.size} applied migration(s).`);

    // Compute starting batch number
    let nextBatch =
      appliedRows.length > 0
        ? Math.max(...appliedRows.map((r: { batch: number }) => r.batch)) + 1
        : 1;

    // Execute each allowlist migration in order
    console.log(`\n=== EXECUTING ${CONTROLLED_MIGRATION_ALLOWLIST.length} ALLOWLIST MIGRATIONS IN ORDER ===\n`);

    for (let i = 0; i < CONTROLLED_MIGRATION_ALLOWLIST.length; i++) {
      const fileName = CONTROLLED_MIGRATION_ALLOWLIST[i];
      const migrationStartMs = Date.now();

      // Check if already applied in ledger
      if (appliedNames.has(fileName)) {
        console.log(`  [${i + 1}/${CONTROLLED_MIGRATION_ALLOWLIST.length}] ${fileName} — ALREADY APPLIED (skipping)`);
        results.push({
          fileName,
          applied: false,
          status: 'ALREADY_APPLIED',
          durationMs: Date.now() - migrationStartMs,
        });
        continue;
      }

      // Verify file exists on disk (full filename identity re-check)
      if (!filesOnDisk.includes(fileName)) {
        throw new Error(`[CATALOG_HALT] Authorized migration file "${fileName}" missing from filesystem. Fail closed.`);
      }

      // Dynamically import the migration module
      const migrationPath = path.join(migrationsDir, fileName);
      let migrationModule: any;
      try {
        migrationModule = await import(pathToFileURL(migrationPath).href);
      } catch (err: any) {
        throw new Error(`[MIGRATION_LOAD_FAILED] Failed to load "${fileName}": ${err.message}`);
      }

      const upFn = migrationModule.up || (migrationModule.default && migrationModule.default.up);
      if (!upFn || typeof upFn !== 'function') {
        throw new Error(`[MIGRATION_LOAD_FAILED] Migration "${fileName}" exports no up() function.`);
      }

      console.log(`  [${i + 1}/${CONTROLLED_MIGRATION_ALLOWLIST.length}] ${fileName} — executing up() in atomic transaction...`);

      try {
        // Execute migration up() inside a transaction with bounded timeouts.
        // Knex auto-commits when the callback resolves, auto-rolls back on rejection.
        // Do NOT manually COMMIT/ROLLBACK — that conflicts with Knex's lifecycle.
        await migrationDb.transaction(async (trx: Knex.Transaction) => {
          // Apply bounded timeouts on the transaction connection
          await trx.raw(`SET LOCAL lock_timeout = '${lockTimeout}'`);
          await trx.raw(`SET LOCAL statement_timeout = '${stmtTimeout}'`);

          // Execute the migration's up() using the transaction-bound Knex instance
          await upFn(trx);

          // Compute next batch number and insert ledger entry
          const batchRes = await trx.raw(
            'SELECT COALESCE(MAX(batch), 0) + 1 AS next_batch FROM knex_migrations'
          );
          const batchNumber = Number(batchRes.rows[0].next_batch);

          await trx.raw(
            'INSERT INTO knex_migrations (name, batch, migration_time) VALUES (?, ?, NOW())',
            [fileName, batchNumber]
          );

          // Postcondition: verify ledger entry exists before transaction commits
          const ledgerCheck = await trx.raw(
            'SELECT id, name, batch FROM knex_migrations WHERE name = ?',
            [fileName]
          );
          if (ledgerCheck.rows.length === 0) {
            throw new Error(`[LEDGER_FAILED] Migration entry for "${fileName}" was not found in knex_migrations before commit.`);
          }

          console.log(`    ✓ ${fileName} applied successfully (batch ${batchNumber}).`);

          results.push({
            fileName,
            applied: true,
            status: 'SUCCESS',
            batch: batchNumber,
            durationMs: Date.now() - migrationStartMs,
          });

          nextBatch = batchNumber + 1;
        });

        console.log(`    ✓ ${fileName} transaction committed.`);
      } catch (txError: any) {
        console.error(`    ✗ ${fileName} failed:`, txError.message);

        results.push({
          fileName,
          applied: false,
          status: 'FAILED',
          error: txError.message,
          durationMs: Date.now() - migrationStartMs,
        });

        // STOP ON FIRST UNEXPECTED RESULT — re-throw to halt the runner
        throw txError;
      }
    }

    console.log(`\n========================================================================`);
    console.log(`  CONTROLLED MIGRATION RUNNER: ALL ${CONTROLLED_MIGRATION_ALLOWLIST.length} MIGRATIONS COMPLETED`);
    console.log('========================================================================\n');

    return {
      results,
      overallStatus: 'SUCCESS',
      durationMs: Date.now() - startMs,
    };
  } catch (err: any) {
    // If we caught a throw from stop-on-error, results already has the failure recorded
    const hasFailure = results.some((r) => r.status === 'FAILED');
    return {
      results,
      overallStatus: hasFailure ? 'PARTIAL' : 'FAILED',
      durationMs: Date.now() - startMs,
    };
  } finally {
    let lockReleaseError: Error | null = null;

    if (knexLockAcquired) {
      try {
        const releaseRes = await migrationDb.raw(
          'UPDATE knex_migrations_lock SET is_locked = 0 WHERE index = 1 RETURNING is_locked'
        );
        if (releaseRes.rowCount === 0) {
          throw new Error('Lock row with index = 1 not found during release.');
        }
        console.log('  ✓ Knex migrations lock released.');
      } catch (knexUnlockErr: any) {
        console.error('  ! Failed to release knex_migrations_lock:', knexUnlockErr.message);
        lockReleaseError = new Error(
          `[LOCK_RELEASE_OPERATIONAL_FAILURE] Failed to release knex_migrations_lock: ${knexUnlockErr.message}. Manual recovery required.`
        );
      }
    }

    if (advisoryLockAcquired) {
      try {
        await migrationDb.raw('SELECT pg_advisory_unlock(?, ?)', [ADVISORY_LOCK_KEY_1, ADVISORY_LOCK_KEY_2]);
        console.log('  ✓ Advisory lock released.');
      } catch (advErr: any) {
        console.error('  ! Failed to release advisory lock:', advErr.message);
      }
    }

    try {
      await migrationDb.destroy();
    } catch {}

    if (lockReleaseError) {
      throw lockReleaseError;
    }
  }
}

// CLI Entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  async function cliMain() {
    try {
      const { targetEnv, isProdAuth } = parseControlledRunnerCliArgs(process.argv.slice(2));
      const connStr = process.env.DATABASE_URL;

      if (!connStr) {
        console.error('[CLI_ERROR] DATABASE_URL environment variable is required.');
        process.exit(1);
      }

      const result = await executeControlledMigrationRunner({
        connectionString: connStr,
        targetEnvironment: targetEnv,
        authorizeProductionExecution: isProdAuth,
      });

      console.log('\n========================================================================');
      console.log(` RESULT: ${result.overallStatus} in ${result.durationMs}ms`);
      console.log('========================================================================\n');

      for (const r of result.results) {
        console.log(
          `  ${r.status.padEnd(15)} ${r.fileName}` +
            (r.batch ? ` (batch ${r.batch})` : '') +
            ` [${r.durationMs}ms]`
        );
        if (r.error) {
          console.log(`    Error: ${r.error}`);
        }
      }

      process.exit(result.overallStatus === 'SUCCESS' ? 0 : 1);
    } catch (err: any) {
      console.error('\n✗ Controlled Migration Runner Failed:', err.message);
      process.exit(1);
    }
  }

  cliMain();
}
