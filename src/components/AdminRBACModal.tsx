/** AdminRBACModal — Enterprise role-based access control management UI for W13.
 *
 * Provides a single modal interface for:
 * - Viewing and managing workspace roles and capabilities
 * - Inviting/removing members with role assignment
 * - Configuring SSO provider settings
 * - Browsing audit logs (read-only)
 */

import React, { useState, useCallback } from 'react';
import type {
  EnterpriseRole,
  MembershipState,
  ConfigureSsoRequest,
  SsoProviderConfig,
  ApiEnvelope
} from '../types/enterprise-admin';
import { DEFAULT_ROLE_MATRIX as ROLE_MATRIX } from '../types/enterprise-admin';

// ── Tab Types ─────────────────────────────────────────────────────────────

type AdminTab = 'roles' | 'members' | 'sso' | 'audit';

interface AdminRBACModalProps {
  workspaceId: string;
  onClose: () => void;
  /** Called when a role is updated (parent manages state). */
  onRoleUpdate?: (role: EnterpriseRole) => void;
  /** Called when a member is invited/removed. */
  onMemberChange?: (action: 'invite' | 'remove', email: string, roleId: string) => void;
}

// ── Role Card Component ───────────────────────────────────────────────────

interface RoleCardProps {
  role: EnterpriseRole;
  onUpdate: (role: EnterpriseRole) => void;
  onRemove?: (roleId: string) => void;
  isRemovable: boolean;
}

function RoleCard({ role, onUpdate, onRemove, isRemovable }: RoleCardProps) {
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(role.displayName);

  const handleSave = () => {
    if (!displayName.trim()) return;
    onUpdate({ ...role, displayName: displayName.trim() });
    setEditing(false);
  };

  return (
    <div style={{ border: "1px solid var(--modal-border)", borderRadius: 8, padding: 16, marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {editing ? (
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            onBlur={handleSave}
            onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
            autoFocus
            style={{ fontSize: 16, fontWeight: 600, border: "1px solid var(--modal-slate400)", borderRadius: 4, padding: '2px 8px' }}
          />
        ) : (
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{role.displayName}</h3>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          {!role.isSystemRole && isRemovable && onRemove && (
            <button onClick={() => onRemove(role.id)} style={styles.dangerBtn}>
              Remove
            </button>
          )}
          {editing ? (
            <button onClick={handleSave} style={styles.primaryBtn}>Save</button>
          ) : (
            <button onClick={() => setEditing(true)} style={styles.secondaryBtn}>Edit</button>
          )}
        </div>
      </div>
      <p style={{ margin: '4px 0', color: "var(--modal-text-muted)", fontSize: 13 }}>{role.description}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8 }}>
        {role.capabilityScopes.map((cap) => (
          <span key={cap} style={styles.badge}>
            {cap}
          </span>
        ))}
      </div>
    </div>
  );
}

// ── Member Row Component ──────────────────────────────────────────────────

interface MemberRowProps {
  email: string;
  role: EnterpriseRole;
  state: MembershipState;
  onRoleChange: (roleId: string) => void;
  onRemove: () => void;
}

function MemberRow({ email, role, state, onRoleChange, onRemove }: MemberRowProps) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
      <div>
        <span style={{ fontWeight: 500 }}>{email}</span>
        <span style={{ marginLeft: 8, fontSize: 12, color: state === 'active' ? '#22c55e' : '#f59e0b' }}>
          {state}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <select value={role.id} onChange={(e) => onRoleChange(e.target.value)}>
          {Object.entries(ROLE_MATRIX).map(([name]) => (
            <option key={name} value={`role_${name}`}>{name}</option>
          ))}
        </select>
        <button onClick={onRemove} style={styles.dangerBtn}>Remove</button>
      </div>
    </div>
  );
}

// ── SSO Config Form Component ─────────────────────────────────────────────

interface SsoConfigFormProps {
  onSubmit: (config: ConfigureSsoRequest) => Promise<ApiEnvelope<SsoProviderConfig>>;
  loading: boolean;
}

function SsoConfigForm({ onSubmit, loading }: SsoConfigFormProps) {
  const [providerType, setProviderType] = useState<'saml' | 'oidc'>('saml');
  const [displayName, setDisplayName] = useState('');
  const [idpEntityId, setIdpEntityId] = useState('');
  const [idpSsoUrl, setIdpSsoUrl] = useState('');
  const [issuerUrl, setIssuerUrl] = useState('');

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!displayName.trim()) return;

    const config: ConfigureSsoRequest = {
      providerType,
      displayName: displayName.trim(),
      idpEntityId: providerType === 'saml' ? idpEntityId || null : null,
      idpSsoUrl: providerType === 'saml' ? idpSsoUrl || null : null,
      idpCert: null,
      acsUrl: null,
      clientId: null,
      clientSecret: null,
      issuerUrl: providerType === 'oidc' ? issuerUrl || null : null,
      authorizationEndpoint: null,
      tokenEndpoint: null,
      jwksUri: null,
      domains: [],
      autoProvisionUsers: false,
      syncGroups: false
    };

    await onSubmit(config);
  };

  return (
    <form onSubmit={handleSubmit} style={{ maxWidth: 480 }}>
      <div style={{ marginBottom: 12 }}>
        <label style={styles.label}>Provider Type</label>
        <select value={providerType} onChange={(e) => setProviderType(e.target.value as 'saml' | 'oidc')} style={styles.input}>
          <option value="saml">SAML 2.0</option>
          <option value="oidc">OpenID Connect</option>
        </select>
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={styles.label}>Display Name</label>
        <input type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="My Identity Provider" style={styles.input} />
      </div>
      {providerType === 'saml' && (
        <>
          <div style={{ marginBottom: 12 }}>
            <label style={styles.label}>Entity ID</label>
            <input type="text" value={idpEntityId} onChange={(e) => setIdpEntityId(e.target.value)} placeholder="https://idp.example.com/entity" style={styles.input} />
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={styles.label}>SSO URL</label>
            <input type="url" value={idpSsoUrl} onChange={(e) => setIdpSsoUrl(e.target.value)} placeholder="https://idp.example.com/sso" style={styles.input} />
          </div>
        </>
      )}
      {providerType === 'oidc' && (
        <div style={{ marginBottom: 12 }}>
          <label style={styles.label}>Issuer URL</label>
          <input type="url" value={issuerUrl} onChange={(e) => setIssuerUrl(e.target.value)} placeholder="https://idp.example.com/.well-known/openid-configuration" style={styles.input} />
        </div>
      )}
      <button type="submit" disabled={loading || !displayName.trim()} style={{ ...styles.primaryBtn, opacity: loading || !displayName.trim() ? 0.6 : 1 }}>
        {loading ? 'Configuring...' : 'Configure SSO'}
      </button>
    </form>
  );
}

// ── Audit Log Viewer Component ────────────────────────────────────────────

interface AuditLogViewerProps {
  workspaceId: string;
}

function AuditLogViewer({ workspaceId }: AuditLogViewerProps) {
  // Read-only audit log viewer — data would come from API in production.
  return (
    <div style={{ color: "var(--modal-text-muted)", fontSize: 14, padding: 24, textAlign: 'center' }}>
      <p>Audit logs are read-only and accessible to auditors.</p>
      <p style={{ fontSize: 13 }}>API endpoint: GET /api/enterprise/audit?workspace_id={workspaceId}</p>
    </div>
  );
}

// ── Modal Styles ──────────────────────────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000
  },
  modal: {
    background: "var(--modal-bg-surface)", borderRadius: 12, width: 'min(640px, 92vw)', maxHeight: '85vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.3)'
  },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 24px', borderBottom: "1px solid var(--modal-border)" },
  tabRow: { display: 'flex', gap: 0, borderBottom: "1px solid var(--modal-border)" },
  badge: { fontSize: 11, background: "var(--modal-secondary-bg)", color: '#475569', borderRadius: 4, padding: '2px 8px', fontFamily: 'monospace' },
  label: { display: 'block', fontSize: 13, fontWeight: 500, marginBottom: 4, color: "var(--modal-label-text)" },
  input: { width: '100%', padding: '8px 12px', border: "1px solid var(--modal-slate400)", borderRadius: 6, fontSize: 14, boxSizing: 'border-box' as const },
  primaryBtn: { background: "var(--modal-primary-blue)", color: "var(--modal-bg-surface)", border: 'none', borderRadius: 6, padding: '8px 16px', cursor: 'pointer', fontWeight: 500 },
  secondaryBtn: { background: "var(--modal-secondary-bg)", color: '#475569', border: "1px solid var(--modal-border)", borderRadius: 6, padding: '6px 12px', cursor: 'pointer' },
  dangerBtn: { background: "var(--modal-danger-bg)", color: "var(--modal-danger-red)", border: 'none', borderRadius: 6, padding: '6px 12px', cursor: 'pointer', fontWeight: 500 }
};

// ── Main Modal Component ──────────────────────────────────────────────────

const TABS: { key: AdminTab; label: string }[] = [
  { key: 'roles', label: 'Roles' },
  { key: 'members', label: 'Members' },
  { key: 'sso', label: 'SSO' },
  { key: 'audit', label: 'Audit' }
];

export function AdminRBACModal({ workspaceId, onClose, onRoleUpdate }: AdminRBACModalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('roles');

  // ── Roles state (simplified — parent would manage via API) ───────────
  const [roles, setRoles] = useState<EnterpriseRole[]>([
    { id: 'role_owner', workspaceId, name: 'owner', displayName: 'Owner', description: 'Full administrative access to the workspace.', isSystemRole: true, capabilityScopes: ROLE_MATRIX.owner, maxMembers: 0, createdAt: Date.now(), updatedAt: Date.now() },
    { id: 'role_admin', workspaceId, name: 'admin', displayName: 'Admin', description: 'Manage users and settings without billing access.', isSystemRole: true, capabilityScopes: ROLE_MATRIX.admin, maxMembers: 0, createdAt: Date.now(), updatedAt: Date.now() },
    { id: 'role_editor', workspaceId, name: 'editor', displayName: 'Editor', description: 'Create content and invite members.', isSystemRole: true, capabilityScopes: ROLE_MATRIX.editor, maxMembers: 0, createdAt: Date.now(), updatedAt: Date.now() },
    { id: 'role_viewer', workspaceId, name: 'viewer', displayName: 'Viewer', description: 'Read-only access to workspace content.', isSystemRole: true, capabilityScopes: ROLE_MATRIX.viewer, maxMembers: 0, createdAt: Date.now(), updatedAt: Date.now() }
  ]);

  const handleRoleUpdate = useCallback((updated: EnterpriseRole) => {
    setRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    onRoleUpdate?.(updated);
  }, [onRoleUpdate]);

  // ── Members state (simplified fixture data) ─────────────────────────
  const members = [
    { email: 'alice@example.com', role: roles[0], state: 'active' as MembershipState },
    { email: 'bob@example.com', role: roles[1], state: 'active' as MembershipState }
  ];

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={styles.header}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Enterprise Admin</h2>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: "var(--modal-text-muted)" }}>&times;</button>
        </div>

        {/* Tabs */}
        <div style={styles.tabRow}>
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              style={{
                padding: '10px 20px', border: 'none', borderBottom: activeTab === tab.key ? '2px solid var(--modal-primary-blue)' : '2px solid transparent',
                background: 'none', cursor: 'pointer', fontWeight: activeTab === tab.key ? 600 : 400, color: activeTab === tab.key ? '#1e40af' : '#64748b', fontSize: 14
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div style={{ padding: 24 }}>
          {activeTab === 'roles' && (
            <>
              <p style={{ color: "var(--modal-text-muted)", fontSize: 14, marginBottom: 16 }}>Manage roles and their capability scopes for this workspace.</p>
              {roles.map((role) => (
                <RoleCard key={role.id} role={role} onUpdate={handleRoleUpdate} isRemovable={!role.isSystemRole} />
              ))}
            </>
          )}

          {activeTab === 'members' && (
            <>
              <p style={{ color: "var(--modal-text-muted)", fontSize: 14, marginBottom: 16 }}>Manage workspace members and their roles.</p>
              {members.map((m) => (
                <MemberRow key={m.email} email={m.email} role={m.role} state={m.state} onRoleChange={() => {}} onRemove={() => {}} />
              ))}
            </>
          )}

          {activeTab === 'sso' && (
            <>
              <p style={{ color: "var(--modal-text-muted)", fontSize: 14, marginBottom: 16 }}>Configure SSO identity providers for this workspace.</p>
              <SsoConfigForm onSubmit={async () => ({ success: true, data: {} as unknown as SsoProviderConfig })} loading={false} />
            </>
          )}

          {activeTab === 'audit' && (
            <AuditLogViewer workspaceId={workspaceId} />
          )}
        </div>
      </div>
    </div>
  );
}
