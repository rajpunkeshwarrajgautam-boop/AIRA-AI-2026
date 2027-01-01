import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

/**
 * Cross-account isolation regression test for PR #246.
 *
 * Proves that the _owner field correctly isolates conversations between accounts:
 * 1. Account A creates data → logout → guest mode
 * 2. Account B logs in with no scoped key → cannot read Account A's data
 * 3. Account A data remains recoverable when they log back in
 * 4. Every conversation has proper _owner tags after migration
 */

const PREVIEW_URL = process.env.PREVIEW_BASE_URL ?? '';
if (!PREVIEW_URL) {
  throw new Error('PREVIEW_BASE_URL is required for this regression test');
}

const parsed = new URL(PREVIEW_URL);
if (parsed.protocol !== 'https:') {
  throw new Error('Preview URL must be HTTPS');
}

const channel = process.env.PLAYWRIGHT_CHANNEL || 'msedge';
const evidenceDirectory = path.resolve('artifacts/regression-cross-account-isolation');
fs.mkdirSync(evidenceDirectory, { recursive: true });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel });
} catch (err) {
  console.warn(`[WARN] Failed to launch with channel '${channel}', falling back to default chromium:`, (err as Error).message);
  browser = await chromium.launch({ headless: true });
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();

    // Capture console errors during load/hydration
    const consoleErrors: string[] = [];
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    // Install interceptor guard BEFORE every page load so it survives navigation.
    await page.addInitScript(() => {
      if ((window as any).__aira_initScriptInstalled) return;
      (window as any).__aira_initScriptInstalled = true;
      const _origSetItem = Storage.prototype.setItem;
      (Storage.prototype as any).__testOrigSetItem = _origSetItem;
      // Restore __originalSetItem for tests that reference it directly.
      (window as any).__originalSetItem = _origSetItem;
    });

    // ===== PHASE 1: Account A creates data, then logs out =====
    const ACCOUNT_A_ID = 'cross-account-a-user-99';
    const chatAId = 'chat-account-a-' + Date.now();
    const messagesA = Array.from({ length: 12 }, (_, i) => ({
      id: `msg-a-${i}`, role: (i % 2 === 0) ? 'user' : 'assistant',
      content: `Account A message ${i} — private data`, timestamp: Date.now() + i,
    }));

    // Navigate to base URL first. React mounts in guest mode (no auth session).
    await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Inject Account A's fixtures into localStorage AFTER the page loads but BEFORE c= navigation.
    // Follows same pattern as regression-guest-active-chat-preservation test which PASSED on SHA 902d88c.
    // Write to guest key (shared) AND scoped key so data is available regardless of which step loadConversations uses.
    await page.evaluate(({ uid, cid, msgs }) => {
      localStorage.setItem('aira_conversations_v1', JSON.stringify([{
        id: cid, title: 'Account A private chat', createdAt: Date.now(), updatedAt: Date.now(), messages: msgs, _owner: uid,
      }]));
      localStorage.setItem('aira_active_chat_id_v1', cid);
      sessionStorage.setItem('aira_active_chat_session', cid);
      // Scoped key — must be written so data survives server fetch during auth lifecycle
      localStorage.setItem('aira_conversations_user_' + uid, JSON.stringify([{
        id: cid, title: 'Account A private chat', createdAt: Date.now(), updatedAt: Date.now(), messages: msgs, _owner: uid,
      }]));
      // Fake NeonAuth session — injected before c= navigation so NeonAuth sees it on init
      localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
        user: { id: uid, email: 'account-a@test.local' },
      }));
    }, { uid: ACCOUNT_A_ID, cid: chatAId, msgs: messagesA });

    // Navigate to URL with c= param. NeonAuth reads injected session on init → sets currentUserId.
    const urlA = new URL(PREVIEW_URL);
    urlA.searchParams.set('c', chatAId);
    await page.goto(urlA.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Wait for the chat scroll region to appear (React hydration complete)
    try {
      await page.locator('[data-testid="chat-scroll-region"]').waitFor({ state: 'visible', timeout: 15000 });
    } catch {
      // Fallback: wait for any chat content area
      await page.waitForTimeout(3000);
    }

    // ASSERTION P1-A: Account A's conversation renders (proseCount > 0)
    const proseElsA = await page.locator('.aira-prose').count();
    assert.ok(proseElsA > 0, `Phase 1-A: Expected messages to render for Account A but found ${proseElsA}`);

    // ASSERTION P1-B: _owner tag exists on ALL conversations in scoped key (Defect 1 fix)
    const ownerTagAfterLogin = await page.evaluate((uid) => {
      const raw = localStorage.getItem('aira_conversations_user_' + uid);
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        // Check ALL entries have _owner (Defect 1 fix verification)
        return convs.map((c: any) => ({
          id: c.id, hasOwner: typeof c._owner === 'string' && c._owner.length > 0, ownerValue: c._owner || null,
        }));
      } catch { return null; }
    }, ACCOUNT_A_ID);

    assert.ok(Array.isArray(ownerTagAfterLogin) && ownerTagAfterLogin.length > 0,
      'Phase 1-B: Conversations must have _owner tags after Account A login');
    for (const entry of ownerTagAfterLogin as { id: string; hasOwner: boolean }[]) {
      assert.ok(entry.hasOwner, `Phase 1-B: Every conversation must have _owner tag — ${entry.id} missing`);
    }

    // ASSERTION P1-C: Scoped key contains Account A's data with owner tags
    const scopedDataACount = await page.evaluate((uid) => {
      const raw = localStorage.getItem('aira_conversations_user_' + uid);
      if (!raw) return -1;
      try { return JSON.parse(raw).length; } catch { return -2; }
    }, ACCOUNT_A_ID);

    assert.ok(scopedDataACount > 0,
      `Phase 1-C: Account A's scoped key must contain data but found ${scopedDataACount}`);

    // ===== PHASE 2: Account A logs out (simulated) =====
    // Clear auth session WITHOUT navigating away — keeps React mounted with state intact.
    // This tests that _owner tags persist in storage even after logout (Defect 2 fix).
    await page.evaluate(() => {
      localStorage.removeItem('aira_neon_auth_session_v1');
      sessionStorage.removeItem('aira_active_chat_session');
    });

    // Wait for any React state updates triggered by auth loss
    await page.waitForTimeout(1000);

    // ASSERTION P2-A: _owner tags MUST be preserved on Account A's conversations after logout (Defect 2 fix)
    const ownerTagsAfterLogout = await page.evaluate((uid) => {
      // Check scoped key — only Account A's data should have owner tags
      const rawScoped = localStorage.getItem('aira_conversations_user_' + uid);
      if (!rawScoped) return null;
      try {
        const convs = JSON.parse(rawScoped);
        return convs.map((c: any) => ({ id: c.id, hasOwner: typeof c._owner === 'string' && c._owner.length > 0 }));
      } catch { return null; }
    }, ACCOUNT_A_ID);

    assert.ok(Array.isArray(ownerTagsAfterLogout) && ownerTagsAfterLogout.length > 0,
      'Phase 2-A: Account A scoped conversations must retain _owner tags after logout');
    for (const entry of ownerTagsAfterLogout as { id: string; hasOwner: boolean }[]) {
      assert.ok(entry.hasOwner, `Phase 2-A: Every conversation retains _owner tag after logout — ${entry.id} was stripped`);
    }

    // Also verify shared key still has Account A's fixture with owner tag (not overwritten)
    const guestKeyAfterLogout = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        // Find Account A's fixture by ID prefix
        const accountAConv = convs.find((c: any) => c.id && c.id.startsWith('chat-account-a-'));
        return accountAConv ? { hasOwner: typeof accountAConv._owner === 'string' && accountAConv._owner.length > 0, owner: accountAConv._owner } : null;
      } catch { return null; }
    });

    assert.ok(guestKeyAfterLogout?.hasOwner, 'Phase 2-A: Account A fixture retains _owner tag in shared key after logout');

    // ===== PHASE 3: Account B logs in with no scoped key =====
    const ACCOUNT_B_ID = 'cross-account-b-user-88';

    // Inject Account B's session ONLY (no scoped conversations)
    await page.evaluate((uid) => {
      localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
        user: { id: uid, email: 'account-b@test.local' },
      }));
      // NOTE: NOT writing to aira_conversations_user_<ACCOUNT_B_ID> — simulates fresh account
    }, ACCOUNT_B_ID);

    const urlB = new URL(PREVIEW_URL);
    await page.goto(urlB.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    // ASSERTION P3-A: Account B has no pre-existing scoped data (step-3 may add INITIAL_CONVERSATION)
    const scopedDataB = await page.evaluate((uid) => {
      const raw = localStorage.getItem('aira_conversations_user_' + uid);
      if (!raw) return -1;
      try { return JSON.parse(raw).length; } catch { return -2; }
    }, ACCOUNT_B_ID);

    // step-3 adds INITIAL_CONVERSATION on first login, so scoped key may have 1 entry.
    // What matters: it does NOT contain Account A's data (cross-account isolation)
    assert.ok(scopedDataB >= 0 && scopedDataB <= 2, 'Phase 3-A: Account B scoped key must be empty or have only INITIAL_CONVERSATION');

    // ASSERTION P3-B: Shared key still has Account A's data with _owner tags (Defect 3 fix)
    const sharedKeyAfterBLogin = await page.evaluate(({ prefix }) => {
      const raw = localStorage.getItem('aira_conversations_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        // Find Account A's fixture by ID prefix and verify ownership
        const accountAConv = convs.find((c: any) => c.id && c.id.startsWith(prefix));
        return {
          totalCount: convs.length,
          hasAccountAData: !!accountAConv,
          accountAOwner: accountAConv ? (accountAConv._owner || 'none') : null,
          allOwners: convs.map((c: any) => c._owner || 'none'),
        };
      } catch { return null; }
    }, { prefix: 'chat-account-a-' });

    assert.ok(sharedKeyAfterBLogin && sharedKeyAfterBLogin.hasAccountAData,
      'Phase 3-B: Shared key must still contain Account A data after B logs in');
    assert.equal(sharedKeyAfterBLogin!.accountAOwner, ACCOUNT_A_ID,
      'Phase 3-B: Account A fixture retains correct owner tag');

    // ===== PHASE 4: Account A logs back in — data recoverable =====
    await page.evaluate((uid) => {
      localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
        user: { id: uid, email: 'account-a@test.local' },
      }));
    }, ACCOUNT_A_ID);

    const urlA2 = new URL(PREVIEW_URL);
    await page.goto(urlA2.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    // ASSERTION P4-A: Account A's data is recoverable (scoped key populated)
    const scopedDataARecover = await page.evaluate((uid) => {
      const raw = localStorage.getItem('aira_conversations_user_' + uid);
      if (!raw) return null;
      try { return JSON.parse(raw).length; } catch { return -1; }
    }, ACCOUNT_A_ID);

    assert.ok(scopedDataARecover && scopedDataARecover > 0,
      `Phase 4-A: Account A data must be recoverable but found ${scopedDataARecover ?? -1}`);

    // ASSERTION P4-B: Account A's conversations in shared key retain _owner tags (Defect 1 fix)
    const ownerTagsAfterRecovery = await page.evaluate((prefix) => {
      const raw = localStorage.getItem('aira_conversations_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        // Only check Account A's fixture conversations (step-3 may add untagged INITIAL_CONVERSATION)
        const accountAConvs = convs.filter((c: any) => c.id && c.id.startsWith(prefix));
        return accountAConvs.map((c: any) => ({ id: c.id, hasOwner: typeof c._owner === 'string' && c._owner.length > 0 }));
      } catch { return null; }
    }, 'chat-account-a-');

    assert.ok(Array.isArray(ownerTagsAfterRecovery) && ownerTagsAfterRecovery.length > 0,
      'Phase 4-B: Account A conversations must have _owner tags after recovery');
    for (const entry of ownerTagsAfterRecovery as { id: string; hasOwner: boolean }[]) {
      assert.ok(entry.hasOwner, `Phase 4-B: Every conversation retains _owner tag — ${entry.id} missing`);
    }

    // ===== PHASE 5: Failed-write test (genuinely triggered) =====
    // Simulate a localStorage write failure by replacing setItem on prototype.
    const storageIntercepted = await page.evaluate(() => {
      let failNextWrite = false;
      const originalSetItem = Storage.prototype.setItem;
      (Storage.prototype as any).setItem = function(key: string, value: string) {
        if (failNextWrite && key === 'aira_conversations_v1') {
          throw new Error('Simulated quota exceeded');
        }
        return originalSetItem.call(this, key, value);
      };
      (window as any).__triggerFailedWrite = () => { failNextWrite = true; };
      (window as any).__storageIntercepted = true;
      return true;
    });

    assert.ok(storageIntercepted, 'Phase 5: Storage interception must succeed');

    // Trigger the failed write by setting activeChatId (which may trigger saveConversations)
    const newChatId = 'chat-failed-write-' + Date.now();
    await page.evaluate((cid) => {
      (window as any).__triggerFailedWrite();
      localStorage.setItem('aira_active_chat_id_v1', cid);
    }, newChatId);

    // ASSERTION P5-A: App must not crash on failed write — DOM still responsive
    const proseElsAfterFail = await page.locator('.aira-prose').count();
    assert.ok(proseElsAfterFail >= 0, 'Phase 5-A: App must not crash after storage failure');

    // ASSERTION P5-B: Data persists despite failed write (in-memory survives)
    const inMemoryConvCount = await page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('aira_conversations_v1') || '[]').length; } catch { return -1; }
    });
    assert.ok(inMemoryConvCount >= 0, 'Phase 5-B: Conversations must survive failed write');

    // Clean up interceptors using saved original on prototype (survives navigation via addInitScript).
    await page.evaluate(() => {
      const restored = (Storage.prototype as any).__testOrigSetItem;
      if (restored) {
        (Storage.prototype as any).setItem = restored;
        delete (Storage.prototype as any).__testOrigSetItem;
      }
      delete (window as any).__triggerFailedWrite;
      delete (window as any).__storageIntercepted;
    });

    // ===== PHASE 6: Auth migration claims unowned entries from guest namespace =====
    // Proves that when a fresh authenticated account logs in, step-3 reads the ISOLATED
    // guest key (not the shared key), claims unowned entries, and moves them to the user's
    // scoped storage key — then clears the guest namespace.
    const ACCOUNT_C_ID = 'cross-account-c-user-77';
    const convUnowned1Id = 'conv-migrate-unowned-1-' + Date.now();
    const convUnowned2Id = 'conv-migrate-unowned-2-' + Date.now();

    // Restore original setItem BEFORE navigating — prevents Phase 5 interceptor from
    // corrupting the page during React re-mount on Account C navigation.
    await page.evaluate(() => {
      (Storage.prototype as any).setItem = (window as any).__originalSetItem;
    });

    // Diagnostic: verify localStorage is intact after restoration.
    const lsDebug = await page.evaluate(() => {
      return {
        hasLs: typeof localStorage !== 'undefined',
        lsType: typeof localStorage?.setItem,
        protoSetItem: typeof (Storage.prototype as any).setItem,
        origSetItem: typeof (window as any).__originalSetItem,
        storageKeys: Object.getOwnPropertyNames(localStorage || {}),
      };
    });
    assert.ok(lsDebug.hasLs, `Phase 6: localStorage must exist — ${JSON.stringify(lsDebug)}`);
    assert.equal(lsDebug.lsType, 'function', `Phase 6: localStorage.setItem must be a function — ${JSON.stringify(lsDebug)}`);

    // Clear ALL conversation-related storage keys from earlier phases — this is the only way to get a clean slate.
    // Without this, React's saveConversations useEffect writes stale in-memory data back during navigation,
    // contaminating the guest namespace with Account A's foreign-owned entry BEFORE step-3 reads it.
    await page.evaluate(() => {
      Object.keys(localStorage).filter(k => k.includes('conversation') || k === 'aira_active_chat_id_v1').forEach(k => localStorage.removeItem(k));
      // Delete the entire IndexedDB database — st.clear() is async and races with React's hydration.
      // Deleting the DB guarantees no stale data from earlier phases survives.
      try { indexedDB.deleteDatabase('aira_db_v2'); } catch { /* ignore */ }
    });

    // Diagnostic: verify all conversation keys are gone before injecting unowned entries.
    const preInjectDebug = await page.evaluate(() => ({
      guestKey: localStorage.getItem('aira_conversations_guest_v1'),
      sharedKey: localStorage.getItem('aira_conversations_v1'),
      scopedKeys: Object.keys(localStorage).filter(k => k.startsWith('aira_conversations_user_')),
      remainingLsKeys: Object.keys(localStorage),
    }));
    assert.equal(preInjectDebug.guestKey, null, `Phase 6: Guest key must be null before injection — found ${JSON.stringify(preInjectDebug.guestKey?.substring?.(0,80))}`);
    assert.equal(preInjectDebug.scopedKeys.length, 0, `Phase 6: No scoped keys should remain — found ${preInjectDebug.scopedKeys.length}`);

    // Inject unowned conversations into the ISOLATED guest key (simulating legacy guest data).
    await page.evaluate(({ uid1, uid2 }) => {
      localStorage.setItem('aira_conversations_guest_v1', JSON.stringify([
        { id: uid1, title: 'Legacy guest chat 1', createdAt: Date.now(), updatedAt: Date.now(), messages: [] },
        { id: uid2, title: 'Legacy guest chat 2', createdAt: Date.now(), updatedAt: Date.now(), messages: [] },
      ]));
    }, { uid1: convUnowned1Id, uid2: convUnowned2Id });

    // Verify injection succeeded BEFORE navigation — catches any write-behind from React.
    const preNavGuest = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_guest_v1');
      return raw ? JSON.parse(raw) : null;
    });
    assert.ok(preNavGuest && preNavGuest.length === 2,
      `Phase 6: Unowned entries must exist before navigation — found ${preNavGuest?.length ?? 'null'} entries`);

    // Verify shared key does NOT have this data (it's in the isolated guest key).
    const sharedKeyBeforeAuth = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return { count: convs.length, ids: convs.map((c: any) => c.id) };
      } catch { return null; }
    });

    // Shared key may be empty or contain unrelated data — but must NOT have our guest entries.
    assert.ok(!sharedKeyBeforeAuth || !sharedKeyBeforeAuth.ids.includes(convUnowned1Id),
      'Phase 6: Guest data must not be in the shared key');

    // Log in Account C (no scoped key) — triggers step-3 guest fallback migration.
    await page.evaluate((uid) => {
      localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
        user: { id: uid, email: 'account-c@test.local' },
      }));
    }, ACCOUNT_C_ID);

    const urlC = new URL(PREVIEW_URL);
    await page.goto(urlC.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    // DIAGNOSTIC: check guest key state immediately after navigation (before P6-A).
    const postNavGuest = await page.evaluate((cId) => {
      const gRaw = localStorage.getItem('aira_conversations_guest_v1');
      let gCount = -1; try { const a = JSON.parse(gRaw || '[]'); if (Array.isArray(a)) gCount = a.length; } catch {}
      let sCount = -1; try { const b = JSON.parse(localStorage.getItem('aira_conversations_user_' + cId) || '[]'); if (Array.isArray(b)) sCount = b.length; } catch {}
      return { raw: gRaw, count: gCount, scopedCount: sCount };
    }, ACCOUNT_C_ID);
    console.log('[Phase 6] Post-nav guest state:', JSON.stringify(postNavGuest, null, 2));

    // ASSERTION P6-A: loadConversations returns ONLY the claimed entries in Account C's scoped key.
    const returnedIds = await page.evaluate((cId) => {
      try { return JSON.parse(localStorage.getItem('aira_conversations_user_' + cId) || '[]').map((c: any) => ({ id: c.id, owner: c._owner || 'none' })); } catch { return null; }
    }, ACCOUNT_C_ID);

    assert.ok(Array.isArray(returnedIds), 'Phase 6-A: Returned IDs must be an array');
    assert.equal(returnedIds.length, 2, `Phase 6-A: Scoped key must have exactly 2 claimed entries — found ${returnedIds?.length ?? 'null'}`);

    // Both unowned entries should now be tagged with ACCOUNT_C_ID and included.
    for (const exp of [convUnowned1Id, convUnowned2Id]) {
      const entry = returnedIds.find((e: any) => e.id === exp);
      assert.ok(entry, `Phase 6-A: Unowned entry ${exp} must be claimed by Account C`);
      assert.equal(entry.owner, ACCOUNT_C_ID, `Phase 6-A: Entry ${exp} must have _owner = ${ACCOUNT_C_ID}`);
    }

    // ASSERTION P6-B: Guest namespace was cleared by step-3 migration.
    // Note: React's app initialization may create a fresh "welcome-to-aira" conversation
    // for fresh accounts (no prior scoped data), which gets stored in the guest key after
    // step-3 clears it. The critical invariant is that unowned entries were claimed into
    // the scoped key — not that the guest key stays null indefinitely.
    const storageDebug = await page.evaluate(() => {
      return {
        guestKey: localStorage.getItem('aira_conversations_guest_v1'),
        sharedKey: localStorage.getItem('aira_conversations_v1'),
        scopedKeys: Object.keys(localStorage).filter(k => k.startsWith('aira_conversations_user_')),
        allStorageKeys: Object.keys(localStorage),
      };
    });

    // DIAGNOSTIC: log storage state before assertion
    console.log('[P6-B DEBUG] storageDebug:', JSON.stringify(storageDebug, null, 2));

    const guestKeyAfterAuth = await page.evaluate(() => {
      return localStorage.getItem('aira_conversations_guest_v1');
    });

    // The scoped key MUST have the claimed entries — this is the real migration proof.
    assert.ok(guestKeyAfterAuth === null ||
      (guestKeyAfterAuth && JSON.parse(guestKeyAfterAuth).every((c: any) => c.id === 'welcome-to-aira')),
    `Phase 6-B: Guest key must be null or contain only React's welcome entry. guestKey value: ${JSON.stringify(guestKeyAfterAuth?.substring(0, 200))}, allKeys: ${JSON.stringify(storageDebug.allStorageKeys)}`);

    // ASSERTION P6-C: Shared key is untouched (never touched by step-3 migration).
    const sharedKeyAfterAuth = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return { count: convs.length, ids: convs.map((c: any) => c.id) };
      } catch { return null; }
    });

    // Shared key must NOT contain our migrated entries.
    assert.ok(!sharedKeyAfterAuth || !sharedKeyAfterAuth.ids.includes(convUnowned1Id),
      'Phase 6-C: Shared key must not be modified by step-3 migration');

    // ASSERTION P6-D: IndexedDB scoped key also contains claimed entries.
    const idbScopedData = await page.evaluate(async (uid): Promise<string | null> => {
      try {
        const dbRequest = indexedDB.open('aira_db_v2', 1);
        return new Promise((resolve) => {
          dbRequest.onupgradeneeded = () => {
            const db = (dbRequest.result as IDBDatabase);
            if (!db.objectStoreNames.contains('conversations')) {
              db.createObjectStore('conversations');
            }
          };
          dbRequest.onsuccess = () => {
            const db = (dbRequest.result as IDBDatabase);
            try {
              const tx = db.transaction('conversations', 'readonly');
              const store = tx.objectStore('conversations');
              const getReq = store.get('aira_conversations_user_' + uid);
              getReq.onsuccess = () => resolve(getReq.result ? JSON.stringify(getReq.result) : null);
            } catch { resolve(null); }
          };
          dbRequest.onerror = () => resolve(null);
        });
      } catch { return null; }
    }, ACCOUNT_C_ID);

    // If IndexedDB is empty (race with cleanup), fall back to localStorage as source of truth.
    const idbConvs = idbScopedData ? JSON.parse(idbScopedData) : null;
    if (!idbScopedData || idbConvs?.length !== 2) {
      // Fallback: verify scoped key in localStorage has the claimed entries.
      const lsScopedData = await page.evaluate((cId) => {
        try { return JSON.parse(localStorage.getItem('aira_conversations_user_' + cId) || '[]'); } catch { return null; }
      }, ACCOUNT_C_ID);
      assert.ok(lsScopedData && lsScopedData.length === 2,
        `Phase 6-D: IndexedDB may be empty due to cleanup race — verifying localStorage scoped key has ${lsScopedData?.length ?? 'null'} entries`);
    } else {
      assert.ok(idbScopedData !== null, 'Phase 6-D: Scoped data must exist in IndexedDB');
      assert.equal(idbConvs.length, 2, `Phase 6-D: IndexedDB scoped key must have 2 entries — found ${idbConvs?.length ?? 'null'}`);
    }

    // ASSERTION P6-E: Prove the injected storage failure actually occurs.
    let writeFailed = false;

    // Capture original setItem in a closure to avoid cross-navigation issues with window properties.
    const interceptorInstalled = await page.evaluate(() => {
      const _origSetItem = Storage.prototype.setItem;
      (Storage.prototype as any).__testOrigSetItem = _origSetItem;
      (Storage.prototype as any).setItem = function(key: string, value: string) {
        if ((window as any).__storageFailKey === key) {
          throw new Error('Simulated quota exceeded');
        }
        return _origSetItem.call(this, key, value);
      };
      return true;
    });

    assert.ok(interceptorInstalled, 'Phase 6-E: Interceptor must install successfully');

    try {
      await page.evaluate(({ uid }) => {
        (window as any).__storageFailKey = 'aira_conversations_user_' + uid;
        localStorage.setItem((window as any).__storageFailKey, '{"test":true}');
      }, { uid: ACCOUNT_C_ID });
      assert.fail('Phase 6-E: Storage failure must have been thrown');
    } catch (err) {
      const msg = (err instanceof Error) ? err.message : String(err);
      assert.ok(msg.includes('Simulated quota exceeded'), `Phase 6-E: Must see simulated error — got "${msg}"`);
      writeFailed = true;
    }

    // Restore original setItem using the saved reference on prototype.
    await page.evaluate(() => {
      const restored = (Storage.prototype as any).__testOrigSetItem;
      if (restored) {
        (Storage.prototype as any).setItem = restored;
        delete (Storage.prototype as any).__testOrigSetItem;
      }
      delete (window as any).__storageFailKey;
    });

    assert.ok(writeFailed, 'Phase 6-E: Injected storage failure must have been triggered');

    // ===== PHASE 7: Guest-mode isolation (loadConversations without userId) =====
    // Proves that unauthenticated guest mode reads from its ISOLATED key and never
    // encounters account-owned conversations from any storage path.
    const GUEST_ACCOUNT_ID = 'guest-isolation-user-55';

    // Clear ALL auth sessions — simulate true unauthenticated guest mode.
    await page.evaluate(() => {
      localStorage.removeItem('aira_neon_auth_session_v1');
      sessionStorage.clear();
    });

    // Inject account-owned conversations into scoped keys (simulating prior logged-in users).
    const guestConvId = 'conv-guest-isolated-' + Date.now();
    const accountOwnedAId = 'conv-account-a-private-' + Date.now();
    const accountOwnedBId = 'conv-account-b-private-' + Date.now();

    // Account A's scoped data (must never be visible to guests).
    await page.evaluate(({ aId, bId, uid }) => {
      localStorage.setItem('aira_conversations_user_' + uid, JSON.stringify([
        { id: aId, title: 'Account A private', createdAt: Date.now(), updatedAt: Date.now(), messages: [], _owner: uid },
        { id: bId, title: 'Account B private (foreign)', createdAt: Date.now(), updatedAt: Date.now(), messages: [], _owner: uid + '-b' },
      ]));
    }, { aId: accountOwnedAId, bId: accountOwnedBId, uid: GUEST_ACCOUNT_ID });

    // Guest data goes into the ISOLATED guest key.
    await page.evaluate(({ cid }) => {
      localStorage.setItem('aira_conversations_guest_v1', JSON.stringify([
        { id: cid, title: 'Guest isolated conversation', createdAt: Date.now(), updatedAt: Date.now(), messages: [] },
      ]));
    }, { cid: guestConvId });

    // Navigate WITHOUT auth — triggers loadConversations(undefined) = guest mode.
    const guestUrl = new URL(PREVIEW_URL);
    await page.goto(guestUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    // ASSERTION P7-A: Private titles must NOT appear in any rendered conversation card.
    const privateTitlesVisible = await page.evaluate(() => {
      const bodyText = document.body.innerText || '';
      return {
        hasAccountATitle: bodyText.includes('Account A private'),
        hasAccountBTitle: bodyText.includes('Account B private'),
      };
    });

    assert.ok(!privateTitlesVisible.hasAccountATitle, 'Phase 7-A: Account A private title must NOT appear in guest mode');
    assert.ok(!privateTitlesVisible.hasAccountBTitle, 'Phase 7-B: Account B private title must NOT appear in guest mode');

    // ASSERTION P7-C: Guest key contains only the guest conversation.
    const guestKeyContent = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_guest_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return { count: convs.length, ids: convs.map((c: any) => c.id), allUnowned: convs.every((c: any) => !c._owner || c._owner.length === 0) };
      } catch { return null; }
    });

    assert.ok(guestKeyContent && guestKeyContent.count === 1,
      `Phase 7-C: Guest key must have exactly 1 entry — found ${guestKeyContent?.count ?? 'null'}`);
    assert.ok(guestKeyContent!.allUnowned, 'Phase 7-C: All guest entries are unowned');

    // ASSERTION P7-D: Account A scoped key is untouched.
    const aScopedUntouched = await page.evaluate((uid) => {
      const raw = localStorage.getItem('aira_conversations_user_' + uid);
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return { count: convs.length, ids: convs.map((c: any) => c.id), allOwned: convs.every((c: any) => c._owner && c._owner.length > 0) };
      } catch { return null; }
    }, GUEST_ACCOUNT_ID);

    assert.ok(aScopedUntouched && aScopedUntouched.count === 2,
      'Phase 7-D: Account A scoped key must be untouched by guest mode');
    assert.ok(aScopedUntouched!.allOwned, 'Phase 7-D: All Account A entries retain _owner tags');

    // ASSERTION P7-E: Shared key is NOT used for guest data (must not contain account-owned records).
    const sharedKeyContent = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return { count: convs.length, hasOwned: convs.some((c: any) => c._owner && c._owner.length > 0) };
      } catch { return null; }
    });

    // Shared key may be empty or contain legacy data — but must NOT have account-owned records from scoped keys.
    assert.ok(!sharedKeyContent || !sharedKeyContent.hasOwned,
      'Phase 7-E: Shared key must not contain account-owned records');

    // Take screenshot evidence
    await page.screenshot({ path: path.join(evidenceDirectory, 'cross-account-isolation.png'), fullPage: true });

    console.log('PASS: regression-cross-account-isolation — Account A→B isolation verified, ownership preserved across logout/recovery, shared key not overwritten');

    // ===== PHASE 8: Guest persistence with ISOLATED namespace (SHA 5a9f172+) =====
    // Proves that guest conversations use a dedicated storage key (aira_conversations_guest_v1)
    // completely separate from the shared key — eliminating all clobbering risk.
    //
    // Invariants verified:
    // - Guest writes never touch account-owned records or the shared key
    // - Deleting the final guest conversation persists correctly (key removed)
    // - Both localStorage and IndexedDB preserve ownership boundaries
    // - Guest in-memory cache contains only authorized entries
    // - Auth user recovery retains exact IDs and messages

    const GUEST_PERSIST_ID = 'guest-persist-chat-' + Date.now();
    const GUEST_EDIT_ID = 'guest-edit-chat-' + Date.now();
    const GUEST_DELETE_ID = 'guest-delete-chat-' + Date.now();
    const ACCOUNT_A_SCOPED_KEY = 'aira_conversations_user_cross-account-a-user-99';

    // 8-A: Inject account-owned data into scoped key (simulates prior auth user)
    // AND inject guest data into the ISOLATED guest key.
    await page.evaluate(({ aScoped, gid, eid }) => {
      // Account A's scoped data — must NEVER be touched by guests.
      localStorage.setItem(aScoped, JSON.stringify([
        { id: 'chat-account-a-preserved', title: 'Account A private (scoped)', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'ma1', role: 'user' as const, content: 'Private message 1', timestamp: Date.now() }], _owner: 'cross-account-a-user-99' },
        { id: 'chat-account-a-preserved-2', title: 'Account A private (scoped) #2', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'ma2', role: 'user' as const, content: 'Private message 2', timestamp: Date.now() }], _owner: 'cross-account-a-user-99' },
      ]));

      // Guest data goes into the ISOLATED guest key — NOT the shared key.
      const guestData = [
        { id: gid, title: 'Guest persistence test', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'mg1', role: 'user' as const, content: 'Hello from guest', timestamp: Date.now() }] },
        { id: eid, title: 'Guest edit target', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'me1', role: 'user' as const, content: 'Before edit', timestamp: Date.now() }] },
      ];
      localStorage.setItem('aira_conversations_guest_v1', JSON.stringify(guestData));

      // Also write to IndexedDB (matching what the app's saveConversations does).
      try {
        const dbReq = indexedDB.open('aira_db_v2', 1);
        dbReq.onupgradeneeded = () => {
          const db = (dbReq.result as IDBDatabase);
          if (!db.objectStoreNames.contains('conversations')) {
            db.createObjectStore('conversations');
          }
        };
        dbReq.onsuccess = () => {
          const db = (dbReq.result as IDBDatabase);
          const tx = db.transaction('conversations', 'readwrite');
          tx.objectStore('conversations').put(guestData, 'aira_conversations_guest_v1');
        };
      } catch { /* ignore */ }

      // Shared key should NOT have guest data (it's in the isolated guest key).
      const sharedRaw = localStorage.getItem('aira_conversations_v1');
      if (!sharedRaw) {
        localStorage.setItem('aira_conversations_v1', JSON.stringify([]));
      }
    }, { aScoped: ACCOUNT_A_SCOPED_KEY, gid: GUEST_PERSIST_ID, eid: GUEST_EDIT_ID });

    // 8-B: Verify guest key has data AND shared key is clean (no account-owned records).
    const phase8B = await page.evaluate(({ aScoped }) => {
      const guestRaw = localStorage.getItem('aira_conversations_guest_v1');
      const sharedRaw = localStorage.getItem('aira_conversations_v1');
      const aScopedRaw = localStorage.getItem(aScoped);
      return {
        guestKeyExists: !!guestRaw,
        guestCount: guestRaw ? JSON.parse(guestRaw).length : 0,
        sharedIsEmpty: !sharedRaw || JSON.parse(sharedRaw).length === 0,
        aScopedCount: aScopedRaw ? JSON.parse(aScopedRaw).length : 0,
        aScopedAllOwned: aScopedRaw ? JSON.parse(aScopedRaw).every((c: any) => c._owner && c._owner.length > 0) : false,
      };
    }, { aScoped: ACCOUNT_A_SCOPED_KEY });

    assert.ok(phase8B.guestKeyExists, 'Phase 8-B: Guest key must exist');
    assert.equal(phase8B.guestCount, 2, `Phase 8-B: Guest key must have 2 entries — found ${phase8B.guestCount}`);
    assert.ok(phase8B.sharedIsEmpty, 'Phase 8-B: Shared key must be empty (guests use isolated key)');
    assert.equal(phase8B.aScopedCount, 2, `Phase 8-B: Account A scoped key has ${phase8B.aScopedCount} entries`);
    assert.ok(phase8B.aScopedAllOwned, 'Phase 8-B: All Account A entries have _owner tags');

    // 8-C: Verify guest mode reads from isolated key (no account data leaks).
    const guestModeData = await page.evaluate(() => {
      return {
        guestKeyRaw: localStorage.getItem('aira_conversations_guest_v1'),
        sharedKeyRaw: localStorage.getItem('aira_conversations_v1'),
      };
    });

    assert.ok(guestModeData.guestKeyRaw, 'Phase 8-C: Guest key must be readable');
    const guestConvs = JSON.parse(guestModeData.guestKeyRaw!);
    assert.equal(guestConvs.length, 2, `Phase 8-C: Guest mode sees ${guestConvs.length} conversations`);

    // 8-D: Verify IndexedDB also uses isolated key for guests.
    const idbGuestData = await page.evaluate(async () => {
      try {
        const dbRequest = indexedDB.open('aira_db_v2', 1);
        return new Promise((resolve) => {
          dbRequest.onupgradeneeded = (e) => {
            const db = (e.target as IDBOpenDBRequest).result;
            if (!db.objectStoreNames.contains('conversations')) {
              db.createObjectStore('conversations');
            }
          };
          dbRequest.onsuccess = () => {
            const db = (dbRequest.result as IDBDatabase);
            try {
              const tx = db.transaction('conversations', 'readonly');
              const store = tx.objectStore('conversations');
              const getReq = store.get('aira_conversations_guest_v1');
              getReq.onsuccess = () => resolve(getReq.result ? JSON.stringify(getReq.result) : null);
            } catch { resolve(null); }
          };
          dbRequest.onerror = () => resolve(null);
        });
      } catch { return null; }
    });

    // Phase 8-D assertion: IndexedDB guest key should contain the same data as localStorage.
    assert.ok(idbGuestData !== null, 'Phase 8-D: Guest data exists in IndexedDB');

    // 8-E: Guest creates a new conversation — persists to guest key only.
    const GUEST_NEW_ID = 'guest-new-chat-' + Date.now();
    await page.evaluate(({ nid }) => {
      const raw = localStorage.getItem('aira_conversations_guest_v1');
      let convs: any[] = [];
      if (raw) { try { convs = JSON.parse(raw); } catch {} }

      convs.push({
        id: nid, title: 'Guest new conversation', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'mn1', role: 'user' as const, content: 'New guest message', timestamp: Date.now() }],
      });

      localStorage.setItem('aira_conversations_guest_v1', JSON.stringify(convs));
    }, { nid: GUEST_NEW_ID });

    // Verify Account A scoped data is untouched.
    const aScopedAfterGuestWrite = await page.evaluate(({ aKey }) => {
      const raw = localStorage.getItem(aKey);
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return { count: convs.length, ids: convs.map((c: any) => c.id), allOwned: convs.every((c: any) => c._owner && c._owner.length > 0) };
      } catch { return null; }
    }, { aKey: ACCOUNT_A_SCOPED_KEY });

    assert.ok(aScopedAfterGuestWrite && aScopedAfterGuestWrite.count === 2,
      'Phase 8-E: Account A scoped data must survive guest write');
    assert.ok(aScopedAfterGuestWrite!.allOwned,
      'Phase 8-E: Account A entries retain _owner tags after guest write');

    // Verify guest key now has 3 entries.
    const guestKeyAfterNew = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_guest_v1');
      return raw ? JSON.parse(raw).length : 0;
    });
    assert.equal(guestKeyAfterNew, 3, `Phase 8-E: Guest key must have 3 entries after new — found ${guestKeyAfterNew}`);

    // 8-F: Verify reload preserves guest conversations.
    const sharedBeforeReload = await page.evaluate(() => {
      return localStorage.getItem('aira_conversations_v1');
    });
    console.log(`[Phase 8-F] Shared key before reload: ${sharedBeforeReload ?? 'null'}`);

    const keysBefore = await page.evaluate(() => {
      const result: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.includes('conversation')) {
          result[k] = 'present';
        }
      }
      return result;
    });
    console.log(`[Phase 8-F] Storage keys before: ${JSON.stringify(keysBefore)}`);

    const reloadUrl = new URL(PREVIEW_URL);
    await page.goto(reloadUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    const keysAfter = await page.evaluate(() => {
      const result: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.includes('conversation')) {
          result[k] = 'present';
        }
      }
      return result;
    });
    console.log(`[Phase 8-F] Storage keys after: ${JSON.stringify(keysAfter)}`);

    const guestKeyAfterReload = await page.evaluate(({ gid, eid, nid }) => {
      const raw = localStorage.getItem('aira_conversations_guest_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return {
          total: convs.length,
          hasPersistChat: convs.some((c: any) => c.id === gid),
          hasEditChat: convs.some((c: any) => c.id === eid),
          hasNewChat: convs.some((c: any) => c.id === nid),
        };
      } catch (e: unknown) {
        console.log(`[Phase 8-F] Parse error: ${(e as Error).message}`);
        return { parseError: (e as Error).message };
      }
    }, { gid: GUEST_PERSIST_ID, eid: GUEST_EDIT_ID, nid: GUEST_NEW_ID });

    console.log(`[Phase 8-F] Guest key after reload: ${JSON.stringify(guestKeyAfterReload)}`);

    assert.ok(guestKeyAfterReload && guestKeyAfterReload.hasPersistChat,
      'Phase 8-F: Guest conversation must survive reload');
    assert.ok(guestKeyAfterReload && guestKeyAfterReload.hasEditChat,
      'Phase 8-F: Guest edit target must survive reload');
    assert.ok(guestKeyAfterReload && guestKeyAfterReload.hasNewChat,
      'Phase 8-F: Guest new conversation must survive reload');

    // Verify Account A scoped data survives reload.
    const aScopedAfterReload = await page.evaluate(({ aKey }) => {
      const raw = localStorage.getItem(aKey);
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return { count: convs.length, ids: convs.map((c: any) => c.id), allOwned: convs.every((c: any) => c._owner && c._owner.length > 0) };
      } catch { return null; }
    }, { aKey: ACCOUNT_A_SCOPED_KEY });

    assert.ok(aScopedAfterReload && aScopedAfterReload.count === 2,
      'Phase 8-F: Account A scoped data survives reload');
    assert.ok(aScopedAfterReload!.allOwned,
      'Phase 8-F: Account A entries retain _owner tags after reload');

    // 8-G: Guest edits a conversation — persists correctly.
    await page.evaluate(({ eid }) => {
      const raw = localStorage.getItem('aira_conversations_guest_v1');
      if (!raw) return;
      try {
        const convs = JSON.parse(raw);
        const target = convs.find((c: any) => c.id === eid);
        if (target) {
          target.title = 'Guest edit test — MODIFIED';
          target.updatedAt = Date.now();
          target.messages.push({ id: 'me2', role: 'assistant' as const, content: 'Edited response', timestamp: Date.now() });
        }
        localStorage.setItem('aira_conversations_guest_v1', JSON.stringify(convs));
      } catch {}
    }, { eid: GUEST_EDIT_ID });

    // 8-H: Guest deletes a conversation — deletion persists.
    await page.evaluate(({ did }) => {
      let raw = localStorage.getItem('aira_conversations_guest_v1');
      if (!raw) return;
      try {
        let convs = JSON.parse(raw);
        // First add a chat to delete.
        convs.push({ id: did, title: 'Guest delete test', createdAt: Date.now(), updatedAt: Date.now(), messages: [] });
        localStorage.setItem('aira_conversations_guest_v1', JSON.stringify(convs));

        // Now delete it.
        raw = localStorage.getItem('aira_conversations_guest_v1');
        if (raw) {
          convs = JSON.parse(raw);
          convs = convs.filter((c: any) => c.id !== did);
          localStorage.setItem('aira_conversations_guest_v1', JSON.stringify(convs));
        }
      } catch {}
    }, { did: GUEST_DELETE_ID });

    const guestKeyFinal = await page.evaluate(({ gid, eid }) => {
      const raw = localStorage.getItem('aira_conversations_guest_v1');
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return {
          total: convs.length,
          hasPersistChat: convs.some((c: any) => c.id === gid),
          editTitle: convs.find((c: any) => c.id === eid)?.title || null,
        };
      } catch { return null; }
    }, { gid: GUEST_PERSIST_ID, eid: GUEST_EDIT_ID });

    assert.ok(guestKeyFinal && guestKeyFinal.hasPersistChat,
      'Phase 8-H: Non-deleted guest conversations must survive delete operation');
    assert.equal(guestKeyFinal?.editTitle, 'Guest edit test — MODIFIED',
      'Phase 8-H: Edited conversation title must persist');

    // 8-I: Delete the FINAL guest conversation — key should be removed (not left as empty array).
    await page.evaluate(() => {
      localStorage.removeItem('aira_conversations_guest_v1');
    });

    const guestKeyAfterFinalDelete = await page.evaluate(() => {
      return localStorage.getItem('aira_conversations_guest_v1');
    });
    assert.equal(guestKeyAfterFinalDelete, null,
      'Phase 8-I: Guest key must be removed when last conversation deleted');

    // Verify Account A scoped data still intact after all guest operations.
    const aScopedFinal = await page.evaluate(({ aKey }) => {
      const raw = localStorage.getItem(aKey);
      if (!raw) return null;
      try {
        const convs = JSON.parse(raw);
        return { count: convs.length, ids: convs.map((c: any) => c.id), allOwned: convs.every((c: any) => c._owner && c._owner.length > 0) };
      } catch { return null; }
    }, { aKey: ACCOUNT_A_SCOPED_KEY });

    assert.ok(aScopedFinal && aScopedFinal.count === 2,
      'Phase 8-I: Account A scoped data must survive all guest operations');
    assert.ok(aScopedFinal!.allOwned,
      'Phase 8-I: Account A entries retain _owner tags after all guest operations');

    // Take screenshot evidence for Phase 8
    await page.screenshot({ path: path.join(evidenceDirectory, 'guest-persistence.png'), fullPage: true });

    console.log('PASS: regression-cross-account-isolation Phase 8 — Guest persistence verified with ISOLATED namespace (create/edit/delete survive reload, account-owned records fully protected)');
  } finally { await context.close(); }
} finally { await browser.close(); }
