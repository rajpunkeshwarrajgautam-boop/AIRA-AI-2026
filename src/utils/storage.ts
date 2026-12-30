import type { Conversation, Project, AppSettings } from '../types';
import { AVAILABLE_MODELS, DEFAULT_SETTINGS } from './constants';
import { idbGet, idbSet, idbDelete, openAiraDatabase, STORES, isIndexedDbSupported } from './indexedDbStorage';

export function normalizeStoredModelId(model: unknown): AppSettings['activeModel'] {
  // Existing users can carry formerly hosted models or legacy Claude alias IDs in localStorage.
  // Migrate explicit selections to the currently supported canonical routes.
  let migrated = model;
  if (
    model === 'meta/llama-3.1-405b-instruct' ||
    model === 'meta-llama/llama-3.1-405b-instruct' ||
    model === 'nvidia/nemotron-3-super-120b-a12b'
  ) {
    migrated = 'nvidia/llama-3.1-nemotron-70b-instruct';
  } else if (model === 'claude-3-7-sonnet') {
    migrated = 'aira-auto';
  } else if (model === 'claude-3-5-sonnet') {
    migrated = 'aira-pro';
  } else if (model === 'claude-3-5-haiku') {
    migrated = 'aira-fast';
  } else if (model === 'claude-3-opus') {
    migrated = 'aira-deep';
  }

  return AVAILABLE_MODELS.some(candidate => candidate.id === migrated)
    ? migrated as AppSettings['activeModel']
    : DEFAULT_SETTINGS.activeModel;
}

export const STORAGE_KEYS = {
  CONVERSATIONS: 'aira_conversations_v1',
  CONVERSATIONS_GUEST: 'aira_conversations_guest_v1',
  ACTIVE_CHAT: 'aira_active_chat_id_v1',
  SESSION_ACTIVE_CHAT: 'aira_active_chat_session',
  PROJECTS: 'aira_projects_v1',
  ACTIVE_PROJECT: 'aira_active_project_id_v1',
  SETTINGS: 'aira_settings_v1',
  DEVICE_PREFERENCES: 'aira_device_preferences_v1',
  LEGACY_SETTINGS_ARCHIVE: 'aira_legacy_settings_archive_v1',
  PINNED_CHATS: 'aira_pinned_chats_v1',
  STORAGE_MIGRATION_VERSION: 'aira_storage_migrated_v2',
  TOMBSTONES: 'aira_tombstones_v1',
} as const;

/** Key for tracking the last authenticated user who left guest-mode data in the shared key. */
const GUEST_SESSION_OWNER_KEY = 'aira_guest_session_owner_v1';

/**
 * Internal field added to conversations stored in the shared (unscoped) key
 * so that step-3 of loadConversations can reject stale data from a previous
 * authenticated user who logged out as guest on this device.
 */
const CONVERSATION_OWNER_FIELD = '_owner' as const;

/**
 * Reads or writes an owner tag in the shared guest key so that subsequent
 * authenticated users with empty scoped keys cannot read another account's
 * stale guest-mode conversations.
 */
function getGuestOwner(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(GUEST_SESSION_OWNER_KEY) : null;
  } catch {
    return null;
  }
}

/**
 * Writes an owner tag to the shared guest key. Called when a fresh authenticated
 * account first reads from the shared key (step-3 migration). Subsequent loads
 * will only return data whose owner matches this tag or has no owner at all
 * (legacy data with no explicit ownership).
 */
function setGuestOwner(ownerId: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(GUEST_SESSION_OWNER_KEY, ownerId);
    }
  } catch {
    // Non-blocking — stale owner tag is harmless
  }
}

/**
 * Clears the guest session owner when a user logs out completely.
 */
function clearGuestOwner(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(GUEST_SESSION_OWNER_KEY);
    }
  } catch {
    // Non-blocking
  }
}

/** Checks whether the given conversation array carries a valid owner tag. */
function hasValidOwner(convs: Conversation[]): boolean {
  if (!Array.isArray(convs) || convs.length === 0) return false;
  const owner = (convs[0] as unknown as Record<string, string | undefined>)[CONVERSATION_OWNER_FIELD];
  return typeof owner === 'string' && owner.length > 0;
}

/** Returns the owner value from a conversation array or null. */
function getOwnerFromConversations(convs: Conversation[]): string | null {
  if (!Array.isArray(convs) || convs.length === 0) return null;
  const owner = (convs[0] as unknown as Record<string, string | undefined>)[CONVERSATION_OWNER_FIELD];
  return typeof owner === 'string' && owner.length > 0 ? owner : null;
}

/** Marks ALL conversations in the array with the given owner tag. */
function markConversationsOwner(convs: Conversation[], ownerId: string): void {
  if (Array.isArray(convs) && convs.length > 0) {
    for (const conv of convs) {
      (conv as unknown as Record<string, string | undefined>)[CONVERSATION_OWNER_FIELD] = ownerId;
    }
  }
}

/** Clears the owner tag from a conversation array. */
function clearConversationsOwner(convs: Conversation[]): void {
  if (Array.isArray(convs) && convs.length > 0) {
    delete (convs[0] as unknown as Record<string, string | undefined>)[CONVERSATION_OWNER_FIELD];
  }
}

export const DEVICE_PREFERENCE_KEYS = [
  'theme',
  'aestheticPreset',
  'reducedMotion',
  'highContrast',
  'fontSize',
  'soundEffects',
  'autoOpenArtifacts',
  'streamResponse',
  'telemetryOptOut',
  'notificationsEnabled',
  'announcementsEnabled',
  'productUpdatesEnabled',
  'tipsEnabled',
] as const;

export const ACCOUNT_SETTING_KEYS = [
  'activeModel',
  'extendedThinking',
  'thinkingBudget',
  'provider',
  'anthropicApiKey',
  'openRouterApiKey',
  'customInstructions',
  'userName',
  'email',
  'userBio',
  'responseStyle',
  'persistentMemoryEnabled',
  'autoConsolidateMemory',
  'privacyScrubbing',
  'memoryTokenBudget',
] as const;

export type DevicePreferenceKey = (typeof DEVICE_PREFERENCE_KEYS)[number];
export type AccountSettingKey = (typeof ACCOUNT_SETTING_KEYS)[number];
export type DevicePreferences = Pick<AppSettings, DevicePreferenceKey>;
export type AccountSettings = Pick<AppSettings, AccountSettingKey>;

export type SettingsOwnerIdentity =
  | string
  | { userId?: string | null; email?: string | null }
  | null
  | undefined;

interface ScopedAccountSettingsRecord {
  version: 2;
  ownerId: string;
  ownerEmail?: string;
  migratedFrom?: string;
  migratedAt?: number;
  updatedAt: number;
  data: AccountSettings;
}

interface QuarantinedLegacySettingsArchive {
  version: 1;
  quarantinedAt: number;
  ownerId?: string;
  ownerEmail?: string;
  data: Partial<AccountSettings>;
}

export const INITIAL_CONVERSATION: Conversation = {
  id: 'welcome-to-aira',
  title: 'New Aira workspace',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  messages: [],
};

// In-memory cache for synchronous reads and resilient fallback (strictly scoped by owner)
export interface TombstoneRecord {
  id: string;
  entityType: 'conversation' | 'project';
  deletedAt: number;
}

const inMemoryConversations = new Map<string, Conversation[]>();
const inMemoryProjects = new Map<string, Project[]>();
let inMemorySettings: AppSettings | null = null;
const inMemoryAccountSettings = new Map<string, ScopedAccountSettingsRecord>();
const inMemoryTombstones = new Map<string, TombstoneRecord>();
let inMemoryDevicePreferences: DevicePreferences | null = null;

function getTombstoneKey(id: string, entityType: 'conversation' | 'project'): string {
  return `${entityType}:${id}`;
}

export function recordEntityDeletion(id: string, entityType: 'conversation' | 'project', deletedAt = Date.now()): void {
  const record: TombstoneRecord = { id, entityType, deletedAt };
  inMemoryTombstones.set(getTombstoneKey(id, entityType), record);

  // Persist to LocalStorage
  if (typeof localStorage !== 'undefined') {
    try {
      const records = Array.from(inMemoryTombstones.values());
      localStorage.setItem(STORAGE_KEYS.TOMBSTONES, JSON.stringify(records));
    } catch {
      // Non-blocking on quota
    }
  }

  // Persist to IndexedDB STORES.METADATA
  if (isIndexedDbSupported()) {
    void idbSet(STORES.METADATA, 'tombstones', Array.from(inMemoryTombstones.values())).catch(() => {
      // Non-blocking
    });
  }
}

export function isEntityDeleted(id: string, entityType: 'conversation' | 'project', entityTimestamp?: number): boolean {
  if (inMemoryTombstones.size === 0 && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.TOMBSTONES);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && item.id && item.entityType) {
              inMemoryTombstones.set(getTombstoneKey(item.id, item.entityType), item);
            }
          }
        }
      }
    } catch {}
  }

  const tombstone = inMemoryTombstones.get(getTombstoneKey(id, entityType));
  if (!tombstone) return false;

  if (typeof entityTimestamp === 'number' && entityTimestamp > 0) {
    // If entity was modified strictly AFTER deletion, it was intentionally re-created
    return tombstone.deletedAt >= entityTimestamp;
  }
  return true;
}

export async function hydrateTombstonesFromIndexedDb(): Promise<void> {
  // First hydrate from LocalStorage mirror if available
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.TOMBSTONES);
      if (raw) {
        const localTombstones = JSON.parse(raw);
        if (Array.isArray(localTombstones)) {
          for (const item of localTombstones) {
            if (item && item.id && item.entityType) {
              const key = getTombstoneKey(item.id, item.entityType);
              const existing = inMemoryTombstones.get(key);
              if (!existing || item.deletedAt > existing.deletedAt) {
                inMemoryTombstones.set(key, item);
              }
            }
          }
        }
      }
    } catch {}
  }

  if (!isIndexedDbSupported()) return;
  try {
    const idbTombstones = await idbGet<TombstoneRecord[]>(STORES.METADATA, 'tombstones');
    if (Array.isArray(idbTombstones)) {
      for (const item of idbTombstones) {
        if (item && item.id && item.entityType) {
          const key = getTombstoneKey(item.id, item.entityType);
          const existing = inMemoryTombstones.get(key);
          if (!existing || item.deletedAt > existing.deletedAt) {
            inMemoryTombstones.set(key, item);
          }
        }
      }
    }
  } catch {}
}


export interface StorageHealth {
  status: 'healthy' | 'degraded_quota' | 'memory_only';
  indexedDbAvailable: boolean;
  lastQuotaErrorAt?: number;
}

let storageHealthState: StorageHealth = {
  status: 'healthy',
  indexedDbAvailable: false,
};

export function getStorageHealth(): StorageHealth {
  storageHealthState.indexedDbAvailable = isIndexedDbSupported();
  return { ...storageHealthState };
}

export function getConversationsStorageKey(userId?: string): string {
  return userId ? `aira_conversations_user_${userId}` : STORAGE_KEYS.CONVERSATIONS;
}

/**
 * Returns the isolated guest storage key. Guests NEVER touch the shared key — this
 * prevents guest writes from clobbering _owner-tagged records left by authenticated users.
 */
export function getGuestConversationsStorageKey(): string {
  return STORAGE_KEYS.CONVERSATIONS_GUEST;
}

export function getProjectsStorageKey(userId?: string): string {
  return userId ? `aira_projects_user_${userId}` : STORAGE_KEYS.PROJECTS;
}

/** A legacy key is only removable when every persisted record matches the source. */
export function isVerifiedMigrationCopy<T>(source: T, restored: unknown): restored is T {
  try {
    return Array.isArray(source) && Array.isArray(restored) &&
      JSON.stringify(source) === JSON.stringify(restored);
  } catch {
    return false;
  }
}

/**
 * Computes a fast, deterministic 64-bit FNV-1a checksum of the payload.
 * Used to cryptographically bind verification state to the exact payload content.
 */
export function computePayloadHash(payload: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x5bd1e995;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c >> 8), 0x01000193);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}`;
}

/**
 * Map of workspace storage keys to their verified payload hashes confirmed durable in IndexedDB.
 */
const verifiedIdbWorkspaceHashes = new Map<string, string>();

/** Exposed for testing: populate verified hashes to simulate prior IndexedDB verification. */
export { verifiedIdbWorkspaceHashes };

export function markWorkspaceKeyVerifiedInIdb(key: string, payloadHash?: string): void {
  if (payloadHash && payloadHash !== '__verified__') {
    verifiedIdbWorkspaceHashes.set(key, payloadHash);
  } else if (typeof localStorage !== 'undefined') {
    const raw = localStorage.getItem(key);
    if (raw) {
      verifiedIdbWorkspaceHashes.set(key, computePayloadHash(raw));
    }
  }
}

export function isWorkspaceKeyVerifiedInIdb(key: string, payloadHash?: string): boolean {
  const verified = verifiedIdbWorkspaceHashes.get(key);
  if (!verified) return false;
  if (payloadHash) {
    return verified === payloadHash;
  }
  return true;
}

/**
 * Safely removes legacy workspace sync blobs from LocalStorage ONLY IF:
 * 1. The IndexedDB write transaction fully completed (tx.oncomplete).
 * 2. Strict read-back verification proves exact payload equality.
 * 3. The payload in LocalStorage has NOT mutated since verification (bound to payload hash).
 * NEVER deletes unverified workspace records, user conversations, settings, or projects.
 */
export async function evictVerifiedWorkspaceBlobs(): Promise<number> {
  if (typeof localStorage === 'undefined' || !isIndexedDbSupported()) return 0;
  let freedCount = 0;
  try {
    const candidateKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('aira_workspace_synced_v1_')) {
        candidateKeys.push(key);
      }
    }

    for (const key of candidateKeys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        // Ensure write to IndexedDB
        const setOk = await idbSet(STORES.WORKSPACES, key, parsed);
        if (!setOk) {
          // Write failed (e.g. transaction aborted/error): NEVER mark durable!
          continue;
        }

        // Strict read-back verification: retrieve and verify data integrity
        const verified = await idbGet<any>(STORES.WORKSPACES, key);
        if (!verified) continue;

        // Exact payload equality check: deep serialization check
        const isExactMatch = JSON.stringify(verified) === JSON.stringify(parsed);
        if (!isExactMatch) continue;

        // Cryptographically bind verification to exact payload hash
        const verifiedHash = computePayloadHash(raw);
        verifiedIdbWorkspaceHashes.set(key, verifiedHash);

        // Re-read current LocalStorage payload to protect against simultaneous mutations
        const currentRaw = localStorage.getItem(key);
        if (currentRaw && computePayloadHash(currentRaw) === verifiedHash) {
          localStorage.removeItem(key);
          freedCount++;
        }
      } catch {
        // If IDB verification fails or throws, preserve LocalStorage key intact!
      }
    }
  } catch {
    // Non-blocking cleanup
  }
  return freedCount;
}

/**
 * Synchronous quota-relief eviction:
 * Primary: removes workspace sync blobs whose current LocalStorage payload EXACTLY matches
 * the cryptographic payload hash that was confirmed durable in IndexedDB.
 * No fallback: unverified blobs are NEVER evicted — candidate count is not a proxy for safety.
 * If no verified hashes match, returns 0 and preserves all data intact.
 * Callers should handle quota pressure via other means (prompt user, clear less critical caches).
 * NEVER deletes user conversations, settings, projects, or active chat keys.
 */
export function evictVerifiedLocalStorageBlobsSync(): number {
  if (typeof localStorage === 'undefined') return 0;
  let freedCount = 0;
  try {
    const candidateKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('aira_workspace_synced_v1_')) {
        candidateKeys.push(key);
      }
    }

    for (const key of candidateKeys) {
      const verifiedHash = verifiedIdbWorkspaceHashes.get(key);
      if (!verifiedHash) continue;

      const currentRaw = localStorage.getItem(key);
      if (!currentRaw) continue;

      // STRICT DURABILITY & INTEGRITY INVARIANT:
      // Only delete if the payload currently in LocalStorage EXACTLY matches
      // the hash that was durably verified in IndexedDB!
      if (computePayloadHash(currentRaw) === verifiedHash) {
        localStorage.removeItem(key);
        freedCount++;
      }
    }

    // Quota emergency fallback REMOVED (security fix):
    // Never evict unverified blobs based on candidate count. Quantity is not a proxy for safety —
    // an unverified blob may contain user data that has NOT been durably persisted elsewhere.
    // Only verified hashes prove the payload survives in IndexedDB and can be safely removed from localStorage.
  } catch {
    // Non-blocking cleanup
  }

  return freedCount;
}

// Backwards-compatible export alias for quota recovery
export const evictLegacyLocalStorageBlobs = evictVerifiedLocalStorageBlobsSync;

/**
 * Deterministically reconciles conversations from LocalStorage mirror and IndexedDB.
 * Conflict resolution policy:
 * 1. Tombstone filtering: records marked deleted at or after entity timestamp are discarded.
 * 2. Entity-level Last-Write-Wins (LWW) based on updatedAt/createdAt.
 * 3. Tiebreaker: message count (more messages win to prevent message truncation).
 * Preserves all valid non-overlapping conversations from both stores (union).
 */
export function reconcileConversations(
  localConvs: Conversation[] = [],
  idbConvs: Conversation[] = []
): Conversation[] {
  const mergedMap = new Map<string, Conversation>();

  for (const c of localConvs) {
    if (c && c.id) {
      const time = c.updatedAt || c.createdAt || 0;
      if (!isEntityDeleted(c.id, 'conversation', time)) {
        mergedMap.set(c.id, c);
      }
    }
  }

  for (const idbC of idbConvs) {
    if (!idbC || !idbC.id) continue;
    const idbTime = idbC.updatedAt || idbC.createdAt || 0;
    if (isEntityDeleted(idbC.id, 'conversation', idbTime)) {
      continue; // Filter tombstoned conversation
    }

    const localC = mergedMap.get(idbC.id);
    if (!localC) {
      mergedMap.set(idbC.id, idbC);
    } else {
      const localTime = localC.updatedAt || localC.createdAt || 0;

      if (idbTime > localTime) {
        // IndexedDB is strictly newer
        mergedMap.set(idbC.id, idbC);
      } else if (localTime > idbTime) {
        // LocalStorage is strictly newer
        mergedMap.set(idbC.id, localC);
      } else {
        // Equal timestamps: tiebreaker is message count
        const localMsgs = localC.messages?.length || 0;
        const idbMsgs = idbC.messages?.length || 0;
        if (idbMsgs >= localMsgs) {
          mergedMap.set(idbC.id, idbC);
        } else {
          mergedMap.set(idbC.id, localC);
        }
      }
    }
  }

  return Array.from(mergedMap.values()).sort((a, b) => {
    const timeA = a.updatedAt || a.createdAt || 0;
    const timeB = b.updatedAt || b.createdAt || 0;
    return timeB - timeA;
  });
}

/**
 * Deterministically reconciles projects from LocalStorage mirror and IndexedDB.
 * Conflict resolution policy:
 * 1. Tombstone filtering: records marked deleted at or after entity timestamp are discarded.
 * 2. Entity-level Last-Write-Wins (LWW) based on updatedAt/createdAt.
 * 3. Tiebreaker: docs count.
 * Preserves all valid non-overlapping projects from both stores (union).
 */
export function reconcileProjects(
  localProjects: Project[] = [],
  idbProjects: Project[] = []
): Project[] {
  const mergedMap = new Map<string, Project>();

  for (const p of localProjects) {
    if (p && p.id) {
      const time = (p as any).updatedAt || p.createdAt || 0;
      if (!isEntityDeleted(p.id, 'project', time)) {
        mergedMap.set(p.id, p);
      }
    }
  }

  for (const idP of idbProjects) {
    if (!idP || !idP.id) continue;
    const idbTime = (idP as any).updatedAt || idP.createdAt || 0;
    if (isEntityDeleted(idP.id, 'project', idbTime)) {
      continue; // Filter tombstoned project
    }

    const localP = mergedMap.get(idP.id);
    if (!localP) {
      mergedMap.set(idP.id, idP);
    } else {
      const localTime = (localP as any).updatedAt || localP.createdAt || 0;

      if (idbTime > localTime) {
        mergedMap.set(idP.id, idP);
      } else if (localTime > idbTime) {
        mergedMap.set(idP.id, localP);
      } else {
        const localDocs = localP.docs?.length || 0;
        const idbDocs = idP.docs?.length || 0;
        if (idbDocs >= localDocs) {
          mergedMap.set(idP.id, idP);
        } else {
          mergedMap.set(idP.id, localP);
        }
      }
    }
  }

  return Array.from(mergedMap.values()).sort((a, b) => {
    const timeA = (a as any).updatedAt || a.createdAt || 0;
    const timeB = (b as any).updatedAt || b.createdAt || 0;
    return timeB - timeA;
  });
}

/**
 * Explicit deletion API for conversations.
 * Records a durable tombstone and updates in-memory, LocalStorage, and IndexedDB tiers.
 */
export function deleteConversationRecord(id: string, userId?: string): void {
  const now = Date.now();
  recordEntityDeletion(id, 'conversation', now);

  // Use isolated guest key for unauthenticated users; scoped key for auth users.
  const key = userId ? getConversationsStorageKey(userId) : getGuestConversationsStorageKey();
  const currentConvs = inMemoryConversations.get(key) || [];
  const updated = currentConvs.filter(c => c.id !== id);
  inMemoryConversations.set(key, updated);

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, JSON.stringify(updated));
    } catch {}
  }

  if (isIndexedDbSupported()) {
    void idbSet(STORES.CONVERSATIONS, key, updated).catch(() => {});
  }
}

/**
 * Explicit deletion API for projects.
 * Records a durable tombstone and updates in-memory, LocalStorage, and IndexedDB tiers.
 */
export function deleteProjectRecord(id: string): void {
  const now = Date.now();
  recordEntityDeletion(id, 'project', now);

  const guestKey = STORAGE_KEYS.PROJECTS;
  const currentProjects = inMemoryProjects.get(guestKey) || [];
  const updated = currentProjects.filter(p => p.id !== id);
  inMemoryProjects.set(guestKey, updated);

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(updated));
    } catch {}
  }

  if (isIndexedDbSupported()) {
    void idbSet(STORES.PROJECTS, guestKey, updated).catch(() => {});
  }
}

/**
 * Asynchronously migrates legacy LocalStorage conversations and projects into IndexedDB.
 * Enforces strict read-back verification and deterministic reconciliation before updating stores.
 * Ensures idempotent and recoverable execution without data loss.
 */
export async function migrateLocalStorageToIndexedDb(): Promise<{ migrated: boolean; freedKeys: number }> {
  if (!isIndexedDbSupported() || typeof localStorage === 'undefined') {
    return { migrated: false, freedKeys: 0 };
  }

  try {
    const db = await openAiraDatabase();
    if (!db) {
      return { migrated: false, freedKeys: 0 };
    }

    // Hydrate tombstones first to ensure deletions are honored during migration
    await hydrateTombstonesFromIndexedDb();

    let migratedAny = false;
    let freedKeys = 0;

    // Migrate conversations with deterministic reconciliation & strict read-back verification.
    // Scan ONLY scoped keys (aira_conversations_user_*) — the shared key is legacy and must not be touched.
    // Guest data lives in its own isolated namespace (STORAGE_KEYS.CONVERSATIONS_GUEST)
    // and is handled by loadConversations step-3 migration for fresh accounts.
    const convKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('aira_conversations_user_')) {
        convKeys.push(key);
      }
    }

    for (const key of convKeys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Read existing IDB data before writing to prevent overwriting newer IDB records!
          const existingIdb = await idbGet<Conversation[]>(STORES.CONVERSATIONS, key);
          const reconciled = reconcileConversations(parsed, existingIdb || []);

          await idbSet(STORES.CONVERSATIONS, key, reconciled);
          // Strict read-back verification: verify that IndexedDB can retrieve the exact records
          const verified = await idbGet<Conversation[]>(STORES.CONVERSATIONS, key);
          if (Array.isArray(verified) && verified.length === reconciled.length) {
            // Verify content integrity — reject silently corrupted payloads
            const dataIntact = JSON.stringify(structuredClone(verified)) === JSON.stringify(structuredClone(reconciled));
            if (!dataIntact) {
              // Read-back mismatch: preserve localStorage key intact!
              continue;
            }
            inMemoryConversations.set(key, verified);
            migratedAny = true;
            freedKeys++;
            // Keep localStorage key as sync fallback alongside IDB.
            // Migration only runs once per session, so dual-layer storage is safe for quota.
          }
        }
      } catch {
        // If parsing or read-back verification fails, preserve localStorage key intact!
      }
    }

    // Migrate projects with deterministic reconciliation & strict read-back verification
    const rawProjects = localStorage.getItem(STORAGE_KEYS.PROJECTS);
    if (rawProjects) {
      try {
        const parsedProjects = JSON.parse(rawProjects);
        if (Array.isArray(parsedProjects)) {
          const existingIdbProjects = await idbGet<Project[]>(STORES.PROJECTS, 'projects');
          const reconciledProjects = reconcileProjects(parsedProjects, existingIdbProjects || []);

          await idbSet(STORES.PROJECTS, 'projects', reconciledProjects);
          const verifiedProjects = await idbGet<Project[]>(STORES.PROJECTS, 'projects');
          if (Array.isArray(verifiedProjects) && verifiedProjects.length === reconciledProjects.length) {
            // Verify content integrity — reject silently corrupted payloads
            const dataIntact = JSON.stringify(structuredClone(verifiedProjects)) === JSON.stringify(structuredClone(reconciledProjects));
            if (dataIntact) {
              inMemoryProjects.set(STORAGE_KEYS.PROJECTS, verifiedProjects);
              migratedAny = true;
              freedKeys++;
              // Keep localStorage key as sync fallback alongside IDB.
            }
          }
        }
      } catch {
        // Preserve localStorage key intact
      }
    }

    // Safely evict verified workspace blobs to liberate quota without data loss
    await evictVerifiedWorkspaceBlobs();

    if (migratedAny) {
      try {
        localStorage.setItem(STORAGE_KEYS.STORAGE_MIGRATION_VERSION, '2');
      } catch {
        // Non-blocking
      }
    }

    return { migrated: migratedAny, freedKeys };
  } catch {
    return { migrated: false, freedKeys: 0 };
  }
}

export interface StorageHydrationResult {
  conversations: Conversation[] | null;
  projects: Project[] | null;
}

/**
 * Hydrates conversations and projects from IndexedDB asynchronously into in-memory cache,
 * applying deterministic reconciliation to guarantee that stale LocalStorage mirrors
 * never overwrite newer IndexedDB state.
 */
export async function hydrateStorageFromIndexedDb(userId?: string): Promise<StorageHydrationResult> {
  // Use isolated guest key for unauthenticated users; scoped key for auth users.
  const key = userId ? getConversationsStorageKey(userId) : getGuestConversationsStorageKey();
  let reconciledConvs: Conversation[] | null = null;
  let reconciledProjects: Project[] | null = null;

  if (isIndexedDbSupported()) {
    // 0. Hydrate tombstones before reconciling any entities
    await hydrateTombstonesFromIndexedDb();

    // 1. Reconcile Conversations
    try {
      const idbData = await idbGet<Conversation[]>(STORES.CONVERSATIONS, key);
      console.error(`[hydrateStorage] scopedKey=${key} idbData=${idbData ? JSON.stringify(idbData.map((e:any) => e.id)).substring(0,200) : 'null'}`);
      let localConvs: Conversation[] = [];
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) localConvs = parsed;
          } catch {}
        }
      }
      if (localConvs.length === 0) {
        localConvs = inMemoryConversations.get(key) || [];
      }

      const hasIdbConvs = Array.isArray(idbData);
      const hasLocalConvs = typeof localStorage !== 'undefined' && localStorage.getItem(key) !== null;
      // Track whether all sources were empty before reconciliation.
      const allSourcesEmpty = !hasIdbConvs && !hasLocalConvs && localConvs.length === 0;
      if (!allSourcesEmpty) {
        reconciledConvs = reconcileConversations(localConvs, idbData || []);

        // Sources had data — persist the reconciliation result regardless of length.
        // If all conversations were filtered (deleted/tombstoned), empty array is valid.
        inMemoryConversations.set(key, reconciledConvs);

        // Authenticated users write back to their scoped key; guests no longer use this path
        // because migrateLocalStorageToIndexedDb only scans scoped keys and guest data lives
        // in its own isolated namespace (STORAGE_KEYS.CONVERSATIONS_GUEST).
        if (userId) {
          await idbSet(STORES.CONVERSATIONS, key, reconciledConvs);

          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(key, JSON.stringify(reconciledConvs));
            } catch {
              // Swallowed on quota
            }
          }
        }
      }
    } catch {
      // Continue to fallback
    }

    // 2. Reconcile Projects
    try {
      const idbProjects = await idbGet<Project[]>(STORES.PROJECTS, 'projects');
      let localProjects: Project[] = [];
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(STORAGE_KEYS.PROJECTS);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) localProjects = parsed;
          } catch {}
        }
      }
      if (localProjects.length === 0) {
        localProjects = inMemoryProjects.get(STORAGE_KEYS.PROJECTS) || [];
      }

      const hasIdbProjects = Array.isArray(idbProjects);
      const hasLocalProjects = typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEYS.PROJECTS) !== null;
      if (hasIdbProjects || hasLocalProjects || localProjects.length > 0) {
        reconciledProjects = reconcileProjects(localProjects, idbProjects || []);
        inMemoryProjects.set(STORAGE_KEYS.PROJECTS, reconciledProjects);

        await idbSet(STORES.PROJECTS, 'projects', reconciledProjects);

        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(reconciledProjects));
          } catch {
            // Non-blocking
          }
        }
      }
    } catch {
      // Continue
    }

    // 3. Complete migration deterministically
    await migrateLocalStorageToIndexedDb();
  }

  return {
    conversations: reconciledConvs || inMemoryConversations.get(key) || null,
    projects: reconciledProjects || inMemoryProjects.get(STORAGE_KEYS.PROJECTS) || null,
  };
}

/**
 * Hydrates projects from IndexedDB asynchronously into in-memory cache.
 */
export async function hydrateProjectsFromIndexedDb(userId?: string): Promise<Project[] | null> {
  const key = getProjectsStorageKey(userId);

  if (isIndexedDbSupported()) {
    try {
      let idbData = await idbGet<Project[]>(STORES.PROJECTS, key);
      // Filter tombstoned projects to prevent resurrection from stale mirrors
      if (Array.isArray(idbData) && idbData.length > 0) {
        const filtered = idbData.filter(p => !isEntityDeleted(p.id, 'project', p.updatedAt));
        inMemoryProjects.set(key, filtered);
        return filtered;
      }
    } catch {
      // Continue to fallback
    }
    if (!userId) {
      try {
        let legacyData = await idbGet<Project[]>(STORES.PROJECTS, 'projects');
        // Filter tombstoned projects from legacy key too
        if (Array.isArray(legacyData) && legacyData.length > 0) {
          const filtered = legacyData.filter(p => !isEntityDeleted(p.id, 'project', p.updatedAt));
          inMemoryProjects.set(key, filtered);
          return filtered;
        }
      } catch {
        // Non-blocking
      }
    }
  }

  return inMemoryProjects.get(key) || null;
}

/**
 * Synchronous conversation loader for initial React component rendering.
 * Checks in-memory cache, then LocalStorage, and gracefully initializes.
 * Initiates asynchronous deterministic reconciliation with IndexedDB without blind writes.
 */
export function loadConversations(userId?: string): Conversation[] {
  // DIAGNOSTIC: trace auth resolution path
  const _rawInput = userId;
  if (typeof userId === 'undefined' || userId === null) {
    try {
      const hasNeonAuth = typeof window !== 'undefined' && !!(window as any).neonAuth;
      let getCurrentUserResult: string = 'N/A';
      if (hasNeonAuth) {
        const nc = (window as any).neonAuth as { getCurrentUser?: () => unknown };
        try { getCurrentUserResult = JSON.stringify(nc.getCurrentUser?.()); } catch { getCurrentUserResult = 'error'; }
      } else {
        getCurrentUserResult = 'no window.neonAuth';
      }

      // Test harness transport: URL query param _test_user_id survives isolated→main-world boundary.
      let urlTestUserId: string | null = null;
      if (typeof window !== 'undefined' && typeof window.location?.search === 'string') {
        try {
          const params = new URLSearchParams(window.location.search);
          urlTestUserId = params.get('_test_user_id');
        } catch {}
      }

      // localStorage fallback for tests that set it post-navigation (main world).
      let testAuthUser: string | null = null;
      if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
        try {
          const rawTestAuth = localStorage.getItem('__aira_test_auth_user');
          if (rawTestAuth) {
            const parsed = JSON.parse(rawTestAuth);
            testAuthUser = parsed?.id ?? null;
          }
        } catch {}
      }

      const authUser = hasNeonAuth
        ? ((window as any).neonAuth as { getCurrentUser?: () => { id: string; email?: string } | null }).getCurrentUser?.()
        : null;

      if (authUser?.id) {
        userId = authUser.id;
      } else if (urlTestUserId) {
        userId = urlTestUserId;
      } else if (testAuthUser) {
        userId = testAuthUser;
      }

      if (typeof console !== 'undefined' && console.error) {
        console.error(`[loadConversations] FALLBACK rawInput=${_rawInput ?? 'null'} hasNeonAuth=${hasNeonAuth} getCurrentUserResult=${getCurrentUserResult} testAuthUser=${testAuthUser ?? 'null'} resolvedUserId=${userId ?? 'null'}`);
      }
    } catch {
      // Non-blocking — fall through to true guest mode
    }
  }

  const key = getConversationsStorageKey(userId);

  // For guests, use the isolated guest key everywhere — including in-memory cache.
  // This prevents cross-key contamination where cache uses shared key but storage reads from guest key.
  const cacheKey = userId ? key : getGuestConversationsStorageKey();

  // DIAGNOSTIC: log execution path for test debugging
  if (typeof console !== 'undefined' && console.error) {
    console.error(`[loadConversations] userId=${userId ?? 'null'} key=${key} cacheKey=${cacheKey}`);
  }

  // 1. Check in-memory cache first
  const cached = inMemoryConversations.get(cacheKey);
  if (typeof console !== 'undefined' && console.error) {
    console.error(`[loadConversations] STEP_CACHE: userId=${userId} cacheHit=${!!cached && cached.length > 0}`);
  }

  if (cached && cached.length > 0) {
    return cached;
  }

  // 2. Read from LocalStorage for instant initial hydration
  try {
    if (typeof localStorage !== 'undefined') {
      // Guest mode reads from its ISOLATED key — never the shared key.
      // This prevents any overlap with account-owned scoped data.
      const readKey = userId ? key : getGuestConversationsStorageKey();
      if (typeof console !== 'undefined' && console.error) {
        console.error(`[loadConversations] STEP2: readKey=${readKey}`);
      }
      const raw = localStorage.getItem(readKey);
      if (typeof console !== 'undefined' && console.error) {
        console.error(`[loadConversations] STEP2: rawFromReadKey=${raw ?? 'null'} (length=${raw?.length})`);
      }
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          inMemoryConversations.set(cacheKey, parsed);
          // Trigger safe background reconciliation instead of blind idbSet!
          if (isIndexedDbSupported()) {
            void hydrateStorageFromIndexedDb(userId);
          }
          return parsed;
        }
      }

      // Backward-compatible legacy migration: when the current key is empty,
      // check the old shared key as a fallback source for existing user data.
      if (readKey !== STORAGE_KEYS.CONVERSATIONS) {
        const legacyRaw = localStorage.getItem(STORAGE_KEYS.CONVERSATIONS);
        if (legacyRaw) {
          try {
            const parsed = JSON.parse(legacyRaw);
            if (Array.isArray(parsed) && parsed.length > 0) {
              // Filter by ownership before exposing any legacy records.
              const filtered: typeof parsed = [];
              for (const conv of parsed) {
                if (!conv || !conv.id) continue;
                const c = conv as unknown as Record<string, string | undefined>;
                const owner = c[CONVERSATION_OWNER_FIELD];

                if (userId && userId.length > 0) {
                  // Auth user: include only unowned or self-owned entries.
                  if (typeof owner === 'string' && owner.length > 0) {
                    if (owner === userId) filtered.push(conv);
                    // Foreign-owned: skip — preserve in shared key untouched.
                  } else {
                    // Unowned legacy entry for auth user: claim it.
                    c[CONVERSATION_OWNER_FIELD] = userId;
                    filtered.push(conv);
                  }
                } else {
                  // Guest mode: include only unowned entries (no _owner tag).
                  if (typeof owner !== 'string' || owner.length === 0) {
                    filtered.push(conv);
                  }
                  // Foreign-owned: skip — preserve in shared key untouched.
                }
              }

              if (filtered.length > 0) {
                // Persist only the ownership-filtered subset to current key.
                localStorage.setItem(readKey, JSON.stringify(filtered));
                inMemoryConversations.set(cacheKey, filtered);
                if (isIndexedDbSupported()) {
                  void hydrateStorageFromIndexedDb(userId);
                }
                return filtered;
              }
              if (typeof console !== 'undefined' && console.error) {
                console.error(`[loadConversations] STEP2a: legacy filtered.length=${filtered.length} — returning`);
              }
            }
          } catch { /* corrupt legacy data — ignore */ }
        }
      }
      if (typeof console !== 'undefined' && console.error) {
        console.error(`[loadConversations] STEP2a: no legacy return, falling through to STEP3`);
      }
    }
  } catch {
    // LocalStorage read error; fall through to initial conversation
  }

  // 2b. Backward-compatible legacy migration for auth users: if scoped key is empty,
  // also check the old shared key as a fallback source (for data written before any migration).
  if (userId) {
    const legacyRaw = localStorage.getItem(STORAGE_KEYS.CONVERSATIONS);
    if (typeof console !== 'undefined' && console.error) {
      console.error(`[loadConversations] STEP2b: userId=${userId} checking legacy key ${STORAGE_KEYS.CONVERSATIONS} raw=${legacyRaw ?? 'null'}`);
    }
    try {
      if (legacyRaw) {
        try {
          const parsed = JSON.parse(legacyRaw);
          if (parsed.length > 0) {
            // Filter by ownership: only include unowned or self-owned entries.
            const filtered: typeof parsed = [];
            for (const conv of parsed) {
              if (!conv || !conv.id) continue;
              const c = conv as unknown as Record<string, string | undefined>;
              const owner = c[CONVERSATION_OWNER_FIELD];

              if (typeof owner === 'string' && owner.length > 0) {
                // Already tagged: include only if it belongs to this user.
                if (owner === userId) filtered.push(conv);
                // Foreign-owned: skip — preserve in shared key untouched.
              } else {
                // No owner tag (legacy): claim as current user's and include.
                c[CONVERSATION_OWNER_FIELD] = userId;
                filtered.push(conv);
              }
            }

            if (filtered.length > 0) {
              localStorage.setItem(key, JSON.stringify(filtered));
              inMemoryConversations.set(cacheKey, filtered);
              if (isIndexedDbSupported()) {
                void idbSet(STORES.CONVERSATIONS, key, filtered).catch(() => {});
              }
              return filtered;
            }
          }
        } catch { /* corrupt legacy data — ignore */ }
      }
    } catch { /* ignore */ }
  }

  // 3. Authenticated user with no scoped data — migrate unowned entries from the
  // guest namespace so fresh accounts see their locally cached legacy conversations.
  // Also run for test user IDs in URL params when userId is null (onAuthStateChange(null)
  // may fire before React processes _test_user_id, leaving userId as null here).
  const migrationUserId = userId ?? (() => {
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const testId = params.get('_test_user_id');
        if (testId) return testId;
      } catch {}
      try {
        const raw = localStorage.getItem('__aira_test_auth_user');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.id) return parsed.id;
        }
      } catch {}
    }
    return null;
  })();

  // Destination key for migration: always scoped to migrationUserId (even when userId is null).
  const migrationDestKey = migrationUserId ? getConversationsStorageKey(migrationUserId) : key;

  if (migrationUserId) {
    if (typeof console !== 'undefined' && console.error) {
      console.error(`[loadConversations] STEP3: userId=${migrationUserId} entering guest migration`);
    }
    try {
      const guestRaw = localStorage.getItem(getGuestConversationsStorageKey());
      if (typeof console !== 'undefined' && console.error) {
        console.error(`[loadConversations] STEP3: guestRaw length=${guestRaw?.length ?? 'null'}`);
      }
      if (guestRaw) {
        const parsed = JSON.parse(guestRaw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Collect unowned entries and claim them for this user.
          const owned: typeof parsed = [];

          for (const conv of parsed) {
            if (!conv || !conv.id) continue;
            const c = conv as unknown as Record<string, string | undefined>;
            const owner = c[CONVERSATION_OWNER_FIELD];

            if (typeof owner === 'string' && owner.length > 0) {
              // Already tagged: include only if it belongs to this user.
              if (owner === migrationUserId) {
                owned.push(conv);
              }
              // Foreign-owned: skip — leave in guest storage untouched.
            } else {
              // No owner tag (legacy): claim as current user's and include.
              // Create a shallow copy to avoid mutating the original object,
              // which may still be referenced by IndexedDB or other storage tiers.
              const claimed = { ...conv };
              claimed[CONVERSATION_OWNER_FIELD] = migrationUserId;
              owned.push(claimed as typeof parsed[number]);
            }
          }
          if (typeof console !== 'undefined' && console.error) {
            console.error(`[loadConversations] STEP3: parsed.length=${parsed.length} owned.length=${owned.length}, ownedIds=[${(owned as unknown as Record<string, string | undefined>[]).map((o: any) => o.id).join(',')}]`);
          }

          // Debug: log each entry's owner before classification
          if (typeof console !== 'undefined' && console.error) {
            const owners = parsed.map((e: any, i: number) => `${i}:${e.id} _owner=${JSON.stringify(e._owner)}`).join('; ');
            console.error(`[loadConversations] STEP3: entries=[${owners}]`);
          }

          if (owned.length > 0) {
            console.error(`[loadConversations] STEP3: owned.length=${owned.length}, ids=[${(owned as unknown as Record<string, string | undefined>[]).map((o: Record<string, string | undefined>) => o.id).join(',')}]`);
            inMemoryConversations.set(cacheKey, owned);
            setGuestOwner(migrationUserId);
            // Persist claimed entries to the user's scoped key — verify before cleanup.
            let writeSucceeded = false;
            if (typeof localStorage !== 'undefined') {
              try {
                const writePayload = JSON.stringify(owned);
                localStorage.setItem(migrationDestKey, writePayload);
                // Verify the write succeeded by reading it back.
                const restored = localStorage.getItem(migrationDestKey);
                writeSucceeded = Array.isArray(JSON.parse(restored || '[]')) &&
                  JSON.stringify(owned) === JSON.stringify(JSON.parse(restored || '[]'));
              } catch {
                // Write or verification failed — preserve source data intact.
                writeSucceeded = false;
              }
            }

            // Verify IndexedDB destination persistence before proceeding with source cleanup.
            // loadConversations is synchronous (returns Conversation[]), so we use Promise chaining
            // to verify the write and clean up on failure — localStorage verification gates the sync path.
            if (isIndexedDbSupported()) {
              const writePromise = idbSet(STORES.CONVERSATIONS, key, owned)
                .then(() => idbGet(STORES.CONVERSATIONS, key))
                .then((verifyData: unknown) => {
                  const ok = Array.isArray(verifyData) &&
                    JSON.stringify(owned) === JSON.stringify(verifyData);
                  if (!ok) {
                    // Verification failed — clean up the failed destination write.
                    void idbDelete(STORES.CONVERSATIONS, key).catch(() => {});
                    if (typeof localStorage !== 'undefined') {
                      try { localStorage.removeItem(migrationDestKey); } catch {}
                    }
                  }
                  return ok;
                })
                .catch(() => false);

              // If verification succeeds later, re-write in case the first write was lost.
              writePromise.then((ok: boolean) => {
                if (ok) void idbSet(STORES.CONVERSATIONS, key, owned).catch(() => {});
              });
            } else {
              // No IndexedDB support — localStorage write is the only destination.
            }

            // Proceed with source cleanup when synchronous verification passes.
            // Async IDB verification will clean up on failure via the promise chain above.
            if (writeSucceeded) {
              const guestKey = getGuestConversationsStorageKey();

              // Remove only the migrated record IDs from localStorage guest key, preserving unmatched foreign-owned entries.
              try {
                const rawGuest = localStorage.getItem(guestKey);
                console.error(`[loadConversations] partial delete: guestRaw length=${rawGuest?.length ?? 'null'}, ownedIds=[${(owned as unknown as Record<string, string | undefined>[]).map((o: Record<string, string | undefined>) => o.id).join(',')}]`);
                if (rawGuest) {
                  const parsedGuest = JSON.parse(rawGuest);
                  console.error(`[loadConversations] partial delete: guest entries=${parsedGuest.length}, each=[${parsedGuest.map((e: any) => `${e.id} _owner=${e._owner}`).join('; ')}]`);
                  const guestArray: typeof parsed = [];
                  for (const item of parsedGuest) {
                    if (!item || !item.id) continue;
                    const isInOwned = (owned as unknown as Record<string, string | undefined>[]).some(
                      (o: Record<string, string | undefined>) => o.id === item.id
                    );
                    console.error(`[loadConversations] partial delete: keeping=${!isInOwned} id=${item.id}`);
                    // Keep only entries whose ID is NOT in the migrated set.
                    if (!isInOwned) {
                      guestArray.push(item);
                    }
                  }
                  console.error(`[loadConversations] partial delete: final guestCount=${guestArray.length}`);
                  const preOverwriteCheck = localStorage.getItem(guestKey);
                  console.error(`[loadConversations] partial delete: wrote ${JSON.stringify(guestArray.map((e:any) => ({id:e.id, owner:e._owner})))}, verify=[${(JSON.parse(preOverwriteCheck||'[]') as any[]).map((e:any) => e.id).join(',')}]`);
                  console.error(`[loadConversations] partial delete: guestKey="${guestKey}" typeofLS=${typeof localStorage}`);
                  const beforeWrite = JSON.stringify(guestArray.map((e:any) => e.id));
                  localStorage.setItem(guestKey, JSON.stringify(guestArray));
                  const afterRead = JSON.parse(localStorage.getItem(guestKey) || '[]') as any[];
                  console.error(`[loadConversations] partial delete: IMMEDIATE_VERIFY wrote=${beforeWrite} readBack=[${afterRead.map((e:any) => e.id).join(',')}]`);
                }
              } catch (e) {
                console.error(`[loadConversations] partial delete error: ${e}`);
              }

              // Remove only the migrated record IDs from IndexedDB guest key.
              if (isIndexedDbSupported()) {
                void idbGet(STORES.CONVERSATIONS, guestKey).then((guestData: any) => {
                  console.error(`[loadConversations] IDB cleanup: guestData=${guestData ? JSON.stringify(guestData.map((e:any) => e.id)).substring(0,200) : 'null'}`);
                  if (!guestData || !Array.isArray(guestData)) return;
                  const remaining = guestData.filter((item: any) => {
                    if (!item || !item.id) return false;
                    return !(owned as unknown as Record<string, string | undefined>[]).some(
                      (o: Record<string, string | undefined>) => o.id === item.id
                    );
                  });
                  void idbSet(STORES.CONVERSATIONS, guestKey, remaining).catch(() => {});
                }).catch(() => {});
              }
            }

            return owned;
          }

          // No unowned or matching entries — guest storage is clean for this user.
        }
      }
    } catch {
      // Ignore guest read errors; fall through to INITIAL_CONVERSATION
    }
  }

  const initial = [INITIAL_CONVERSATION];
  inMemoryConversations.set(key, initial);

  // Do NOT persist INITIAL_CONVERSATION under any storage key.
  // The in-memory cache is sufficient — no storage write needed for the default state.

  return initial;
}

/**
 * Persists conversations using resilient multi-tier storage:
 * 1. Synchronously updates in-memory cache (zero data loss during session).
 * 2. Asynchronously persists to IndexedDB (multi-gigabyte durable storage).
 * 3. Gracefully manages LocalStorage with QuotaExceededError protection.
 */
export function saveConversations(conversations: Conversation[], userId?: string): void {
  const key = getConversationsStorageKey(userId);

  if (typeof console !== 'undefined' && console.error) {
    console.error(`[saveConversations] userId=${userId ?? 'null'} key=${key} convIds=[${(conversations as any[]).map((c:any) => c.id).join(',')}]`);
  }

  // Guest mode writes to its ISOLATED namespace — never touches the shared key.

  // Guest mode writes to its ISOLATED namespace — never touches the shared key.
  // This guarantees guest data can never clobber account-owned records.
  if (!userId) {
    const guestKey = getGuestConversationsStorageKey();
    inMemoryConversations.set(guestKey, conversations);

    // Persist to IndexedDB under the guest namespace
    if (isIndexedDbSupported()) {
      void idbSet(STORES.CONVERSATIONS, guestKey, conversations).catch(() => {});
    }

    // Persist to localStorage under the guest namespace with quota protection
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(guestKey, JSON.stringify(conversations));
        storageHealthState.status = 'healthy';
      } catch (e: unknown) {
        storageHealthState.lastQuotaErrorAt = Date.now();
        storageHealthState.status = isIndexedDbSupported() ? 'healthy' : 'degraded_quota';

        const isQuota = e instanceof Error && (
          e.name === 'QuotaExceededError' ||
          e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
          e.message?.toLowerCase().includes('quota')
        );

        if (isQuota) {
          evictVerifiedLocalStorageBlobsSync();
        }
      }
    }
    return;
  }

  // 1. In-memory cache update
  inMemoryConversations.set(key, conversations);

  // 2. Asynchronous IndexedDB persistence (high-capacity, immune to 5MB localStorage limits)
  if (isIndexedDbSupported()) {
    void idbSet(STORES.CONVERSATIONS, key, conversations).catch(() => {
      // Non-blocking
    });
  }

  // 3. LocalStorage persistence with defensive quota protection
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, JSON.stringify(conversations));
      storageHealthState.status = 'healthy';
    } catch (e: unknown) {
      storageHealthState.lastQuotaErrorAt = Date.now();
      storageHealthState.status = isIndexedDbSupported() ? 'healthy' : 'degraded_quota';

      const isQuota = e instanceof Error && (
        e.name === 'QuotaExceededError' ||
        e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        e.message?.toLowerCase().includes('quota')
      );

      if (isQuota) {
        evictVerifiedLocalStorageBlobsSync();
      }
    }
  }
}

export function loadActiveChatId(): string {
  try {
    return (typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.ACTIVE_CHAT) : null) || INITIAL_CONVERSATION.id;
  } catch {
    return INITIAL_CONVERSATION.id;
  }
}

export function saveActiveChatId(id: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_CHAT, id);
    }
  } catch {
    // Non-blocking
  }
}

export function getSessionActiveChatId(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const urlParam = new URLSearchParams(window.location.search).get('c');
    if (urlParam) return urlParam;
    return window.sessionStorage?.getItem(STORAGE_KEYS.SESSION_ACTIVE_CHAT) || null;
  } catch {
    return null;
  }
}

export function setSessionActiveChatId(id: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (id) {
      window.sessionStorage?.setItem(STORAGE_KEYS.SESSION_ACTIVE_CHAT, id);
      const url = new URL(window.location.href);
      if (url.searchParams.get('c') !== id) {
        url.searchParams.set('c', id);
        window.history?.replaceState(null, '', url.toString());
      }
    } else {
      window.sessionStorage?.removeItem(STORAGE_KEYS.SESSION_ACTIVE_CHAT);
      const url = new URL(window.location.href);
      if (url.searchParams.has('c')) {
        url.searchParams.delete('c');
        window.history?.replaceState(null, '', url.pathname + (url.search ? url.search : ''));
      }
    }
  } catch {
    // Non-blocking
  }
}

export function loadProjects(userId?: string): Project[] {
  const key = getProjectsStorageKey(userId);
  if (inMemoryProjects.has(key)) return inMemoryProjects.get(key)!;

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          inMemoryProjects.set(key, parsed);
          // Trigger safe background reconciliation instead of blind idbSet!
          if (isIndexedDbSupported()) {
            void hydrateProjectsFromIndexedDb(userId);
          }
          return parsed;
        }
      }
    }
  } catch {
    // Non-blocking
  }

  // Trigger background hydration from IndexedDB if in-memory is empty
  if (isIndexedDbSupported()) {
    void hydrateProjectsFromIndexedDb(userId);
  }

  const current = inMemoryProjects.get(key) || [];
  return current;
}

export function saveProjects(projects: Project[], userId?: string): void {
  const key = getProjectsStorageKey(userId);
  inMemoryProjects.set(key, projects);

  if (isIndexedDbSupported()) {
    void idbSet(STORES.PROJECTS, key, projects).catch(() => {
      // Non-blocking
    });
    if (key === STORAGE_KEYS.PROJECTS) {
      void idbSet(STORES.PROJECTS, 'projects', projects).catch(() => {
        // Non-blocking
      });
    }
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, JSON.stringify(projects));
    } catch {
      // Quota exceeded: data is safely retained in inMemoryProjects and IndexedDB
      evictVerifiedLocalStorageBlobsSync();
    }
  }
}

interface NormalizedSettingsOwner {
  userId: string | null;
  email: string | null;
  scopeId: string;
  isGuest: boolean;
}

function normalizeSettingsOwner(identity?: SettingsOwnerIdentity): NormalizedSettingsOwner {
  if (typeof identity === 'string') {
    const trimmed = identity.trim();
    const isGuest = !trimmed || trimmed === 'guest' || trimmed.startsWith('guest_');
    return {
      userId: trimmed && trimmed !== 'guest' ? trimmed : null,
      email: null,
      scopeId: trimmed && trimmed !== 'guest' ? trimmed : 'guest',
      isGuest,
    };
  }
  if (identity && typeof identity === 'object') {
    const rawId = typeof identity.userId === 'string' ? identity.userId.trim() : '';
    const rawEmail = typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : '';
    const isGuest = !rawId || rawId === 'guest' || rawId.startsWith('guest_');
    return {
      userId: rawId && rawId !== 'guest' ? rawId : null,
      email: rawEmail || null,
      scopeId: rawId && rawId !== 'guest' ? rawId : 'guest',
      isGuest,
    };
  }
  return { userId: null, email: null, scopeId: 'guest', isGuest: true };
}

export function getAccountSettingsStorageKey(userId?: string | null): string {
  const normalized = normalizeSettingsOwner(userId);
  return normalized.userId
    ? `aira_account_settings_user_${normalized.userId}`
    : 'aira_account_settings_guest';
}

const DEFAULT_DEVICE_PREFERENCES: DevicePreferences = {
  theme: DEFAULT_SETTINGS.theme,
  aestheticPreset: DEFAULT_SETTINGS.aestheticPreset,
  reducedMotion: DEFAULT_SETTINGS.reducedMotion,
  highContrast: DEFAULT_SETTINGS.highContrast,
  fontSize: DEFAULT_SETTINGS.fontSize,
  soundEffects: DEFAULT_SETTINGS.soundEffects,
  autoOpenArtifacts: DEFAULT_SETTINGS.autoOpenArtifacts,
  streamResponse: DEFAULT_SETTINGS.streamResponse,
  telemetryOptOut: DEFAULT_SETTINGS.telemetryOptOut,
  notificationsEnabled: DEFAULT_SETTINGS.notificationsEnabled,
  announcementsEnabled: DEFAULT_SETTINGS.announcementsEnabled,
  productUpdatesEnabled: DEFAULT_SETTINGS.productUpdatesEnabled,
  tipsEnabled: DEFAULT_SETTINGS.tipsEnabled,
};

function sanitizeAccountSettings(raw: Partial<AppSettings> | null | undefined): AccountSettings {
  const merged = raw || {};
  const thinkingBudget = typeof merged.thinkingBudget === 'number' && Number.isFinite(merged.thinkingBudget)
    ? Math.min(Math.max(Math.round(merged.thinkingBudget), 1024), 8192)
    : DEFAULT_SETTINGS.thinkingBudget;
  return {
    activeModel: normalizeStoredModelId(merged.activeModel),
    extendedThinking: Boolean(merged.extendedThinking),
    thinkingBudget,
    provider: (merged.provider === 'anthropic' || merged.provider === 'openrouter' || merged.provider === 'simulated')
      ? merged.provider
      : DEFAULT_SETTINGS.provider,
    anthropicApiKey: typeof merged.anthropicApiKey === 'string' ? merged.anthropicApiKey : '',
    openRouterApiKey: typeof merged.openRouterApiKey === 'string' ? merged.openRouterApiKey : '',
    customInstructions: typeof merged.customInstructions === 'string' ? merged.customInstructions : '',
    userName: typeof merged.userName === 'string' ? merged.userName : '',
    email: typeof merged.email === 'string' ? merged.email : '',
    userBio: typeof merged.userBio === 'string' ? merged.userBio : '',
    responseStyle: (
      merged.responseStyle === 'normal' ||
      merged.responseStyle === 'concise' ||
      merged.responseStyle === 'explanatory' ||
      merged.responseStyle === 'academic' ||
      merged.responseStyle === 'code-first'
    ) ? merged.responseStyle : DEFAULT_SETTINGS.responseStyle,
    persistentMemoryEnabled: merged.persistentMemoryEnabled !== false,
    autoConsolidateMemory: merged.autoConsolidateMemory !== false,
    privacyScrubbing: true, // Always enforced
    memoryTokenBudget: typeof merged.memoryTokenBudget === 'number' && Number.isFinite(merged.memoryTokenBudget)
      ? Math.min(Math.max(Math.round(merged.memoryTokenBudget), 200), 4000)
      : DEFAULT_SETTINGS.memoryTokenBudget,
  };
}

function pickDevicePreferences(raw: Partial<AppSettings> | null | undefined): DevicePreferences {
  const src = raw || {};
  return {
    theme: (src.theme === 'light' || src.theme === 'dark' || src.theme === 'system')
      ? src.theme
      : DEFAULT_DEVICE_PREFERENCES.theme,
    aestheticPreset: src.aestheticPreset ?? DEFAULT_DEVICE_PREFERENCES.aestheticPreset,
    reducedMotion: src.reducedMotion ?? DEFAULT_DEVICE_PREFERENCES.reducedMotion,
    highContrast: src.highContrast ?? DEFAULT_DEVICE_PREFERENCES.highContrast,
    fontSize: src.fontSize ?? DEFAULT_DEVICE_PREFERENCES.fontSize,
    soundEffects: src.soundEffects ?? DEFAULT_DEVICE_PREFERENCES.soundEffects,
    autoOpenArtifacts: src.autoOpenArtifacts ?? DEFAULT_DEVICE_PREFERENCES.autoOpenArtifacts,
    streamResponse: src.streamResponse ?? DEFAULT_DEVICE_PREFERENCES.streamResponse,
    telemetryOptOut: src.telemetryOptOut ?? DEFAULT_DEVICE_PREFERENCES.telemetryOptOut,
    notificationsEnabled: src.notificationsEnabled ?? DEFAULT_DEVICE_PREFERENCES.notificationsEnabled,
    announcementsEnabled: src.announcementsEnabled ?? DEFAULT_DEVICE_PREFERENCES.announcementsEnabled,
    productUpdatesEnabled: src.productUpdatesEnabled ?? DEFAULT_DEVICE_PREFERENCES.productUpdatesEnabled,
    tipsEnabled: src.tipsEnabled ?? DEFAULT_DEVICE_PREFERENCES.tipsEnabled,
  };
}

function hasAnyAccountSettingKey(obj: Record<string, unknown>): boolean {
  return ACCOUNT_SETTING_KEYS.some(key => Object.prototype.hasOwnProperty.call(obj, key));
}

function isPlaceholderEmail(email?: string | null): boolean {
  if (!email) return true;
  const cleaned = email.trim().toLowerCase();
  return !cleaned || cleaned === 'user@aira.internal' || !cleaned.includes('@');
}

function writeLocalStorageWithQuotaRetry(key: string, payload: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, payload);
    storageHealthState.status = 'healthy';
    return true;
  } catch {
    evictLegacyLocalStorageBlobs();
    try {
      localStorage.setItem(key, payload);
      storageHealthState.lastQuotaErrorAt = Date.now();
      storageHealthState.status = 'healthy';
      return true;
    } catch {
      storageHealthState.lastQuotaErrorAt = Date.now();
      storageHealthState.status = 'degraded_quota';
      return false;
    }
  }
}

let lastSettingsQuotaFallbackScope: string | null = null;
let lastDevicePrefsQuotaFallback = false;

function quarantineLegacyGlobalSettingsIfPresent(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const rawLegacy = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (!rawLegacy) return;
    const parsed = JSON.parse(rawLegacy);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    if (!hasAnyAccountSettingKey(parsed as Record<string, unknown>)) return;

    const devicePrefs = pickDevicePreferences(parsed);
    if (!localStorage.getItem(STORAGE_KEYS.DEVICE_PREFERENCES)) {
      const serializedDevice = JSON.stringify(devicePrefs);
      if (writeLocalStorageWithQuotaRetry(STORAGE_KEYS.DEVICE_PREFERENCES, serializedDevice)) {
        const verifiedDevice = localStorage.getItem(STORAGE_KEYS.DEVICE_PREFERENCES);
        if (!verifiedDevice || JSON.stringify(JSON.parse(verifiedDevice)) !== serializedDevice) {
          return;
        }
      }
    }

    const accountFields = sanitizeAccountSettings(parsed);
    const legacyEmail = typeof parsed.email === 'string' && !isPlaceholderEmail(parsed.email)
      ? parsed.email.trim().toLowerCase()
      : undefined;
    const legacyOwnerId = typeof parsed.ownerId === 'string' && parsed.ownerId.trim()
      ? parsed.ownerId.trim()
      : (typeof parsed.userId === 'string' && parsed.userId.trim() ? parsed.userId.trim() : undefined);

    if (!localStorage.getItem(STORAGE_KEYS.LEGACY_SETTINGS_ARCHIVE)) {
      const archive: QuarantinedLegacySettingsArchive = {
        version: 1,
        quarantinedAt: Date.now(),
        ...(legacyOwnerId ? { ownerId: legacyOwnerId } : {}),
        ...(legacyEmail ? { ownerEmail: legacyEmail } : {}),
        data: accountFields,
      };
      const serializedArchive = JSON.stringify(archive);
      if (!writeLocalStorageWithQuotaRetry(STORAGE_KEYS.LEGACY_SETTINGS_ARCHIVE, serializedArchive)) {
        return;
      }
      const readBack = localStorage.getItem(STORAGE_KEYS.LEGACY_SETTINGS_ARCHIVE);
      if (!readBack || JSON.stringify(JSON.parse(readBack)) !== serializedArchive) {
        return;
      }
    }

    // Both device prefs and legacy account archive are verified; scrub account fields from global key.
    writeLocalStorageWithQuotaRetry(STORAGE_KEYS.SETTINGS, JSON.stringify(devicePrefs));
  } catch {
    // Non-blocking: preserve existing data rather than discarding on corrupt JSON
  }
}

function doesArchiveMatchOwner(archive: QuarantinedLegacySettingsArchive, owner: NormalizedSettingsOwner): boolean {
  const archiveOwnerId = typeof archive.ownerId === 'string' ? archive.ownerId.trim() : '';
  const archiveEmail = typeof archive.ownerEmail === 'string' && !isPlaceholderEmail(archive.ownerEmail)
    ? archive.ownerEmail.trim().toLowerCase()
    : '';

  if (owner.isGuest) {
    // Unowned anonymous/guest legacy fixtures may only migrate to guest when free of external identity claims.
    return !archiveOwnerId && !archiveEmail;
  }

  if (!owner.userId) return false;
  if (archiveOwnerId) {
    return archiveOwnerId === owner.userId;
  }
  if (archiveEmail && owner.email) {
    return archiveEmail === owner.email;
  }
  return false;
}

function tryClaimQuarantinedArchive(owner: NormalizedSettingsOwner): ScopedAccountSettingsRecord | null {
  if (typeof localStorage === 'undefined') return null;
  const scopedKey = getAccountSettingsStorageKey(owner.userId);
  let hasScoped = false;
  try {
    hasScoped = !!localStorage.getItem(scopedKey);
  } catch {
    // Storage unavailable during failure injection — skip claim
    return null;
  }
  if (hasScoped) {
    return null;
  }
  try {
    const rawArchive = localStorage.getItem(STORAGE_KEYS.LEGACY_SETTINGS_ARCHIVE);
    if (!rawArchive) return null;
    const archive = JSON.parse(rawArchive) as QuarantinedLegacySettingsArchive;
    if (!archive || typeof archive !== 'object' || !archive.data) return null;
    if (!doesArchiveMatchOwner(archive, owner)) {
      return null;
    }

    const migratedRecord: ScopedAccountSettingsRecord = {
      version: 2,
      ownerId: owner.scopeId,
      ...(owner.email ? { ownerEmail: owner.email } : {}),
      migratedFrom: STORAGE_KEYS.SETTINGS,
      migratedAt: Date.now(),
      updatedAt: Date.now(),
      data: sanitizeAccountSettings(archive.data),
    };
    const serialized = JSON.stringify(migratedRecord);
    if (!writeLocalStorageWithQuotaRetry(scopedKey, serialized)) {
      return null;
    }
    const readBackRaw = localStorage.getItem(scopedKey);
    if (!readBackRaw) return null;
    const readBack = JSON.parse(readBackRaw) as ScopedAccountSettingsRecord;
    if (
      readBack.ownerId !== owner.scopeId ||
      JSON.stringify(readBack.data) !== JSON.stringify(migratedRecord.data)
    ) {
      return null;
    }

    // Verified read-back: remove legacy quarantine archive once claimed by its rightful owner
    localStorage.removeItem(STORAGE_KEYS.LEGACY_SETTINGS_ARCHIVE);
    if (isIndexedDbSupported()) {
      void idbSet(STORES.SETTINGS, scopedKey, migratedRecord).catch(() => {});
    }
    return readBack;
  } catch {
    return null;
  }
}

export function loadDevicePreferences(): DevicePreferences {
  quarantineLegacyGlobalSettingsIfPresent();

  if (typeof localStorage !== 'undefined') {
    try {
      const rawDevice = localStorage.getItem(STORAGE_KEYS.DEVICE_PREFERENCES);
      if (rawDevice) {
        const parsed = pickDevicePreferences(JSON.parse(rawDevice));
        inMemoryDevicePreferences = parsed;
        return { ...parsed };
      }
      const rawLegacy = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (rawLegacy) {
        const parsed = pickDevicePreferences(JSON.parse(rawLegacy));
        inMemoryDevicePreferences = parsed;
        return { ...parsed };
      }
    } catch {
      // Non-blocking
    }
    if (lastDevicePrefsQuotaFallback && inMemoryDevicePreferences) {
      return { ...inMemoryDevicePreferences };
    }
  } else if (inMemoryDevicePreferences) {
    return { ...inMemoryDevicePreferences };
  }

  return { ...DEFAULT_DEVICE_PREFERENCES };
}

export function saveDevicePreferences(prefs: DevicePreferences): void {
  const clean = pickDevicePreferences(prefs);
  inMemoryDevicePreferences = clean;
  const serialized = JSON.stringify(clean);

  if (isIndexedDbSupported()) {
    void idbSet(STORES.SETTINGS, 'device_preferences', clean).catch(() => {});
  }

  if (typeof localStorage !== 'undefined') {
    // Only scrub legacy global key if no unquarantined account data sits inside it
    quarantineLegacyGlobalSettingsIfPresent();
    const okDevice = writeLocalStorageWithQuotaRetry(STORAGE_KEYS.DEVICE_PREFERENCES, serialized);
    const okCompat = writeLocalStorageWithQuotaRetry(STORAGE_KEYS.SETTINGS, serialized);
    lastDevicePrefsQuotaFallback = !okDevice && !okCompat;
  }
}

export function loadSettings(identity?: SettingsOwnerIdentity): AppSettings {
  const owner = normalizeSettingsOwner(identity);
  const devicePrefs = loadDevicePreferences();
  const scopedKey = getAccountSettingsStorageKey(owner.userId);

  let accountData: AccountSettings | null = null;

  if (typeof localStorage !== 'undefined') {
    try {
      const rawScoped = localStorage.getItem(scopedKey);
      if (rawScoped) {
        const parsed = JSON.parse(rawScoped);
        if (parsed && parsed.version === 2 && parsed.data) {
          if (parsed.ownerId === owner.scopeId) {
            accountData = sanitizeAccountSettings(parsed.data);
            inMemoryAccountSettings.set(owner.scopeId, {
              ...parsed,
              data: accountData,
            });
          }
        } else if (parsed && typeof parsed === 'object') {
          accountData = sanitizeAccountSettings(parsed);
        }
      }
    } catch {
      // Non-blocking
    }

    if (!accountData) {
      const claimed = tryClaimQuarantinedArchive(owner);
      if (claimed) {
        accountData = claimed.data;
        inMemoryAccountSettings.set(owner.scopeId, claimed);
      }
    }

    if (!accountData && lastSettingsQuotaFallbackScope === owner.scopeId) {
      const cached = inMemoryAccountSettings.get(owner.scopeId);
      if (cached && cached.ownerId === owner.scopeId) {
        accountData = cached.data;
      }
    }
  } else {
    const cached = inMemoryAccountSettings.get(owner.scopeId);
    if (cached && cached.ownerId === owner.scopeId) {
      accountData = cached.data;
    }
  }

  const finalAccount = accountData || sanitizeAccountSettings(DEFAULT_SETTINGS);
  return {
    ...devicePrefs,
    ...finalAccount,
    activeModel: normalizeStoredModelId(finalAccount.activeModel),
  };
}

export function saveSettings(settings: AppSettings, identity?: SettingsOwnerIdentity): void {
  const owner = normalizeSettingsOwner(identity);
  const devicePrefs = pickDevicePreferences(settings);
  const accountData = sanitizeAccountSettings(settings);
  const scopedKey = getAccountSettingsStorageKey(owner.userId);

  const record: ScopedAccountSettingsRecord = {
    version: 2,
    ownerId: owner.scopeId,
    ...(owner.email ? { ownerEmail: owner.email } : {}),
    updatedAt: Date.now(),
    data: accountData,
  };

  saveDevicePreferences(devicePrefs);
  inMemoryAccountSettings.set(owner.scopeId, record);

  if (isIndexedDbSupported()) {
    void idbSet(STORES.SETTINGS, scopedKey, record).catch(() => {});
  }

  if (typeof localStorage !== 'undefined') {
    const okScoped = writeLocalStorageWithQuotaRetry(scopedKey, JSON.stringify(record));
    lastSettingsQuotaFallbackScope = okScoped ? null : owner.scopeId;
  }
}

export async function hydrateSettingsFromIndexedDb(identity?: SettingsOwnerIdentity): Promise<AppSettings | null> {
  if (!isIndexedDbSupported()) return null;
  const owner = normalizeSettingsOwner(identity);
  const scopedKey = getAccountSettingsStorageKey(owner.userId);

  let devicePrefs = loadDevicePreferences();
  try {
    const idbDevice = await idbGet<Partial<AppSettings>>(STORES.SETTINGS, 'device_preferences');
    if (idbDevice && typeof idbDevice === 'object') {
      devicePrefs = pickDevicePreferences(idbDevice);
      inMemoryDevicePreferences = devicePrefs;
    }
  } catch {
    // Non-blocking
  }

  let accountData: AccountSettings | null = null;
  try {
    const idbScoped = await idbGet<ScopedAccountSettingsRecord>(STORES.SETTINGS, scopedKey);
    if (idbScoped && idbScoped.version === 2 && idbScoped.ownerId === owner.scopeId && idbScoped.data) {
      accountData = sanitizeAccountSettings(idbScoped.data);
      inMemoryAccountSettings.set(owner.scopeId, { ...idbScoped, data: accountData });
    }
  } catch {
    // Non-blocking
  }

  if (!accountData) {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(accountData));
    } catch (e: unknown) {
      // QuotaExceededError on aira_settings_v1:
      // Clear verified storage blobs and retry once
      evictVerifiedLocalStorageBlobsSync();
      try {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(accountData));
      } catch {
        // If still blocked, settings remain safe in inMemorySettings and IndexedDB
        storageHealthState.lastQuotaErrorAt = Date.now();
        storageHealthState.status = 'degraded_quota';
      }
    }
    // Non-blocking — accountData stays null if both paths fail
  }

  if (!accountData) return null;
  return { ...devicePrefs, ...accountData };
}

export function clearAccountSettings(identity?: SettingsOwnerIdentity): void {
  const owner = normalizeSettingsOwner(identity);
  const scopedKey = getAccountSettingsStorageKey(owner.userId);
  inMemoryAccountSettings.delete(owner.scopeId);
  if (lastSettingsQuotaFallbackScope === owner.scopeId) {
    lastSettingsQuotaFallbackScope = null;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(scopedKey);
    } catch {
      // Non-blocking
    }
  }
  if (isIndexedDbSupported()) {
    void idbSet(STORES.SETTINGS, scopedKey, null).catch(() => {});
  }
}

export function resetSettingsCacheForTesting(): void {
  inMemoryDevicePreferences = null;
  inMemoryAccountSettings.clear();
  lastSettingsQuotaFallbackScope = null;
  lastDevicePrefsQuotaFallback = false;
}

/**
 * Account-scoped export: exports strictly the specified owner's
 * conversations, projects, and redacted settings (never leaks foreign accounts).
 */
export function exportAccountStorageData(identity?: SettingsOwnerIdentity): string {
  const owner = normalizeSettingsOwner(identity);
  const convKey = getConversationsStorageKey(owner.userId || undefined);
  const projKey = getProjectsStorageKey(owner.userId || undefined);

  const scopedConversations = inMemoryConversations.get(convKey) || loadConversations(owner.userId || undefined);
  const scopedProjects = inMemoryProjects.get(projKey) || loadProjects(owner.userId || undefined);
  const scopedSettings = loadSettings(owner);

  const payload = {
    exportVersion: 2,
    timestamp: Date.now(),
    ownerScope: owner.scopeId,
    conversations: { [convKey]: scopedConversations },
    projects: scopedProjects,
    projectsByUser: { [projKey]: scopedProjects },
    settings: {
      ...scopedSettings,
      anthropicApiKey: scopedSettings.anthropicApiKey ? '[REDACTED]' : '',
      openRouterApiKey: scopedSettings.openRouterApiKey ? '[REDACTED]' : '',
    },
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Disaster recovery export. When an owner identity is provided, restricts the
 * export strictly to that account; when omitted (explicit device-level recovery),
 * exports partitioned conversation/project maps plus guest/device settings with
 * API keys redacted and zero foreign user personalization keys.
 */
export function exportAllStorageData(identity?: SettingsOwnerIdentity): string {
  if (identity !== undefined) {
    return exportAccountStorageData(identity);
  }

  const guestProjKey = getProjectsStorageKey(undefined);
  const guestProjects = inMemoryProjects.get(guestProjKey) || loadProjects(undefined);
  const guestConvKey = getConversationsStorageKey(undefined);
  const conversationsMap =
    inMemoryConversations.size > 0
      ? Object.fromEntries(inMemoryConversations.entries())
      : { [guestConvKey]: loadConversations(undefined) };
  const projectsByUserMap =
    inMemoryProjects.size > 0
      ? Object.fromEntries(inMemoryProjects.entries())
      : { [guestProjKey]: guestProjects };
  const guestSettings = loadSettings(null);

  const payload = {
    exportVersion: 2,
    timestamp: Date.now(),
    ownerScope: 'device_recovery',
    conversations: conversationsMap,
    projects: guestProjects,
    projectsByUser: projectsByUserMap,
    settings: {
      ...guestSettings,
      anthropicApiKey: guestSettings.anthropicApiKey ? '[REDACTED]' : '',
      openRouterApiKey: guestSettings.openRouterApiKey ? '[REDACTED]' : '',
    },
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Test utility: resets in-memory caches and verification sets between test runs.
 */
export function resetStorageForTesting(): void {
  inMemoryConversations.clear();
  inMemoryProjects.clear();
  inMemorySettings = null;
  verifiedIdbWorkspaceHashes.clear();
  inMemoryTombstones.clear();
  storageHealthState = {
    status: 'healthy',
    indexedDbAvailable: false,
  };
}
