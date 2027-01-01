/** Server-side RBAC guards for W13 Enterprise Admin.
 *
 * These functions are framework-agnostic middleware primitives that can be
 * adapted to Express, Fastify, Hono, or any other HTTP server. They enforce
 * tenant isolation and capability-based authorization using the role matrix
 * defined in `src/types/enterprise-admin.ts`.
 */

import {
  type EnterpriseRole,
  hasCapability,
  hasAllCapabilities,
  hasAnyCapability,
  DEFAULT_ROLE_MATRIX
} from '../../types/enterprise-admin.js';

// ── Request Context ───────────────────────────────────────────────────────

/** Minimal principal context extracted from an authenticated request. */
export interface RequestContext {
  /** Unique principal identifier (user or service account). */
  principalId: string;
  /** Workspace the request targets. Must match tenant isolation boundaries. */
  workspaceId: string;
  /** Roles resolved for this principal within `workspaceId`. */
  roles: EnterpriseRole[];
  /** Whether the principal is authenticated (not anonymous/guest). */
  isAuthenticated: boolean;
}

/** Capability requirement expressed as a policy check function. */
export type CapabilityPolicy = (ctx: RequestContext) => boolean;

// ── Guard Primitives ──────────────────────────────────────────────────────

/** Error thrown when authorization fails. Framework adapters map this to HTTP 403. */
export class AuthorizationError extends Error {
  constructor(message: string, public requiredCapabilities?: string[]) {
    super(message);
    this.name = 'AuthorizationError';
  }
}

/** Require that the principal has ALL listed capabilities in the target workspace. */
export function requireCapabilities(
  ctx: RequestContext,
  requiredScopes: string[]
): void {
  if (!ctx.isAuthenticated) {
    throw new AuthorizationError('Authentication required');
  }
  if (!hasAllCapabilities(ctx.roles, requiredScopes)) {
    throw new AuthorizationError(
      `Missing capabilities: ${requiredScopes.filter((s) => !hasAnyCapability(ctx.roles, [s])).join(', ')}`,
      requiredScopes
    );
  }
}

/** Require at least ONE of the listed capabilities (OR policy). */
export function requireAnyCapability(
  ctx: RequestContext,
  allowedScopes: string[]
): void {
  if (!ctx.isAuthenticated) {
    throw new AuthorizationError('Authentication required');
  }
  if (!hasAnyCapability(ctx.roles, allowedScopes)) {
    const missing = allowedScopes.filter((s) => !hasCapability(ctx.roles.find(r => r.capabilityScopes.includes(s))!, s));
    throw new AuthorizationError(`Requires one of: ${allowedScopes.join(', ')}`, missing.length > 0 ? missing : allowedScopes);
  }
}

/** Require that the request's workspace matches the principal's tenant boundary. */
export function requireTenantIsolation(
  ctx: RequestContext,
  requestedWorkspaceId: string
): void {
  if (!ctx.isAuthenticated) {
    throw new AuthorizationError('Authentication required');
  }
  // Principal can only act within their own workspace unless they have admin:override
  const hasCrossTenant = hasCapability(
    ctx.roles.find((r) => r.name === 'owner')!,
    'admin:override'
  );
  if (ctx.workspaceId !== requestedWorkspaceId && !hasCrossTenant) {
    throw new AuthorizationError(
      `Tenant isolation violation: principal workspace ${ctx.workspaceId} != requested ${requestedWorkspaceId}`
    );
  }
}

/** Require that the caller is NOT anonymous. */
export function requireAuthenticated(ctx: RequestContext): void {
  if (!ctx.isAuthenticated) {
    throw new AuthorizationError('Authentication required');
  }
}

// ── Built-in Capability Policies ──────────────────────────────────────────

/** Policy: workspace owner or admin can manage any capability. */
export const CAN_MANAGE_WORKSPACE: CapabilityPolicy = (ctx) =>
  hasAllCapabilities(ctx.roles, [
    'workspace:create',
    'workspace:delete',
    'workspace:settings'
  ]);

/** Policy: billing role can view and manage billing. */
export const CAN_MANAGE_BILLING: CapabilityPolicy = (ctx) =>
  hasAllCapabilities(ctx.roles, ['billing:view', 'billing:manage']);

/** Policy: SSO admin can configure identity providers. */
export const CAN_CONFIGURE_SSO: CapabilityPolicy = (ctx) =>
  hasAllCapabilities(ctx.roles, ['sso:configure', 'sso:disable']);

/** Policy: auditor can read and export audit logs. */
export const CAN_READ_AUDIT: CapabilityPolicy = (ctx) =>
  hasAnyCapability(ctx.roles, ['audit:read', 'audit:export']);

// ── Express Adapter Stub ──────────────────────────────────────────────────

/** Type definition for an Express-style request with attached principal context. */
export interface AuthenticatedRequest {
  user?: RequestContext;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

/** Create an Express middleware that attaches the RBAC context to `req.user`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createRbacMiddleware(getContext: (req: any) => Promise<RequestContext>) {
  // Returns (req, res, next) => void for Express compatibility.
  return async (req: AuthenticatedRequest, _res: unknown, next: (err?: Error) => void): Promise<void> => {
    try {
      const ctx = await getContext(req);
      req.user = ctx;
      next();
    } catch (err) {
      if (err instanceof AuthorizationError) {
        next(err);
      } else {
        next(new Error('Failed to resolve RBAC context'));
      }
    }
  };
}

// ── Default Role Resolution ───────────────────────────────────────────────

/** Resolve capability scopes for a role name using the default matrix. */
export function resolveRoleCapabilities(roleName: string): string[] {
  const caps = DEFAULT_ROLE_MATRIX[roleName];
  if (!caps) {
    throw new Error(`Unknown role: ${roleName}`);
  }
  return caps;
}

/** Build a synthetic EnterpriseRole from the default matrix for testing. */
export function buildDefaultRole(roleName: string): EnterpriseRole {
  const caps = resolveRoleCapabilities(roleName);
  const now = Date.now();
  return {
    id: `role_${roleName}`,
    workspaceId: 'workspace_demo',
    name: roleName as NonNullable<EnterpriseRole['name']>,
    displayName: roleName.charAt(0).toUpperCase() + roleName.slice(1),
    description: `${roleName} role with default capabilities`,
    isSystemRole: true,
    capabilityScopes: caps,
    maxMembers: 0,
    createdAt: now,
    updatedAt: now
  };
}
