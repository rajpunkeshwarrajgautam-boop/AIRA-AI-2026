/** Enterprise Admin type definitions for W13 — SSO provider integration, RBAC matrix, org hierarchy and audit logging. */

import { z } from 'zod';

// ── Role & Capability Definitions ───────────────────────────────────────

export const EnterpriseRoleSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  name: z.enum([
    'owner',
    'admin',
    'editor',
    'viewer',
    'billing',
    'sso_admin',
    'auditor'
  ]),
  displayName: z.string().min(1),
  description: z.string(),
  isSystemRole: z.boolean().default(false),
  capabilityScopes: z.array(z.string()),
  maxMembers: z.number().int().min(0).default(0),
  createdAt: z.number(),
  updatedAt: z.number()
});

export type EnterpriseRole = z.infer<typeof EnterpriseRoleSchema>;

/** Capability scopes available across the platform. */
export const CapabilityScopeSchema = z.enum([
  'workspace:create',
  'workspace:delete',
  'workspace:settings',
  'user:invite',
  'user:remove',
  'user:role-change',
  'sso:configure',
  'sso:disable',
  'billing:view',
  'billing:manage',
  'audit:read',
  'audit:export',
  'admin:override',
  'plan:upgrade',
  'plan:downgrade'
]);

export type CapabilityScope = z.infer<typeof CapabilityScopeSchema>;

/** Default role-to-capability mapping shipped with the platform. */
export const DEFAULT_ROLE_MATRIX: Record<string, string[]> = {
  owner: [
    'workspace:create',
    'workspace:delete',
    'workspace:settings',
    'user:invite',
    'user:remove',
    'user:role-change',
    'sso:configure',
    'sso:disable',
    'billing:view',
    'billing:manage',
    'audit:read',
    'audit:export',
    'admin:override',
    'plan:upgrade',
    'plan:downgrade'
  ],
  admin: [
    'workspace:settings',
    'user:invite',
    'user:remove',
    'user:role-change',
    'billing:view',
    'audit:read',
    'audit:export'
  ],
  editor: [
    'workspace:settings',
    'user:invite',
    'billing:view'
  ],
  viewer: [
    'billing:view',
    'audit:read'
  ],
  billing: [
    'billing:view',
    'billing:manage'
  ],
  sso_admin: [
    'sso:configure',
    'sso:disable',
    'user:role-change',
    'audit:read'
  ],
  auditor: [
    'audit:read',
    'audit:export'
  ]
};

// ── Organization Units ──────────────────────────────────────────────────

export const OrgUnitLevelSchema = z.enum([
  'enterprise',
  'department',
  'team',
  'project'
]);

export type OrgUnitLevel = z.infer<typeof OrgUnitLevelSchema>;

export const OrgUnitSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  parentId: z.string().nullable(),
  name: z.string().min(1),
  level: OrgUnitLevelSchema,
  path: z.array(z.string()),
  memberCount: z.number().int().min(0).default(0),
  createdAt: z.number(),
  updatedAt: z.number()
});

export type OrgUnit = z.infer<typeof OrgUnitSchema>;

// ── SSO Provider Configuration ──────────────────────────────────────────

export const SsoProviderTypeSchema = z.enum([
  'saml',
  'oidc',
  'ldap'
]);

export type SsoProviderType = z.infer<typeof SsoProviderTypeSchema>;

export const SsoStateSchema = z.enum(['active', 'inactive', 'pending']);

export type SsoState = z.infer<typeof SsoStateSchema>;

export const SsoProviderConfigSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  providerType: SsoProviderTypeSchema,
  displayName: z.string().min(1),
  state: SsoStateSchema.default('inactive'),
  // SAML-specific fields (nullable when not applicable)
  idpEntityId: z.string().nullable(),
  idpSsoUrl: z.string().nullable(),
  idpCert: z.string().nullable(),
  acsUrl: z.string().nullable(),
  // OIDC-specific fields
  clientId: z.string().nullable(),
  clientSecret: z.string().nullable(),
  issuerUrl: z.string().nullable(),
  authorizationEndpoint: z.string().nullable(),
  tokenEndpoint: z.string().nullable(),
  jwksUri: z.string().nullable(),
  // Common fields
  domains: z.array(z.string().email()).default([]),
  autoProvisionUsers: z.boolean().default(false),
  syncGroups: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number()
});

export type SsoProviderConfig = z.infer<typeof SsoProviderConfigSchema>;

// ── Workspace Membership ────────────────────────────────────────────────

export const MembershipStateSchema = z.enum(['active', 'pending', 'revoked']);

export type MembershipState = z.infer<typeof MembershipStateSchema>;

export const WorkspaceMembershipSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  principalId: z.string().min(1),
  roleId: z.string().min(1),
  state: MembershipStateSchema.default('active'),
  invitedBy: z.string().nullable(),
  joinedAt: z.number().nullable(),
  expiresAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number()
});

export type WorkspaceMembership = z.infer<typeof WorkspaceMembershipSchema>;

// ── Audit Log ───────────────────────────────────────────────────────────

export const AuditActionSchema = z.enum([
  'sso.enable',
  'sso.disable',
  'sso.configure',
  'membership.invite',
  'membership.remove',
  'membership.role-change',
  'role.create',
  'role.update',
  'role.delete',
  'org-unit.create',
  'org-unit.delete',
  'workspace.settings-update',
  'billing.plan-change',
  'admin.override'
]);

export type AuditAction = z.infer<typeof AuditActionSchema>;

export const AuditActorTypeSchema = z.enum(['principal', 'system', 'sso']);

export type AuditActorType = z.infer<typeof AuditActorTypeSchema>;

export const AuditLogSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  action: AuditActionSchema,
  actorId: z.string(),
  actorType: AuditActorTypeSchema,
  targetPrincipalId: z.string().nullable(),
  targetWorkspaceId: z.string().nullable(),
  details: z.any().optional() as any,
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.number()
});

export type AuditLog = z.infer<typeof AuditLogSchema>;

// ── API Request / Response DTOs ─────────────────────────────────────────

export const CreateRoleRequestSchema = z.object({
  name: z.enum(['admin', 'editor', 'viewer', 'billing', 'sso_admin', 'auditor']),
  displayName: z.string().min(1),
  description: z.string(),
  capabilityScopes: z.array(CapabilityScopeSchema).optional()
});

export type CreateRoleRequest = z.infer<typeof CreateRoleRequestSchema>;

export const UpdateRoleRequestSchema = z.object({
  displayName: z.string().min(1).optional(),
  description: z.string().optional(),
  capabilityScopes: z.array(CapabilityScopeSchema).optional()
});

export type UpdateRoleRequest = z.infer<typeof UpdateRoleRequestSchema>;

export const InviteMemberRequestSchema = z.object({
  email: z.string().min(1).email(),
  roleId: z.string().min(1),
  orgUnitId: z.string().nullable().default(null)
});

export type InviteMemberRequest = z.infer<typeof InviteMemberRequestSchema>;

export const UpdateMembershipRequestSchema = z.object({
  roleId: z.string().min(1).optional(),
  state: MembershipStateSchema.optional()
});

export type UpdateMembershipRequest = z.infer<typeof UpdateMembershipRequestSchema>;

export const CreateOrgUnitRequestSchema = z.object({
  parentId: z.string().nullable().default(null),
  name: z.string().min(1),
  level: OrgUnitLevelSchema
});

export type CreateOrgUnitRequest = z.infer<typeof CreateOrgUnitRequestSchema>;

export const ConfigureSsoRequestSchema = z.object({
  providerType: SsoProviderTypeSchema,
  displayName: z.string().min(1),
  // SAML fields
  idpEntityId: z.string().nullable().default(null),
  idpSsoUrl: z.string().nullable().default(null),
  idpCert: z.string().nullable().default(null),
  acsUrl: z.string().nullable().default(null),
  // OIDC fields
  clientId: z.string().nullable().default(null),
  clientSecret: z.string().nullable().default(null),
  issuerUrl: z.string().nullable().default(null),
  authorizationEndpoint: z.string().nullable().default(null),
  tokenEndpoint: z.string().nullable().default(null),
  jwksUri: z.string().nullable().default(null),
  domains: z.array(z.string().email()).default([]),
  autoProvisionUsers: z.boolean().default(false),
  syncGroups: z.boolean().default(false)
});

export type ConfigureSsoRequest = z.infer<typeof ConfigureSsoRequestSchema>;

// ── API Response Envelope ───────────────────────────────────────────────

export interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
  meta?: {
    total?: number;
    page?: number;
    limit?: number;
  };
}

// ── Authorization Guard ─────────────────────────────────────────────────

/** Check whether a role's capability scopes include the required scope. */
export function hasCapability(
  role: EnterpriseRole,
  requiredScope: CapabilityScope | string
): boolean {
  return role.capabilityScopes.includes(requiredScope as CapabilityScope);
}

/** Check whether a principal has all required capabilities across their roles. */
export function hasAllCapabilities(
  roles: EnterpriseRole[],
  requiredScopes: (CapabilityScope | string)[]
): boolean {
  const union = new Set<string>();
  for (const role of roles) {
    for (const scope of role.capabilityScopes) {
      union.add(scope);
    }
  }
  return requiredScopes.every((s) => union.has(s));
}

/** Check whether a principal has at least one of the required capabilities. */
export function hasAnyCapability(
  roles: EnterpriseRole[],
  requiredScopes: (CapabilityScope | string)[]
): boolean {
  const union = new Set<string>();
  for (const role of roles) {
    for (const scope of role.capabilityScopes) {
      union.add(scope);
    }
  }
  return requiredScopes.some((s) => union.has(s));
}
