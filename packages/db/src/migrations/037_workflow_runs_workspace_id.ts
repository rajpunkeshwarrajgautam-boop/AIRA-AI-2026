import type { Knex } from 'knex';

// Migration 037 — add workspace_id to workflow_runs (Gap #8 tenant isolation)
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('workflow_runs', (table) => {
    table.string('workspace_id').nullable();
    table.index(['workspace_id', 'principal_id'], 'idx_workflow_runs_workspace_principal');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('workflow_runs', (table) => {
    table.dropIndex(['workspace_id', 'principal_id'], 'idx_workflow_runs_workspace_principal');
    table.dropColumn('workspace_id');
  });
}
