/**
 * Deterministic regression test for R1-T1 — legacy migration isolation.
 *
 * Exercises ACTUAL production code paths from storage.ts via controlled mock globals:
 * - Mock localStorage (Map-backed, per-scenario isolated)
 * - Mock indexedDB with full transaction model support
 * - Controlled neonAuth (inject user or null for guest mode)
 * - Clear IndexedDB dbPromise cache between scenarios to avoid cross-test state bleed
 *
 * This is NOT a logic simulation; it calls real loadConversations() and verifies
 * the actual storage behavior that runs in production.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// ─── Mock globals harness ──────────────────────────────────────────────────────

function createMockGlobals(): {
  localStorageMap: Map<string, string>;
  /** Mutate .value to update what neonAuth.getCurrentUser() returns. */
  authRef: { value: { id: string; email?: string } | null };
} {
  const localStorageMap = new Map<string, string>();
  // Use a ref object so closures always read the latest assignment.
  const authRef = { value: null as { id: string; email?: string } | null };

  // ── Set up IndexedDB mock FIRST (before storage.ts checks isIndexedDbSupported) ─
  setupIdbMock();

  // ── Mock localStorage ────────────────────────────────────────────────────────
  (globalThis as any).localStorage = {
    getItem(key: string): string | null { return localStorageMap.get(key) ?? null; },
    setItem(key: string, value: string): void { localStorageMap.set(key, value); },
    removeItem(key: string): void { localStorageMap.delete(key); },
    get length(): number { return localStorageMap.size; },
    key(n: number): string | null { return [...localStorageMap.keys()][n] ?? null; },
  };

  // ── Inject neonAuth mock — scenarios override via authRef.value ────────────────
  const neonAuthMock = {
    restoreSession: () => {},
    getCurrentUser: () => authRef.value,
  };
  (globalThis as any).neonAuth = neonAuthMock;
  // Ensure window.neonAuth is accessible: setupIdbMock() creates `window` as a
  // separate object before neonAuth is assigned, so window.neonAuth would
  // otherwise be undefined and loadConversations() cannot resolve the auth user.
  if ((globalThis as any).window) {
    (globalThis as any).window.neonAuth = neonAuthMock;
  }

  return { localStorageMap, authRef };
}

function teardownMockGlobals(): void {
  delete (globalThis as any).window;
  delete (globalThis as any).localStorage;
  delete (globalThis as any).indexedDB;
  delete (globalThis as any).neonAuth;
}

// Helper: flush all pending microtasks/macrotasks.
function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

/** Clear IndexedDB dbPromise cache AND storage in-memory cache to avoid cross-test state bleed */
async function resetAllCaches(): Promise<void> {
  const idbMod = await import('../src/utils/indexedDbStorage.js');
  if (idbMod && 'resetDbConnectionForTesting' in idbMod) {
    (idbMod as any).resetDbConnectionForTesting();
  }
  // Storage module is cached by ESM; reset its singleton state at runtime.
  const storageMod = await import('../src/utils/storage.js');
  if (storageMod && 'resetStorageForTesting' in storageMod) {
    (storageMod as any).resetStorageForTesting();
  }
}

/** Set up IndexedDB mock BEFORE importing storage.ts so isIndexedDbSupported() returns true. */
function setupIdbMock(): void {
  class MockIDBRequest {
    onsuccess: ((ev: any) => void) | null = null;
    onerror: ((ev: any) => void) | null = null;
    result: unknown = null;
    constructor(result: unknown) {
      this.result = result;
      queueMicrotask(() => {
        if (this.onsuccess) this.onsuccess({ target: this });
      });
    }
  }

  class MockObjectStore {
    private data = new Map<string, unknown>();
    put(value: unknown, key?: string): MockIDBRequest {
      this.data.set(key as string, value);
      return new MockIDBRequest(value);
    }
    get(k: string): MockIDBRequest {
      return new MockIDBRequest(this.data.get(k) ?? null);
    }
    delete(k: string): void { this.data.delete(k); }
  }

  class MockIDBTransaction {
    oncomplete: ((ev: any) => void) | null = null;
    onerror: ((ev: any) => void) | null = null;
    onabort: ((ev: any) => void) | null = null;
    private _store?: MockObjectStore;

    objectStore(name: string): MockObjectStore {
      if (!this._store) this._store = new MockObjectStore();
      return this._store;
    }
  }

  class MockIDBDatabase {
    private _storeNames = ['conversations', 'projects', 'settings', 'workspaces', 'metadata'];
    private _stores = new Map<string, MockObjectStore>();
    get objectStoreNames() {
      return {
        contains: (name: string) => this._storeNames.includes(name),
      };
    }
    transaction(storeName: string): MockIDBTransaction {
      if (!this._stores.has(storeName)) {
        this._stores.set(storeName, new MockObjectStore());
      }
      const tx = new MockIDBTransaction();
      tx._store = this._stores.get(storeName);
      queueMicrotask(() => {
        if (tx.oncomplete) tx.oncomplete();
      });
      return tx;
    }
    close() {}
  }

  let dbInstance: MockIDBDatabase | null = null;

  (globalThis as any).window = {
    ...globalThis,
    indexedDB: {
      open(_name: string) {
        if (!dbInstance) dbInstance = new MockIDBDatabase();
        const req = {
          result: dbInstance,
          onsuccess: null as ((ev: any) => void) | null,
          onerror: null as ((ev: any) => void) | null,
          onupgradeneeded: null as ((ev: any) => void) | null,
        };
        queueMicrotask(() => {
          if (req.onupgradeneeded) req.onupgradeneeded({ target: req });
          if (req.onsuccess) req.onsuccess({ target: req });
        });
        return req as any;
      },
    },
  };
}

// ─── Scenario A: Guest mode excludes foreign-owned data from shared key ──────
describe('R1-T1: Legacy Migration Isolation — Deterministic', () => {
  it('A-1: guest excludes foreign-owned data from legacy shared key (production code)', async () => {
    const mocks = createMockGlobals();

    // Inject: shared key has one foreign-owned + one unowned entry.
    mocks.localStorageMap.set(
      'aira_conversations_v1',
      JSON.stringify([
        { id: 'foreign-1', title: 'Foreign Data', _owner: 'user_foreign_123' },
        { id: 'unowned-1', title: 'Unowned Entry' },
      ])
    );

    // Guest mode: neonAuth returns null → loadConversations treats as guest.
    mocks.authRef.value = null;

    const { loadConversations } = await import('../src/utils/storage.js');
    const result = loadConversations();

    // Guest should see only unowned entries from legacy shared key.
    assert.ok(
      !result.some((c: any) => c.title === 'Foreign Data'),
      'Foreign-owned data must not appear in guest result'
    );
    assert.ok(
      result.some((c: any) => c.title === 'Unowned Entry'),
      'Unowned entry should be included for guest mode'
    );

    // Shared key must remain untouched (guest doesn't modify it).
    const sharedAfter = mocks.localStorageMap.get('aira_conversations_v1');
    assert.strictEqual(
      JSON.parse(sharedAfter || '[]').length,
      2,
      'Shared key entry count must not change in guest mode'
    );

    teardownMockGlobals();
    console.log('PASS [A] Guest excludes foreign-owned data (production code)');
  });

  // Scenario B: Auth user excludes foreign-owned + populates scoped key.
  it('B-1: auth user excludes foreign-owned + populates scoped key (production code)', async () => {
    const mocks = createMockGlobals();
    await resetAllCaches();
    const USER_B_ID = 'userB_id_789';

    // Inject: shared key has User A's private data + unowned draft.
    mocks.localStorageMap.set(
      'aira_conversations_v1',
      JSON.stringify([
        { id: 'a-private-1', title: "User A's Private", _owner: 'userA_id_456' },
        { id: 'shared-draft-1', title: 'My Shared Draft' }, // unowned → should be claimed by B.
      ])
    );

    // Auth user: neonAuth returns User B.
    mocks.authRef.value = { id: USER_B_ID, email: 'userb@test.local' };

    const { loadConversations } = await import('../src/utils/storage.js');
    const result = loadConversations();

    console.log('DEBUG B: userId resolved from neonAuth:', USER_B_ID);
    console.log('DEBUG B: shared key data:', mocks.localStorageMap.get('aira_conversations_v1'));
    console.log('DEBUG B: scoped key before call:', mocks.localStorageMap.get(`aira_conversations_user_${USER_B_ID}`));
    console.log('DEBUG B: result length =', result.length);
    console.log('DEBUG B: result[0] keys =', result[0] ? Object.keys(result[0]) : 'empty');
    console.log('DEBUG B: result titles =', result.map((c: any) => c.title));
    console.log('DEBUG B: result[0]._owner =', (result[0] as any)?._owner);

    assert.ok(
      !result.some((c: any) => c.title === "User A's Private"),
      "User A's private data must not appear in B's result"
    );
    assert.ok(
      result.some((c: any) => c.title === 'My Shared Draft'),
      'Shared draft should be claimed by auth user'
    );

    // Wait for async IndexedDB hydration to complete before checking scoped key.
    await flushPromises();

    console.log('DEBUG B after flush: all keys =', [...mocks.localStorageMap.keys()]);
    console.log('DEBUG B after flush: scoped key exists?', mocks.localStorageMap.has(`aira_conversations_user_${USER_B_ID}`));

    // Scoped key should be populated with claimed entries.
    const scopedKey = `aira_conversations_user_${USER_B_ID}`;
    const scopedRaw = mocks.localStorageMap.get(scopedKey);
    assert.ok(scopedRaw, 'Scoped key must exist after migration');

    const scopedData = JSON.parse(scopedRaw || '[]');
    assert.strictEqual(scopedData.length, 1, 'Scoped key should have exactly 1 entry');
    assert.ok(
      scopedData.every((c: any) => c._owner === USER_B_ID),
      'All scoped entries must be owned by current user'
    );

    // Shared key foreign data preserved.
    const sharedAfter = JSON.parse(mocks.localStorageMap.get('aira_conversations_v1') || '[]');
    assert.ok(
      sharedAfter.some((c: any) => c._owner === 'userA_id_456'),
      "Shared key must preserve User A's foreign data"
    );

    teardownMockGlobals();
    console.log('PASS [B] Auth user excludes foreign-owned + populates scoped key (production code)');
  });

  // Scenario C: Guest-to-user migration claims unowned, preserves foreign-owned.
  it('C-1: guest-to-user migration claims unowned entries (production code)', async () => {
    const mocks = createMockGlobals();
    await resetAllCaches();
    const NEW_USER_ID = 'fresh-migration-user-' + Date.now();

    // Inject: guest key has two unowned + one foreign-owned entry.
    mocks.localStorageMap.set(
      'aira_conversations_guest_v1',
      JSON.stringify([
        { id: 'unowned-claim-1', title: 'Unowned Entry One' },
        { id: 'unowned-claim-2', title: 'Unowned Entry Two' },
        { id: 'foreign-preserve-1', title: "Foreign Owner's Data", _owner: 'foreign-owner-c' },
      ])
    );

    // Auth user triggers guest-to-user migration.
    mocks.authRef.value = { id: NEW_USER_ID, email: 'fresh@test.local' };

    const { loadConversations } = await import('../src/utils/storage.js');
    const result = loadConversations();

    assert.strictEqual(result.length, 2, 'Should claim exactly 2 unowned entries');
    assert.ok(
      result.every((c: any) => c._owner === NEW_USER_ID),
      'All claimed entries must have new user as owner'
    );

    // Wait for async operations.
    await flushPromises();

    // Guest key after migration: only foreign entry remains.
    const guestAfter = JSON.parse(mocks.localStorageMap.get('aira_conversations_guest_v1') || '[]');
    assert.strictEqual(guestAfter.length, 1, 'Only foreign entry should remain in guest key');
    assert.strictEqual(guestAfter[0]._owner, 'foreign-owner-c', 'Foreign owner tag must be preserved');

    teardownMockGlobals();
    console.log('PASS [C] Guest-to-user migration claims unowned + preserves foreign-owned (production code)');
  });

  // Scenario D: Reload persistence — cache key correctness.
  it('D-1: guest memory cache uses correct storage key across reloads (production code)', async () => {
    const mocks = createMockGlobals();
    await resetAllCaches();
    const CACHE_TEST_ID = 'cache-test-' + Date.now();

    // Inject: guest key has one entry.
    mocks.localStorageMap.set(
      'aira_conversations_guest_v1',
      JSON.stringify([{ id: CACHE_TEST_ID, title: 'Cache Check' }])
    );

    const { loadConversations } = await import('../src/utils/storage.js');

    // Simulate 3 reloads — each time loadConversations reads from guest key.
    for (let i = 0; i < 3; i++) {
      const result = loadConversations();
      assert.strictEqual(result.length, 1, `Reload ${i + 1}: exactly 1 entry`);

      const found = result.find((c: any) => c.id === CACHE_TEST_ID);
      assert.ok(found, `Reload ${i + 1}: cache check entry must persist`);
    }

    // No duplicate writes — single entry should remain.
    const finalRaw = mocks.localStorageMap.get('aira_conversations_guest_v1');
    const finalParsed = JSON.parse(finalRaw || '[]');
    assert.strictEqual(finalParsed.length, 1, 'No duplicate entries after reloads');

    teardownMockGlobals();
    console.log('PASS [D] Guest cache key correct across reloads (production code)');
  });

  // Scenario E: Mixed-owner migration preserves foreign records intact.
  it('E-1: mixed-owner migration preserves foreign entry with original owner tag (production code)', async () => {
    const mocks = createMockGlobals();
    await resetAllCaches();
    const MIXED_USER_ID = 'mixed-migration-user-' + Date.now();
    const FOREIGN_OWNER = 'foreign-owner-xyz';

    // Inject: guest key has two unowned + one foreign-owned.
    mocks.localStorageMap.set(
      'aira_conversations_guest_v1',
      JSON.stringify([
        { id: 'unowned-mixed-1', title: 'Unowned Mixed One' },
        { id: 'unowned-mixed-2', title: 'Unowned Mixed Two' },
        { id: 'foreign-in-guest-1', title: "Foreign Owner's Data", _owner: FOREIGN_OWNER },
      ])
    );

    mocks.authRef.value = { id: MIXED_USER_ID, email: 'mixed@test.local' };

    const { loadConversations } = await import('../src/utils/storage.js');
    const result = loadConversations();

    assert.strictEqual(result.length, 2, 'Should claim exactly 2 unowned entries');
    assert.ok(
      result.every((c: any) => c._owner === MIXED_USER_ID),
      'All claimed entries owned by current user'
    );

    // Wait for async operations.
    await flushPromises();

    // Guest key after migration: only foreign entry remains with original owner.
    const guestAfter = JSON.parse(mocks.localStorageMap.get('aira_conversations_guest_v1') || '[]');
    assert.strictEqual(guestAfter.length, 1, 'Only foreign entry in guest key after migration');
    assert.strictEqual(guestAfter[0]._owner, FOREIGN_OWNER, 'Foreign owner preserved');

    teardownMockGlobals();
    console.log('PASS [E] Mixed-owner migration preserves foreign + claims unowned (production code)');
  });

  // Scenario F: Destination write-failure recovery.
  it('F-1: guest source preserved when destination write fails (production code)', async () => {
    const mocks = createMockGlobals();
    await resetAllCaches();
    const PARTIAL_USER_ID = 'partial-fail-user-' + Date.now();

    // Inject: guest key has unowned entries.
    mocks.localStorageMap.set(
      'aira_conversations_guest_v1',
      JSON.stringify([
        { id: 'unowned-partial-1', title: 'Guest chat one' },
        { id: 'unowned-partial-2', title: 'Guest chat two' },
        { id: 'unowned-partial-3', title: 'Guest chat three' },
      ])
    );

    // Simulate destination write failure by making localStorage.setItem throw.
    const originalSetItem = (globalThis as any).localStorage.setItem;
    let failNextScopedWrite = false;
    (globalThis as any).localStorage.setItem = function(key: string, value: string) {
      if (key === `aira_conversations_user_${PARTIAL_USER_ID}` && failNextScopedWrite) {
        const err = new Error('QuotaExceededError');
        (err as any).name = 'QuotaExceededError';
        throw err;
      }
      return originalSetItem.call(this, key, value);
    };

    // Trigger the failure on next scoped write.
    mocks.authRef.value = { id: PARTIAL_USER_ID, email: 'partial@test.local' };

    const { loadConversations } = await import('../src/utils/storage.js');
    failNextScopedWrite = true;

    try {
      loadConversations();
    } catch (e) {
      // Expected — quota exceeded during scoped write.
      assert.ok((e as Error).message.includes('QuotaExceededError'), 'Should throw QuotaExceededError');
    }

    // Wait for async operations to settle.
    await flushPromises();

    // Key invariant: when destination fails, source MUST be preserved intact.
    const guestAfterFailure = JSON.parse(mocks.localStorageMap.get('aira_conversations_guest_v1') || '[]');
    assert.strictEqual(guestAfterFailure.length, 3, 'All 3 entries must remain in guest key after dest failure');

    // Restore original setItem.
    (globalThis as any).localStorage.setItem = originalSetItem;
    teardownMockGlobals();
    console.log('PASS [F] Guest source preserved when destination write fails (production code)');
  });
});
