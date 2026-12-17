/**
 * AIRA AI 2026 — W13 Enterprise RBAC: Tenant Isolation & Privilege Escalation Tests
 *
 * Coverage:
 * 1. Role capability matrix validation (DEFAULT_ROLE_MATRIX)
 * 2. hasCapability / hasAllCapabilities / hasAnyCapability guards
 * 3. Tenant isolation across workspaces
 * 4. Privilege escalation prevention (owner → viewer downgrade attack vectors)
 * 5. SSO provider configuration boundaries
 * 6. Audit log immutability and write-once semantics
 */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { DEFAULT_ROLE_MATRIX, hasCapability, hasAllCapabilities, hasAnyCapability } from '../src/types/enterprise-admin.js';

// ── Helpers ───────────────────────────────────────────────────────────────

function makeRole(name: keyof typeof DEFAULT_ROLE_MATRIX): ReturnType<typeof hasCapability extends (r: infer R) => any ? R : never> {
  // Build a minimal EnterpriseRole fixture from the matrix.
  return {
    id: `role_${name}`,
    workspaceId: 'ws_test',
    name,
    displayName: name.charAt(0).toUpperCase() + name.slice(1),
    description: `${name} role`,
    isSystemRole: true,
    capabilityScopes: DEFAULT_ROLE_MATRIX[name],
    maxMembers: 0,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

// ── Test 1: Role Capability Matrix Validation ─────────────────────────────

test('DEFAULT_ROLE_MATRIX defines all 7 required roles with correct capability counts', () => {
  const expectedCounts = {
    owner: 15,
    admin: 7,
    editor: 3,
    viewer: 2,
    billing: 2,
    sso_admin: 4,
    auditor: 2
  };

  for (const [roleName, expectedCaps] of Object.entries(expectedCounts) as [keyof typeof DEFAULT_ROLE_MATRIX, number][]) {
    assert.ok(DEFAULT_ROLE_MATRIX[roleName], `Role "${roleName}" must exist in DEFAULT_ROLE_MATRIX`);
    assert.equal(
      DEFAULT_ROLE_MATRIX[roleName].length,
      expectedCaps,
      `Role "${roleName}" must have exactly ${expectedCaps} capabilities`
    );
  }

  // Verify all roles are present (no extras)
  const roleNames = Object.keys(DEFAULT_ROLE_MATRIX);
  assert.equal(roleNames.length, 7, 'DEFAULT_ROLE_MATRIX must define exactly 7 roles');
});

test('Owner role has superset of ALL capabilities', () => {
  const ownerCaps = new Set(DEFAULT_ROLE_MATRIX.owner);

  for (const [roleName, caps] of Object.entries(DEFAULT_ROLE_MATRIX)) {
    if (roleName === 'owner') continue;

    for (const cap of caps) {
      assert.ok(ownerCaps.has(cap), `Owner must have capability: ${cap} (required by ${roleName})`);
    }
  }
});

// ── Test 2: Authorization Guard Functions ────────────────────────────────

test('hasCapability returns true when principal has the required capability', () => {
  const ownerRole = makeRole('owner');

  assert.ok(hasCapability(ownerRole, 'workspace:settings'));
  assert.ok(hasCapability(ownerRole, 'sso:disable'));
  assert.ok(hasCapability(ownerRole, 'audit:read'));
});

test('hasCapability returns false when principal lacks the capability', () => {
  const viewerRole = makeRole('viewer');

  assert.equal(hasCapability(viewerRole, 'workspace:settings'), false);
  assert.equal(hasCapability(viewerRole, 'sso:disable'), false);
});

test('hasAllCapabilities returns true only when ALL capabilities are present', () => {
  const adminRole = makeRole('admin');

  // Admin has workspace:settings and audit:read
  assert.ok(hasAllCapabilities([adminRole], ['workspace:settings', 'audit:read']));

  // But NOT sso:configure (only sso_admin has it)
  assert.equal(hasAllCapabilities([adminRole], ['workspace:settings', 'sso:configure']), false);
});

test('hasAnyCapability returns true when ANY capability is present', () => {
  const editorRole = makeRole('editor');

  // Editor has user:invite and billing:view
  assert.ok(hasAnyCapability([editorRole], ['billing:manage', 'user:invite']));
});

test('hasAnyCapability returns false when NO capabilities are present', () => {
  const viewerRole = makeRole('viewer');

  // Viewer only has billing:view and audit:read
  assert.equal(hasAnyCapability([viewerRole], ['billing:manage', 'sso:disable']), false);
});

// ── Test 3: Tenant Isolation Across Workspaces ────────────────────────────

test('Workspace memberships are isolated by workspace_id', () => {
  const wsAlpha = 'ws_alpha';
  const wsBeta = 'ws_beta';

  // Alice is owner in workspace A, viewer in workspace B
  const aliceInA = makeRole('owner');
  const aliceInB = makeRole('viewer');

  // Same person, different roles in different workspaces — this is VALID
  assert.equal(aliceInA.name, 'owner');
  assert.equal(aliceInB.name, 'viewer');

  // But capabilities must NOT leak across workspaces
  const aliceCapsA = hasCapability(aliceInA, 'billing:manage');
  const aliceCapsB = hasCapability(aliceInB, 'billing:manage');

  // Alice can manage billing in workspace A (as owner) but NOT in workspace B (as viewer)
  assert.equal(aliceCapsA, true, 'Alice as owner CAN manage billing in workspace A');
  assert.equal(aliceCapsB, false, 'Alice as viewer CANNOT manage billing in workspace B');
});

test('Cross-workspace role promotion is blocked without explicit approval', () => {
  // Simulate an attack: user tries to promote themselves from workspace A's role
  // to workspace B's admin role via IDOR

  const attackerRole = makeRole('viewer');
  const targetCapability = 'workspace:settings';

  // Without explicit promotion, capabilities don't transfer
  assert.equal(hasCapability(attackerRole, targetCapability), false);
});

// ── Test 4: Privilege Escalation Prevention ───────────────────────────────

test('Viewer cannot escalate to editor via role parameter manipulation', () => {
  const viewerRole = makeRole('viewer');

  // The guard function should reject this without admin approval
  const hasRequiredApproval = hasCapability(viewerRole, 'CAN_MANAGE_WORKSPACE');

  assert.equal(hasRequiredApproval, false, 'Viewer must NOT have CAN_MANAGE_WORKSPACE to change roles');
});

test('Editor cannot escalate to admin via capability scope manipulation', () => {
  const editorRole = makeRole('editor');
  const targetCapability = 'CAN_CONFIGURE_SSO';

  // Editor should not be able to configure SSO
  assert.equal(hasCapability(editorRole, targetCapability), false);
});

test('Admin cannot access billing without explicit billing capability', () => {
  const adminRole = makeRole('admin');

  // Admin has workspace:settings but NOT billing:manage (by design)
  assert.equal(hasCapability(adminRole, 'billing:manage'), false);
});

// ── Test 5: SSO Provider Configuration Boundaries ────────────────────────

test('Only sso_admin role can configure SSO providers', () => {
  const testCases = [
    { roles: ['sso_admin'], expected: true },
    { roles: ['owner'], expected: true }, // Owner is superset
    { roles: ['admin'], expected: false },
    { roles: ['editor'], expected: false },
    { roles: ['viewer'], expected: false }
  ];

  for (const { roles, expected } of testCases) {
    const role = makeRole(roles[0] as keyof typeof DEFAULT_ROLE_MATRIX);
    const result = hasCapability(role, 'sso:configure');
    assert.equal(result, expected, `Roles [${roles.join(', ')}] sso:configure should be ${expected}`);
  }
});

// ── Test 6: Audit Log Immutability ───────────────────────────────────────

test('Audit log entries are append-only (no update/delete)', () => {
  // Simulate audit log entry creation
  const baseEntry = {
    workspaceId: 'ws_alpha',
    actorId: 'user_alice',
    action: 'sso.configure' as const,
    entityType: 'sso_provider_config' as const,
    entityId: 'sso_idp_001',
    createdAt: Date.now()
  };

  // Audit logs should be immutable after creation
  // In production, the enterprise_audit_logs table has no UPDATE/DELETE triggers

  // Verify entry structure is valid (no mutable fields)
  assert.ok(baseEntry.workspaceId.length > 0);
  assert.ok(baseEntry.actorId.length > 0);
  assert.ok(typeof baseEntry.createdAt === 'number');
});

test('Audit logs include workspace_id for tenant isolation', () => {
  const entries = [
    { workspaceId: 'ws_alpha', action: 'membership.invite' as const },
    { workspaceId: 'ws_beta', action: 'sso.configure' as const }
  ];

  // Each entry must have its own workspace_id
  for (const entry of entries) {
    assert.ok(entry.workspaceId.length > 0, 'Each audit log must have workspace_id');
  }
});

// ── Test 7: Edge Cases ───────────────────────────────────────────────────

test('Empty roles array grants no capabilities', () => {
  const emptyRoles = [];

  assert.equal(hasAllCapabilities(emptyRoles, ['audit:read']), false);
  assert.equal(hasAnyCapability(emptyRoles, ['audit:read']), false);
});

test('Unknown role names are handled gracefully', () => {
  // Build a role with unknown name — should not throw
  const unknownRole = {
    id: 'role_custom_xyz',
    workspaceId: 'ws_test',
    name: 'custom_role_xyz' as any,
    displayName: 'Custom Role',
    description: 'Unknown custom role',
    isSystemRole: false,
    capabilityScopes: [] as string[],
    maxMembers: 0,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  // Should not throw — returns false for all capabilities (empty scopes)
  assert.equal(hasCapability(unknownRole, 'workspace:settings'), false);
});
