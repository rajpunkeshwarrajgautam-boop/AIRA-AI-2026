/** Enterprise Admin API routes for W13 — roles, members, SSO config and audit logs.

 * All endpoints enforce tenant isolation via the NeonAuth principal middleware.
 * Database queries use Knex.js with parameterized statements throughout.
 */

import express from 'express';
import { db } from '../../../packages/db/src/index.js';
import {
  CreateRoleRequestSchema,
  UpdateRoleRequestSchema,
  InviteMemberRequestSchema,
  UpdateMembershipRequestSchema,
  ConfigureSsoRequestSchema,
  DEFAULT_ROLE_MATRIX
} from '../../../src/types/enterprise-admin.js';
import type { CreateRoleRequest, UpdateRoleRequest } from '../../../src/types/enterprise-admin.js';
import { AuthorizationError } from '../../../src/server/rbac/guards.js';

// ── Helpers ────────────────────────────────────────────────────────────────

function respond<T>(res: express.Response, success: boolean, data?: T, error?: string, meta?: Record<string, unknown>) {
  res.status(success ? 200 : 400).json({ success, data, error, meta });
}

/** Sanitize errors before exposing to clients.
 * Logs full details server-side for diagnostics; returns only user-safe messages. */
function sanitizeError(err: unknown, fallback: string): { clientMessage: string } {
  if (err instanceof AuthorizationError) {
    return { clientMessage: err.message }; // Authz errors are already safe
  }
  if (err instanceof Error) {
    console.error('[EnterpriseAdmin] Unhandled error:', err.message, err.stack);
    return { clientMessage: fallback };
  }
  return { clientMessage: typeof err === 'string' ? fallback : fallback };
}

// ── Roles CRUD ─────────────────────────────────────────────────────────────

async function getRoles(workspaceId: string) {
  return db('enterprise_roles')
    .select(
      'id',
      'workspace_id as workspaceId',
      'name',
      'display_name as displayName',
      'description',
      'is_system_role as isSystemRole',
      'capability_scopes as capabilityScopes',
      'max_members as maxMembers',
      'created_at as createdAt',
      'updated_at as updatedAt'
    )
    .where({ workspace_id: workspaceId })
    .orderBy('is_system_role', 'asc')
    .orderBy('name');
}

async function getRole(workspaceId: string, roleId: string) {
  const [row] = await db('enterprise_roles')
    .select(
      'id',
      'workspace_id as workspaceId',
      'name',
      'display_name as displayName',
      'description',
      'is_system_role as isSystemRole',
      'capability_scopes as capabilityScopes',
      'max_members as maxMembers',
      'created_at as createdAt',
      'updated_at as updatedAt'
    )
    .where({ id: roleId, workspace_id: workspaceId });
  return row ?? null;
}

async function getRoleCapabilities(workspaceId: string, roleId: string) {
  const caps = await db('role_capabilities')
    .select('capability')
    .where({ role_id: roleId, workspace_id: workspaceId });
  return caps.map((r: { capability: string }) => r.capability);
}

async function createRole(workspaceId: string, payload: CreateRoleRequest) {
  const now = Date.now();
  const defaultScopes = DEFAULT_ROLE_MATRIX[payload.name] ?? [];
  const scopes = payload.capabilityScopes ?? defaultScopes;

  const roleId = `ent_role_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const [row] = await db('enterprise_roles')
    .insert({
      id: roleId,
      workspace_id: workspaceId,
      name: payload.name,
      display_name: payload.displayName,
      description: payload.description ?? '',
      is_system_role: false,
      capability_scopes: scopes,
      max_members: 0,
      created_at: now,
      updated_at: now
    })
    .returning('*');

  // Insert capabilities if provided
  if (scopes.length > 0) {
    await db('role_capabilities').insert(
      scopes.map((s: string) => ({ role_id: roleId, workspace_id: workspaceId, capability: s }))
    );
  }

  return row;
}

async function updateRole(workspaceId: string, roleId: string, payload: UpdateRoleRequest) {
  const updates: Record<string, unknown> = { updated_at: Date.now() };
  if (payload.displayName !== undefined) updates.display_name = payload.displayName;
  if (payload.description !== undefined) updates.description = payload.description;

  await db('enterprise_roles')
    .where({ id: roleId, workspace_id: workspaceId })
    .update(updates);

  // Update capability scopes if provided
  if (payload.capabilityScopes !== undefined) {
    await db('role_capabilities').where({ role_id: roleId, workspace_id: workspaceId }).delete();
    const inserts = payload.capabilityScopes.map((s: string) => ({
      role_id: roleId,
      workspace_id: workspaceId,
      capability: s
    }));
    if (inserts.length > 0) {
      await db('role_capabilities').insert(inserts);
    }
  }

  return getRole(workspaceId, roleId);
}

// ── Members CRUD ────────────────────────────────────────────────────────────

async function getMembers(workspaceId: string) {
  return db('workspace_memberships')
    .select(
      'id',
      'workspace_id as workspaceId',
      'principal_id as principalId',
      'role_id as roleId',
      'state',
      'invited_by as invitedBy',
      'joined_at as joinedAt',
      'expires_at as expiresAt',
      'created_at as createdAt',
      'updated_at as updatedAt'
    )
    .where({ workspace_id: workspaceId })
    .orderBy('state');
}

async function getMember(workspaceId: string, memberId: string) {
  const [row] = await db('workspace_memberships')
    .select(
      'id',
      'workspace_id as workspaceId',
      'principal_id as principalId',
      'role_id as roleId',
      'state',
      'invited_by as invitedBy',
      'joined_at as joinedAt',
      'expires_at as expiresAt',
      'created_at as createdAt',
      'updated_at as updatedAt'
    )
    .where({ id: memberId, workspace_id: workspaceId });
  return row ?? null;
}

async function inviteMember(workspaceId: string, payload: { email: string; roleId: string }) {
  const now = Date.now();
  const membershipId = `ent_mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  await db('workspace_memberships').insert({
    id: membershipId,
    workspace_id: workspaceId,
    principal_id: '', // Populated after user creation via SSO or email flow
    role_id: payload.roleId,
    state: 'pending',
    invited_by: null,
    joined_at: null,
    expires_at: null,
    created_at: now,
    updated_at: now
  });

  return { id: membershipId, email: payload.email, state: 'pending' };
}

async function updateMember(workspaceId: string, memberId: string, payload: { roleId?: string; state?: string }) {
  const updates: Record<string, unknown> = { updated_at: Date.now() };
  if (payload.roleId !== undefined) updates.role_id = payload.roleId;
  if (payload.state !== undefined) updates.state = payload.state;

  await db('workspace_memberships')
    .where({ id: memberId, workspace_id: workspaceId })
    .update(updates);

  return getMember(workspaceId, memberId);
}

async function removeMember(workspaceId: string, memberId: string) {
  await db('workspace_memberships')
    .where({ id: memberId, workspace_id: workspaceId })
    .delete();
  return { success: true };
}

// ── SSO Config CRUD ────────────────────────────────────────────────────────

async function getSsoConfig(workspaceId: string) {
  const [row] = await db('sso_provider_configs')
    .select('*')
    .where({ workspace_id: workspaceId })
    .orderBy('created_at', 'desc');
  return row ?? null;
}

async function configureSso(workspaceId: string, payload: { providerType: string; displayName?: string | null; idpEntityId?: string | null; idpSsoUrl?: string | null; idpCert?: string | null; acsUrl?: string | null; clientId?: string | null; clientSecret?: string | null; issuerUrl?: string | null; authorizationEndpoint?: string | null; tokenEndpoint?: string | null; jwksUri?: string | null; domains?: string[]; autoProvisionUsers?: boolean; syncGroups?: boolean }) {
  const now = Date.now();

  // Single active config per workspace (idempotent replace pattern)
  await db('sso_provider_configs').where({ workspace_id: workspaceId }).delete();

  const ssoId = `ent_sso_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const [row] = await db('sso_provider_configs').insert({
    id: ssoId,
    workspace_id: workspaceId,
    provider_type: payload.providerType,
    display_name: payload.displayName ?? null,
    state: 'pending',
    idp_entity_id: payload.idpEntityId ?? null,
    idp_sso_url: payload.idpSsoUrl ?? null,
    idp_cert: payload.idpCert ?? null,
    acs_url: payload.acsUrl ?? null,
    client_id: payload.clientId ?? null,
    client_secret: payload.clientSecret ?? null,
    issuer_url: payload.issuerUrl ?? null,
    authorization_endpoint: payload.authorizationEndpoint ?? null,
    token_endpoint: payload.tokenEndpoint ?? null,
    jwks_uri: payload.jwksUri ?? null,
    domains: payload.domains ?? [],
    auto_provision_users: payload.autoProvisionUsers ?? false,
    sync_groups: payload.syncGroups ?? false,
    created_at: now,
    updated_at: now
  }).returning('*');

  return row;
}

// ── Audit Logs ──────────────────────────────────────────────────────────────

async function getAuditLogs(workspaceId: string, limit = 50, offset = 0) {
  const rows = await db('enterprise_audit_logs')
    .select('*')
    .where({ workspace_id: workspaceId })
    .orderBy('created_at', 'desc')
    .limit(limit)
    .offset(offset);

  const total = await db('enterprise_audit_logs')
    .where({ workspace_id: workspaceId })
    .count('* as count')
    .first();

  return { rows, total: Number(total?.count ?? 0) };
}

// ── Audit Log Writer (helper for other routes to record privileged actions) ─

async function writeAuditLog(payload: {
  workspaceId: string;
  action: string;
  actorId: string | null;
  actorType?: string;
  targetPrincipalId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  const now = Date.now();
  await db('enterprise_audit_logs').insert({
    id: `ent_audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    workspace_id: payload.workspaceId,
    action: payload.action,
    actor_id: payload.actorId ?? 'system',
    actor_type: payload.actorType ?? 'principal',
    target_principal_id: payload.targetPrincipalId ?? null,
    details: payload.details ?? {},
    ip_address: payload.ipAddress ?? null,
    user_agent: null,
    created_at: now
  });
}

// ── Router Setup ────────────────────────────────────────────────────────────

export function createEnterpriseAdminRoutes() {
  const router = express.Router();

  // ── Roles CRUD (mounted at /api/enterprise → paths are relative) ──────
  router.get('/roles', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const roles = await getRoles(workspaceId);
      return respond(res, true, roles);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to fetch roles').clientMessage);
    }
  });

  router.get('/roles/:roleId', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const roleId = req.params.roleId as string;
      const role = await getRole(workspaceId, roleId);
      if (!role) return respond(res, false, undefined, 'Role not found');

      const caps = await getRoleCapabilities(workspaceId, (role as any).id);
      return respond(res, true, { ...role, capabilities: caps });
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to fetch role').clientMessage);
    }
  });

  router.post('/roles', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const parsed = CreateRoleRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        console.error('[EnterpriseAdmin] Validation error:', JSON.stringify((parsed as any).error?.issues ?? parsed.error.message));
        return respond(res, false, undefined, 'Invalid request. Please check your input and try again.');
      }

      const role = await createRole(workspaceId, parsed.data);
      await writeAuditLog({
        workspaceId,
        action: 'role.create',
        actorId: (req as any).user?.principalId ?? null,
        targetPrincipalId: (role as any).id,
        details: { name: parsed.data.name }
      });

      return respond(res, true, role);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to create role').clientMessage);
    }
  });

  router.patch('/roles/:roleId', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const roleId = req.params.roleId as string;
      const existing = await getRole(workspaceId, roleId);
      if (!existing) return respond(res, false, undefined, 'Role not found');

      const parsed = UpdateRoleRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        console.error('[EnterpriseAdmin] Validation error:', JSON.stringify((parsed as any).error?.issues ?? parsed.error.message));
        return respond(res, false, undefined, 'Invalid request. Please check your input and try again.');
      }

      const role = await updateRole(workspaceId, roleId, parsed.data);
      await writeAuditLog({
        workspaceId,
        action: 'role.update',
        actorId: (req as any).user?.principalId ?? null,
        targetPrincipalId: roleId,
        details: { displayName: parsed.data.displayName }
      });

      return respond(res, true, role);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to update role').clientMessage);
    }
  });

  router.delete('/roles/:roleId', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const roleId = req.params.roleId as string;
      const existing = await getRole(workspaceId, roleId);
      if (!existing) return respond(res, false, undefined, 'Role not found');
      if ((existing as any).is_system_role) {
        return respond(res, false, undefined, 'Cannot delete system role');
      }

      // Remove capabilities first (FK constraint)
      await db('role_capabilities').where({ role_id: roleId }).delete();
      await db('enterprise_roles').where({ id: roleId }).delete();

      await writeAuditLog({
        workspaceId,
        action: 'role.delete',
        actorId: (req as any).user?.principalId ?? null,
        targetPrincipalId: roleId
      });

      return respond(res, true, { deleted: roleId });
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to delete role').clientMessage);
    }
  });

  // ── Members CRUD ───────────────────────────────────────────────
  router.get('/members', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const members = await getMembers(workspaceId);
      return respond(res, true, members);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to fetch members').clientMessage);
    }
  });

  router.get('/members/:memberId', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const memberId = req.params.memberId as string;
      const member = await getMember(workspaceId, memberId);
      if (!member) return respond(res, false, undefined, 'Member not found');
      return respond(res, true, member);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to fetch member').clientMessage);
    }
  });

  router.post('/members/invite', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const parsed = InviteMemberRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        console.error('[EnterpriseAdmin] Validation error:', JSON.stringify((parsed as any).error?.issues ?? parsed.error.message));
        return respond(res, false, undefined, 'Invalid request. Please check your input and try again.');
      }

      const result = await inviteMember(workspaceId, { email: parsed.data.email, roleId: parsed.data.roleId });
      await writeAuditLog({
        workspaceId,
        action: 'membership.invite',
        actorId: (req as any).user?.principalId ?? null,
        targetPrincipalId: null,
        details: { email: parsed.data.email }
      });

      return respond(res, true, result);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to invite member').clientMessage);
    }
  });

  router.patch('/members/:memberId', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const memberId = req.params.memberId as string;
      const existing = await getMember(workspaceId, memberId);
      if (!existing) return respond(res, false, undefined, 'Member not found');

      const parsed = UpdateMembershipRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        console.error('[EnterpriseAdmin] Validation error:', JSON.stringify((parsed as any).error?.issues ?? parsed.error.message));
        return respond(res, false, undefined, 'Invalid request. Please check your input and try again.');
      }

      const member = await updateMember(workspaceId, memberId, parsed.data);
      await writeAuditLog({
        workspaceId,
        action: 'membership.role-change',
        actorId: (req as any).user?.principalId ?? null,
        targetPrincipalId: (existing as any).principal_id,
        details: { roleId: parsed.data.roleId }
      });

      return respond(res, true, member);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to update member').clientMessage);
    }
  });

  router.delete('/members/:memberId', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const memberId = req.params.memberId as string;
      const existing = await getMember(workspaceId, memberId);
      if (!existing) return respond(res, false, undefined, 'Member not found');

      await removeMember(workspaceId, memberId);
      await writeAuditLog({
        workspaceId,
        action: 'membership.remove',
        actorId: (req as any).user?.principalId ?? null,
        targetPrincipalId: (existing as any).principal_id
      });

      return respond(res, true, { deleted: memberId });
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to remove member').clientMessage);
    }
  });

  // ── SSO Config CRUD ────────────────────────────────────────────────
  router.get('/sso', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const config = await getSsoConfig(workspaceId);
      // Redact sensitive fields in response
      if (config) {
        const { client_secret: _, ...safe } = config as any;
        return respond(res, true, safe);
      }
      return respond(res, true, null);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to fetch SSO config').clientMessage);
    }
  });

  router.post('/sso', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const parsed = ConfigureSsoRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return respond(res, false, undefined, 'Invalid request. Please check your input and try again.');
      }

      const config = await configureSso(workspaceId, parsed.data);
      await writeAuditLog({
        workspaceId,
        action: 'sso.configure',
        actorId: (req as any).user?.principalId ?? null,
        details: { providerType: parsed.data.providerType }
      });

      return respond(res, true, config);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to configure SSO').clientMessage);
    }
  });

  router.patch('/sso', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const parsed = ConfigureSsoRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return respond(res, false, undefined, 'Invalid request. Please check your input and try again.');
      }

      const config = await configureSso(workspaceId, parsed.data);
      await writeAuditLog({
        workspaceId,
        action: 'sso.configure',
        actorId: (req as any).user?.principalId ?? null,
        details: { providerType: parsed.data.providerType }
      });

      return respond(res, true, config);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to update SSO').clientMessage);
    }
  });

  router.delete('/sso', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      await db('sso_provider_configs').where({ workspace_id: workspaceId }).delete();
      await writeAuditLog({
        workspaceId,
        action: 'sso.disable',
        actorId: (req as any).user?.principalId ?? null
      });

      return respond(res, true, { disabled: true });
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to disable SSO').clientMessage);
    }
  });

  // ── Audit Logs ─────────────────────────────────────────────────────
  router.get('/audit', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const limitRaw = parseInt((req.query.limit as string) || '50', 10);
      const offsetRaw = parseInt((req.query.offset as string) || '0', 10);
      const limit = Math.min(limitRaw, 200);

      const { rows, total } = await getAuditLogs(workspaceId, limit, offsetRaw);
      return respond(res, true, rows, undefined, { total, page: Math.floor(offsetRaw / limit) + 1, limit });
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to fetch audit logs').clientMessage);
    }
  });

  // ── Org Units CRUD ────────────────────────────────────────────────
  router.get('/org-units', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const units = await db('org_units')
        .select('*')
        .where({ workspace_id: workspaceId })
        .orderBy('path');
      return respond(res, true, units);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to fetch org units').clientMessage);
    }
  });

  router.post('/org-units', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const parentId = (req.body.parentId as string | null) ?? null;
      const now = Date.now();
      const ouId = `ent_ou_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const [row] = await db('org_units').insert({
        id: ouId,
        workspace_id: workspaceId,
        parent_id: parentId,
        name: req.body.name,
        level: req.body.level,
        path: [],
        member_count: 0,
        created_at: now,
        updated_at: now
      }).returning('*');

      await writeAuditLog({
        workspaceId,
        action: 'org-unit.create',
        actorId: (req as any).user?.principalId ?? null,
        targetPrincipalId: ouId,
        details: { name: req.body.name }
      });

      return respond(res, true, row);
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to create org unit').clientMessage);
    }
  });

  router.delete('/org-units/:unitId', async (req: express.Request, res: express.Response) => {
    try {
      const workspaceId = (req as any).user?.workspaceId;
      if (!workspaceId) return respond(res, false, undefined, 'Workspace required');

      const unitId = req.params.unitId as string;
      await db('org_units').where({ id: unitId }).delete();
      await writeAuditLog({
        workspaceId,
        action: 'org-unit.delete',
        actorId: (req as any).user?.principalId ?? null,
        targetPrincipalId: unitId
      });

      return respond(res, true, { deleted: unitId });
    } catch (err: unknown) {
      return respond(res, false, undefined, sanitizeError(err, 'Failed to delete org unit').clientMessage);
    }
  });

  // ── Error Handler ────────────────────────────────────────────────
  router.use((err: Error, _req: express.Request, res: express.Response, _next: any) => {
    if (err instanceof AuthorizationError) {
      return respond(res, false, undefined, err.message);
    }
    return respond(res, false, undefined, 'Internal server error');
  });

  return router;
}
