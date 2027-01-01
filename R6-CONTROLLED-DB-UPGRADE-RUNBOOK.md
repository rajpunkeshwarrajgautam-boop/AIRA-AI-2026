# R6 Controlled Production DB Upgrade Runbook

**Date**: 2026-12-31
**Repository**: `rajpunkeshwarrajgautam-boop/AIRA-AI-2026`
**Working Directory**: `D:\AIRA-DEPENDENCY-CERT`
**Release**: R5 production promotion (PR #251: staging → prod-release)
**Status**: R6_PREFLIGHT_PENDING — all preflight prerequisites verified, owner authorization required before execution

---

## 1. Purpose

Controlled upgrade of the production Neon PostgreSQL 18 database from 32 applied migrations to all 41 migrations, in dependency order, with guarded execution, post-migration validation, and documented rollback procedures. This runbook is the execution plan for R6 (Controlled DB Upgrade) gate.

**This document is planning/preparation only. No production operations are authorized by this document alone.**

---

## 2. Prerequisites (Owner Actions)

Before any migration execution, the owner must:

| # | Prerequisite | Owner Action |
|---|-------------|--------------|
| 1 | Start production Neon compute | Production branch `br-shiny-moon-b3vy9xj7` is archived/suspended. Owner must start compute in Neon dashboard before any connection is possible. |
| 2 | Verify exact production project/branch/database/role | Project `old-sky-50952395`, branch `br-shiny-moon-b3vy9xj7` (main), database `neondb`, owner role. Verify read-only via Neon API before migration. |
| 3 | Confirm backup/recovery snapshot | Verify Neon PITR snapshot schedule and retention for project `old-sky-50952395`. Recovery point must exist before migration. |
| 4 | Accept irreversible migration 036 | Migration `036_gst_invoice_compliance_snapshots.ts` is effectively irreversible (adds ~87 columns to billing tables; `down()` cannot safely roll back financial schema changes). Neon PITR-only rollback. Owner must explicitly accept this one-way change. |
| 5 | Confirm all PR #251 CI checks green | Fast CI, Semantic Search CI, Payment durability, browser-viewport, PostgreSQL 18 regression, static-and-security, Staging Validation & Isolation Gate, Deployed staging acceptance, Main/PR certification — all ✅ SUCCESS on staging SHA `3110b4f`. |
| 6 | Verify migration files exist | All 9 pending migration files exist in repository under `knex/migrations/` (or equivalent path). |

---

## 3. Environment Identity (Read-Only, Verified)

| Environment | Project ID | Project Name | PG Version | Branch | Branch State |
|-------------|-----------|-------------|------------|--------|--------------|
| Production | `old-sky-50952395` | aira-ai-2026-production | 18 | `br-shiny-moon-b3vy9xj7` (main) | archived/suspended |
| Staging | `mute-frost-50372225` | aira-ai-2026-staging | 18 | `br-autumn-star-b36dfu5w` (main) | ready/active |

**Production (read-only, as of 2026-12-31):**
- Migration ledger: 32 of 41 applied
- Last applied: `032_reconcile_workflow_run_artifacts.ts` (id=33, batch 8)
- Missing migrations: `032_workspace_experience.ts` (032b), 033, 034, 035, 036, 037, 038, 039, 040 (9 total)
- Migration 029 already applied ✅
- `billing_customers` table EXISTS on production (created by migration 020)
- `billing_invoices` NOT present on production
- Branch write capability: BLOCKED until owner starts compute

**Staging (verified):**
- All 41/41 migrations applied ✅
- `billing_customers`, `billing_invoices`, `billing_credit_notes`, `billing_document_sequences` all exist

---

## 4. Pending Migrations — Exact Nine in Dependency Order

| Order | Migration File | Description | Idempotent Guards | Down() Safety | FK Dependencies |
|-------|---------------|-------------|-------------------|---------------|-----------------|
| 1 | `032_workspace_experience.ts` | workspace_promo_events, guest_migration_ledger, users.onboarded_at | hasTable/hasColumn | Throws (expand-only) | None |
| 2 | `033_billing_invoice_sequences.ts` | billing_document_sequences, billing_invoices | hasTable/hasColumn | Throws | billing_customers (exists) |
| 3 | `034_unique_active_subscription_per_customer.ts` | subscriptions constraints + outbox | hasTable/hasColumn | Safe | billing_customers, subscriptions (exist) |
| 4 | `035_subscription_cancellation_and_invoice_outbox.ts` | cancellation + reconciliation outbox | hasTable/hasColumn | Safe | subscriptions (exist) |
| 5 | `036_gst_invoice_compliance_snapshots.ts` | GST compliance snapshots (~87 columns on billing tables) | hasTable/hasColumn | **IRREVERSIBLE** | billing_customers, billing_invoices, billing_credit_notes (033 creates these) |
| 6 | `037_workflow_runs_workspace_id.ts` | workspace_id column + index on workflow_runs | hasColumn only (no hasTable wrapper) | Safe | workflow_runs (exists from 010) |
| 7 | `038_enterprise_rbac.ts` | enterprise_roles, role_capabilities, org_units, workspace_memberships, sso_provider_configs | hasTable/hasColumn | Safe | None |
| 8 | `039_auth_rate_limits.ts` | auth_rate_limits table | hasTable/hasColumn | Safe | None |
| 9 | `040_otp_challenges.ts` | otp_challenges table | hasTable/hasColumn | Safe | None |

**Migration numbering note:** Two files share prefix "032" (`032_reconcile_workflow_run_artifacts.ts` and `032_workspace_experience.ts`). Knex tracks migrations by full `name` column, not numeric prefix. Both are distinct ledger entries — **no rename required**. `032_reconcile_workflow_run_artifacts.ts` is already applied on production (id=33). `032_workspace_experience.ts` is pending.

---

## 5. Migration 036 — Irreversibility Risk Assessment

**Risk Level: HIGH**

Migration `036_gst_invoice_compliance_snapshots.ts`:
- Adds ~87 columns to `billing_customers`, `billing_invoices`, `billing_credit_notes`
- `down()` cannot safely roll back financial schema changes
- Once applied, rollback requires Neon PITR branch restore only

**Owner acceptance required:** Owner must explicitly accept this one-way change before migration execution.

**Rollback strategy:** If migration 036 or any subsequent migration fails:
1. Stop immediately
2. Do NOT attempt manual rollback of applied migrations without owner authorization
3. Assess which migrations were applied via `SELECT * FROM knex_migrations ORDER BY id`
4. Recovery via Neon PITR branch restore to pre-migration snapshot
5. Re-apply migrations after fixing the failure

---

## 6. Guarded Execution Procedure

Execute migrations one at a time in the exact order above:

```
Step 1: Owner starts production Neon compute (br-shiny-moon-b3vy9xj7)
Step 2: Verify read-only connection to production database
Step 3: Record pre-migration ledger state: SELECT * FROM knex_migrations ORDER BY id
Step 4: For each migration (1→9):
        a. Run single migration
        b. Verify ledger entry recorded
        c. Verify schema postconditions (table counts, FK integrity)
        d. Stop on first unexpected result
Step 5: Record post-migration ledger state: 41/41 entries
Step 6: Run post-migration validation (see Section 8)
```

**Stop conditions:**
- Any migration returns ERROR (not just NOTICE)
- knex_migrations ledger does not reflect applied migration
- FK integrity check fails
- Credit CHECK constraints violated
- Application health check fails after migration

**No ad hoc SQL corrections or manual migration ledger changes without separate owner review.**

---

## 7. Backup and Recovery Prerequisites

| Item | Requirement | Status |
|------|-------------|--------|
| Neon PITR snapshot | Production project `old-sky-50952395` | Verify before execution |
| Snapshot retention | Sufficient window for rollback | Verify before execution |
| Rollback target | Pre-migration production snapshot/branch | Document exact branch ID after compute start |
| Recovery procedure | Neon branch restore from snapshot | Owner-verifiable |

**Rollback fallback:** Vercel alias to prior deployment `dfe337563538335bd2f61c30230064a4a88a2647`, `git revert -m 1 <merge>`, or Neon PITR branch restore.

---

## 8. Post-Migration Validation

After all 9 migrations applied, verify:

```sql
-- Migration ledger completeness
SELECT name, id, batch FROM knex_migrations ORDER BY id;
-- Expected: 41 entries, ids 1-41

-- Table existence for all new structures
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
  AND table_name IN (
    'workspace_promo_events', 'guest_migration_ledger', 'billing_document_sequences',
    'billing_invoices', 'billing_credit_notes', 'subscription_cancellation_outbox',
    'billing_invoice_reconciliation_outbox', 'enterprise_roles', 'role_capabilities',
    'org_units', 'workspace_memberships', 'sso_provider_configs', 'auth_rate_limits',
    'otp_challenges'
  );

-- FK integrity (sample checks)
-- billing_invoices.customer_id → billing_customers(id) ON DELETE RESTRICT
-- billing_invoices.subscription_id → subscriptions(id) ON DELETE RESTRICT
-- billing_credit_notes.customer_id → billing_customers(id) ON DELETE RESTRICT
-- billing_credit_notes.subscription_id → subscriptions(id) ON DELETE RESTRICT

-- Credit CHECK constraints
-- balance_credits >= 0, reserved_credits >= 0

-- Migration 034 preflight (no duplicate active subscriptions per customer)
-- 0 customers with multiple active subscriptions
```

**Application/schema backward compatibility:** All 9 migrations are expand-only (additive) and compatible with the currently live application. Migration 036 adds columns only — no breaking changes to existing tables.

---

## 9. Stop Conditions

| Condition | Action |
|-----------|--------|
| Any migration ERROR | Stop immediately, preserve evidence, notify owner |
| Ledger mismatch | Stop, do not continue, notify owner |
| FK integrity failure | Stop, preserve state, notify owner |
| CHECK constraint violation | Stop, preserve state, notify owner |
| Application health failure post-migration | Stop, consider rollback via Neon PITR, notify owner |
| Owner-requested pause | Stop at current migration, preserve state |

---

## 10. Migration Rehearsal Evidence

**Rehearsal: PRODUCTION_UPGRADE_REHEARSAL_PASS** (2026-12-31)
- Isolated PostgreSQL 18 Docker (`postgres:18-alpine`), port 5433, database `aira_rehearsal`
- All 9 pending migrations applied cleanly with synthetic legacy data
- FK integrity verified across all 63 tables
- Migration 034 preflight passed (0 duplicate active subscriptions)
- Credit CHECK constraints enforced
- All 10 new tables created
- Both billing sequences created
- **No connection to production or staging databases**
- **No production Neon compute started**
- **No historical migrations renamed**

Full evidence: `PRODUCTION-UPGRADE-REHEARSAL.md`

---

## 11. Owner Authorization Checklist

Before R6 execution, owner must confirm:

- [ ] Production Neon compute started (`br-shiny-moon-b3vy9xj7`)
- [ ] Backup/snapshot verified for project `old-sky-50952395`
- [ ] Irreversible migration 036 accepted (one-way change, PITR-only rollback)
- [ ] All 9 migration files verified present in repository
- [ ] PR #251 CI all green (verified ✅)
- [ ] Rollback target documented (prior deployment SHA + Neon branch)
- [ ] Stop conditions acknowledged

**After R6 completes:** Proceed to R7 (Production Promotion — merge PR #251 to prod-release) or R8 (Post-release verification), as owner directs.

---

## 12. Controlled Migration Runner — Failure Recovery

### 12.1 What the Controlled Runner Does

The script `scripts/run-controlled-migration-runner.ts` executes all 9 pending migrations in order with:

- **Full filename identity verification** — every allowlist file must exist on disk before any migration runs
- **Advisory lock** (`pg_try_advisory_lock(1095325257, 9999)`) — prevents concurrent migration runners
- **Knex migrations lock** (`knex_migrations_lock` table) — prevents concurrent Knex `migrate` commands
- **Per-migration atomic transaction** — each `up()` runs in its own transaction with bounded `SET LOCAL` timeouts
- **knex_migrations ledger check** — skips already-applied migrations, verifies no duplicate ledger entries
- **Stop on first failure** — no further migrations execute after any error
- **No credential logging** — `DATABASE_URL` is sanitized before any output

### 12.2 Runner Failure Scenarios and Recovery

| Failure Scenario | Detection | Recovery Action |
|-----------------|-----------|-----------------|
| Advisory lock not acquired | `pg_try_advisory_lock` returns false | Another runner is active. Wait for it to complete or investigate hung process. Do NOT force. |
| Knex migrations lock already held | `is_locked = 1` in `knex_migrations_lock` | Another Knex migration process is active. Wait for completion. Do NOT manually reset `is_locked` without owner authorization. |
| Migration file missing from disk | Allowlist file not found in migrations directory | Fail closed — do not proceed. Verify repository state. |
| Migration `up()` throws inside transaction | Transaction rolled back, ledger NOT updated | Fix the migration code or data issue. Re-run runner — it will skip already-applied migrations and continue from the failure point. |
| Ledger entry missing after commit | Postcondition check fails before commit | Transaction is rolled back automatically. Investigate knex_migrations table integrity. Do NOT manually insert ledger entries. |
| Runner process crashes mid-migration | Advisory lock and Knex lock remain held | Release locks manually: `SELECT pg_advisory_unlock_all()` or `UPDATE knex_migrations_lock SET is_locked = 0 WHERE index = 1`. Then re-run runner — it skips already-applied migrations. |
| Partial batch applied (some migrations done, one failed) | knex_migrations shows N of 9 applied | Re-run runner — it skips the N already-applied migrations and continues from migration N+1. Stop conditions still apply. |
| Migration 038 disposable-DB restriction triggered | `down()` requires `NODE_ENV=test`, `CI_DISPOSABLE_DATABASE=true` | This restriction applies to `down()` only. `up()` has NO such restriction and is safe to execute. |

### 12.3 Re-running After Failure

```bash
# 1. Verify no other migration process is active
# 2. Release any stale locks if no process is active:
psql -c "UPDATE knex_migrations_lock SET is_locked = 0 WHERE index = 1"
psql -c "SELECT pg_advisory_unlock_all()"

# 3. Check current ledger state
psql -c "SELECT id, name, batch FROM knex_migrations ORDER BY id"

# 4. Re-run the controlled migration runner
DATABASE_URL=<production-connection-string> npx tsx scripts/run-controlled-migration-runner.ts \
  --target=production --authorize-production-migration-execution
```

The runner is idempotent: already-applied migrations are skipped via `knex_migrations` ledger lookup.

### 12.4 Stop Conditions (Runner-Level)

| Condition | Action |
|-----------|--------|
| Any migration `up()` returns ERROR | Stop immediately. Do not continue to next migration. Preserve evidence. |
| knex_migrations ledger does not match applied migrations | Stop. Do not manually edit ledger. Notify owner. |
| Advisory lock cannot be acquired after 30s | Stop. Another process may be active. |
| Knex migrations lock cannot be claimed | Stop. Another Knex migration may be active. |
| 038 `down()` restriction error (only if down() is ever invoked) | Stop — this is a safety guard. Do not bypass. |

### 12.5 Post-Recovery Validation

After successful recovery and all migrations applied:

```sql
-- Verify all 41 migrations in ledger
SELECT id, name, batch FROM knex_migrations ORDER BY id;

-- Verify all new tables exist
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'workspace_promo_events', 'guest_migration_ledger', 'billing_document_sequences',
    'billing_invoices', 'billing_credit_notes', 'subscription_cancellation_outbox',
    'billing_invoice_reconciliation_outbox', 'enterprise_roles', 'role_capabilities',
    'org_units', 'workspace_memberships', 'sso_provider_configs', 'auth_rate_limits',
    'otp_challenges'
  );

-- Verify FK integrity
-- billing_invoices.customer_id → billing_customers(id) ON DELETE RESTRICT
-- billing_invoices.subscription_id → subscriptions(id) ON DELETE RESTRICT
```

---

**This runbook does not authorize any production mutation. All production operations require separate explicit owner authorization.**