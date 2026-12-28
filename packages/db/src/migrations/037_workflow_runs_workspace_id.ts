import type { Knex } from 'knex';

// Migration 037 — add workspace_id to workflow_runs (Gap #8 tenant isolation)
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasColumn('workflow_runs', 'workspace_id'))) {
    await knex.schema.alterTable('workflow_runs', (table) => {
      table.string('workspace_id').nullable();
    });
  }

  // Index creation uses IF NOT EXISTS for safety on re-run
  await knex.schema.raw(
    'CREATE INDEX IF NOT EXISTS idx_workflow_runs_workspace_principal ON workflow_runs (workspace_id, principal_id)'
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('workflow_runs', (table) => {
    table.dropIndex(['workspace_id', 'principal_id'], 'idx_workflow_runs_workspace_principal');
    table.dropColumn('workspace_id');
  });
}
