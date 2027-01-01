import type { Knex } from 'knex';
import { randomUUID } from 'node:crypto';
import process from 'node:process';

// Runtime globals available in Node.js migration environment
// eslint-disable-next-line @typescript-eslint/no-explicit-any

// Dynamic import for child_process (ESM-compatible)
let execFileSync: ((mod: string, args: string[], opts?: any) => void) | null = null;

async function initExecFileSync(): Promise<void> {
  if (!execFileSync) {
    const cp = await import('child_process');
    execFileSync = (cp as any).execFileSync || null;
  }
}

/** Migration 038 — Enterprise RBAC tables for W13.

Creates:
 - enterprise_roles          Role definitions with capability scopes
 - role_capabilities          Junction table (role → capability)
 - org_units                  Organization hierarchy tree
 - workspace_memberships      Principal-to-workspace membership with roles
 - sso_provider_configs       SSO/SAML/OIDC provider configuration
 - enterprise_audit_logs      Audit trail for privileged actions

All tables include workspace_id for tenant isolation.
*/

export async function up(knex: Knex): Promise<void> {
  // ── enterprise_roles ────────────────────────────────────────────────
  if (!(await knex.schema.hasTable('enterprise_roles'))) {
    await knex.schema.createTable('enterprise_roles', (table) => {
      table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
      table.string('workspace_id', 255).notNullable();
      table.string('name', 64).notNullable();
      table.string('display_name', 128).notNullable();
      table.text('description').nullable();
      table.boolean('is_system_role').notNullable().defaultTo(false);
      table.specificType('capability_scopes', 'jsonb').notNullable().defaultTo('{}');
      table.integer('max_members').notNullable().defaultTo(0);
      table.bigInteger('created_at').notNullable();
      table.bigInteger('updated_at').notNullable();

      table.index(['workspace_id', 'name'], 'idx_roles_workspace_name');
      table.unique(['workspace_id', 'name'], { indexName: 'uq_roles_workspace_name' });
      table.check(
        "name IN ('owner','admin','editor','viewer','billing','sso_admin','auditor')",
        [],
        'chk_roles_name_valid'
      );
    });
  }

  // ── role_capabilities (junction) ────────────────────────────────────
  if (!(await knex.schema.hasTable('role_capabilities'))) {
    await knex.schema.createTable('role_capabilities', (table) => {
      table.uuid('role_id').notNullable();
      table.string('capability', 64).notNullable();
      table.bigInteger('created_at').notNullable();

      table.primary(['role_id', 'capability']);
      table.foreign('role_id').references('id').inTable('enterprise_roles').onDelete('CASCADE');
      table.unique(['role_id', 'capability'], { indexName: 'uq_role_capability' });
      table.check(
        "capability IN ('workspace:create','workspace:delete','workspace:settings'," +
          "'user:invite','user:remove','user:role-change','sso:configure','sso:disable'," +
          "'billing:view','billing:manage','audit:read','audit:export','admin:override'," +
          "'plan:upgrade','plan:downgrade')",
        [],
        'chk_cap_valid'
      );
    });
  }

  // ── org_units ───────────────────────────────────────────────────────
  if (!(await knex.schema.hasTable('org_units'))) {
    await knex.schema.createTable('org_units', (table) => {
      table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
      table.string('workspace_id', 255).notNullable();
      table.uuid('parent_id').nullable();
      table.string('name', 128).notNullable();
      table.string('level', 32).notNullable();
      table.specificType('path', 'text[]').notNullable().defaultTo(knex.raw("'{}'::text[]"));
      table.integer('member_count').notNullable().defaultTo(0);
      table.bigInteger('created_at').notNullable();
      table.bigInteger('updated_at').notNullable();

      table.index(['workspace_id', 'level'], 'idx_org_workspace_level');
      table.foreign('parent_id')
        .references('id')
        .inTable('org_units')
        .onDelete('SET NULL');
    });
  }

  // ── workspace_memberships ───────────────────────────────────────────
  if (!(await knex.schema.hasTable('workspace_memberships'))) {
    await knex.schema.createTable('workspace_memberships', (table) => {
      table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
      table.string('workspace_id', 255).notNullable();
      table.string('principal_id', 255).notNullable();
      table.uuid('role_id').notNullable();
      table.string('state', 16).notNullable().defaultTo('active');
      table.string('invited_by', 255).nullable();
      table.bigInteger('joined_at').nullable();
      table.bigInteger('expires_at').nullable();
      table.bigInteger('created_at').notNullable();
      table.bigInteger('updated_at').notNullable();

      table.index(['workspace_id', 'state'], 'idx_memberships_workspace_state');
      table.unique(['workspace_id', 'principal_id'], { indexName: 'uq_memberships_ws_principal' });
      table.foreign('role_id')
        .references('id')
        .inTable('enterprise_roles')
        .onDelete('RESTRICT');
    });
  }

  // ── sso_provider_configs ────────────────────────────────────────────
  if (!(await knex.schema.hasTable('sso_provider_configs'))) {
    await knex.schema.createTable('sso_provider_configs', (table) => {
      table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
      table.string('workspace_id', 255).notNullable();
      table.string('provider_type', 16).notNullable();
      table.string('display_name', 128).notNullable();
      table.string('state', 16).notNullable().defaultTo('inactive');
      // SAML fields
      table.text('idp_entity_id').nullable();
      table.text('idp_sso_url').nullable();
      table.text('idp_cert').nullable();
      table.text('acs_url').nullable();
      // OIDC fields (stored encrypted at rest in production)
      table.text('client_id').nullable();
      table.text('client_secret').nullable();
      table.text('issuer_url').nullable();
      table.text('authorization_endpoint').nullable();
      table.text('token_endpoint').nullable();
      table.text('jwks_uri').nullable();
      // Common fields
      table.specificType('domains', 'text[]').notNullable().defaultTo(knex.raw("'{}'::text[]"));
      table.boolean('auto_provision_users').notNullable().defaultTo(false);
      table.boolean('sync_groups').notNullable().defaultTo(false);
      table.bigInteger('created_at').notNullable();
      table.bigInteger('updated_at').notNullable();

      table.index(['workspace_id', 'state'], 'idx_sso_workspace_state');
    });
  }

  // ── enterprise_audit_logs ───────────────────────────────────────────
  if (!(await knex.schema.hasTable('enterprise_audit_logs'))) {
    await knex.schema.createTable('enterprise_audit_logs', (table) => {
      table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
      table.string('workspace_id', 255).notNullable();
      table.string('action', 64).notNullable();
      table.string('actor_id', 255).notNullable();
      table.string('actor_type', 16).notNullable().defaultTo('principal');
      table.string('target_principal_id', 255).nullable();
      table.string('target_workspace_id', 255).nullable();
      table.specificType('details', 'jsonb').notNullable().defaultTo('{}');
      table.string('ip_address', 45).nullable();
      table.text('user_agent').nullable();
      table.bigInteger('created_at').notNullable();

      table.index(['workspace_id', 'action'], 'idx_audit_workspace_action');
      table.index(['workspace_id', 'created_at'], 'idx_audit_workspace_time');
      table.index(['actor_id', 'created_at'], 'idx_audit_actor_time');
    });
  }

  // ── Seed default enterprise roles and capability mappings ─────────────
  const now = Date.now();
  const DEFAULT_ROLE_MATRIX: Record<string, { displayName: string; description: string; scopes: string[] }> = {
    owner: {
      displayName: 'Owner',
      description: 'Full workspace control with all capabilities.',
      scopes: [
        'workspace:create','workspace:delete','workspace:settings',
        'user:invite','user:remove','user:role-change',
        'sso:configure','sso:disable',
        'billing:view','billing:manage',
        'audit:read','audit:export','admin:override',
        'plan:upgrade','plan:downgrade'
      ]
    },
    admin: {
      displayName: 'Admin',
      description: 'Manage users, billing and audit access.',
      scopes: [
        'workspace:settings','user:invite','user:remove','user:role-change',
        'billing:view','audit:read','audit:export'
      ]
    },
    editor: {
      displayName: 'Editor',
      description: 'Edit workspace settings and invite users.',
      scopes: [
        'workspace:settings','user:invite','billing:view'
      ]
    },
    viewer: {
      displayName: 'Viewer',
      description: 'Read-only access to billing and audit data.',
      scopes: ['billing:view','audit:read']
    },
    billing: {
      displayName: 'Billing Manager',
      description: 'Manage billing and view invoices.',
      scopes: ['billing:view','billing:manage']
    },
    sso_admin: {
      displayName: 'SSO Administrator',
      description: 'Configure and manage SSO/SAML providers.',
      scopes: [
        'sso:configure','sso:disable','user:role-change','audit:read'
      ]
    },
    auditor: {
      displayName: 'Auditor',
      description: 'Read-only access to audit logs.',
      scopes: ['audit:read','audit:export']
    }
  };

  for (const [name, role] of Object.entries(DEFAULT_ROLE_MATRIX)) {
    const roleId = randomUUID();
    await knex('enterprise_roles').insert({
      id: roleId,
      workspace_id: '*',
      name,
      display_name: role.displayName,
      description: role.description,
      is_system_role: true,
      capability_scopes: JSON.stringify(role.scopes),
      max_members: 0,
      created_at: now,
      updated_at: now
    });

    for (const cap of role.scopes) {
      await knex('role_capabilities').insert({
        role_id: roleId,
        capability: cap,
        created_at: now
      });
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  await initExecFileSync();

  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.CI_DISPOSABLE_DATABASE !== 'true' ||
    !process.env.DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.ISOLATED_TEST_DATABASE_URL
  ) {
    throw new Error(
      'Refusing to drop enterprise RBAC tables: verified disposable PostgreSQL certification is required.'
    );
  }

  if (!execFileSync) {
    throw new Error('child_process.execFileSync unavailable in migration environment');
  }

  execFileSync(process.execPath, ['scripts/ci/assert-disposable-postgres.mjs'], { stdio: 'inherit' });
  await knex.schema.dropTableIfExists('enterprise_audit_logs');
  await knex.schema.dropTableIfExists('sso_provider_configs');
  await knex.schema.dropTableIfExists('workspace_memberships');
  await knex.schema.dropTableIfExists('org_units');
  await knex.schema.dropTableIfExists('role_capabilities');
  await knex.schema.dropTableIfExists('enterprise_roles');
}
