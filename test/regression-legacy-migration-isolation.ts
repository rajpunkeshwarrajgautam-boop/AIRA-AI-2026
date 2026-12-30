import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

/**
 * Regression test for PR #246 — legacy migration isolation.
 *
 * Verifies three defect areas in src/utils/storage.ts loadConversations():
 *   A. Guest mode does NOT see foreign-owned conversations in the shared key.
 *   B. Auth user does NOT see foreign-owned conversations in the shared key.
 *   C. Guest-to-auth migration survives destination write failure (data loss prevention).
 *   D. Guest memory cache uses correct storage key (no cross-key contamination).
 *   E. Mixed-owner migration preserves foreign records intact.
 */

const URL = process.env.AIRA_FRONTEND_TEST_URL || 'http://127.0.0.1:5174/';

let browser;
try {
  browser = await chromium.launch({ headless: true });
} catch (err) {
  throw new Error(`Failed to launch Chromium: ${(err as Error).message}`);
}

const evidenceDirectory = path.resolve('artifacts/regression-legacy-migration-isolation');
fs.mkdirSync(evidenceDirectory, { recursive: true });

let passCount = 0;
let failCount = 0;
const failures: string[] = [];

function recordResult(scenario: string, label: string, passed: boolean, detail?: string) {
  if (passed) {
    passCount++;
    console.log(`PASS [${scenario}] ${label}`);
  } else {
    failCount++;
    failures.push(`${scenario}: ${label} — ${detail ?? 'assertion failed'}`);
    console.error(`FAIL [${scenario}] ${label}${detail ? ': ' + detail : ''}`);
  }
}

try {
  // ================================================================
  // SCENARIO A: Guest mode does NOT see foreign-owned conversations
  // in the legacy shared key.
  // ================================================================
  (async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

      // --- Inject foreign-owned + unowned entries into the shared legacy key ---
      const FOREIGN_ID = 'foreign-conv-' + Date.now();
      const LEGACY_SHARED_ID = 'legacy-shared-note-' + Date.now();

      await page.evaluate(({ fId, lId }) => {
        localStorage.setItem('aira_conversations_v1', JSON.stringify([
          { id: fId, title: 'Foreign Private Data', _owner: 'user_foreign_123', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'fm-1', role: 'user' as const, content: 'Secret foreign message', timestamp: Date.now() }] },
          { id: lId, title: 'Legacy Shared Note', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'lm-1', role: 'user' as const, content: 'Public legacy note', timestamp: Date.now() }] },
        ]));
      }, { fId: FOREIGN_ID, lId: LEGACY_SHARED_ID });

      // Verify injection
      const preInject = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return null;
        try { return JSON.parse(raw).length; } catch { return -1; }
      });
      assert.equal(preInject, 2, 'Scenario A: Exactly 2 entries injected into shared key');

      // --- Navigate as guest (no auth session) ---
      const parsedUrl = new URL(URL);
      await page.goto(parsedUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2000);

      // --- Assert A-1: foreign-conv is NOT visible in the DOM ---
      const bodyText = await page.evaluate(() => document.body.innerText || '');
      recordResult('A', 'foreign-owned data not rendered', !bodyText.includes('Foreign Private Data'),
        `DOM text contains "Foreign Private Data": ${bodyText.includes('Foreign Private Data')}`);

      // --- Assert A-2: legacy-shared-note IS visible (unowned entries accessible to guests) ---
      recordResult('A', 'legacy unowned data rendered', bodyText.includes('Legacy Shared Note'),
        '"Legacy Shared Note" not found in DOM');

      // --- Assert A-3: localStorage has guest key with ONLY the unowned entry ---
      const guestKeyData = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_guest_v1');
        if (!raw) return null;
        try { return JSON.parse(raw); } catch { return null; }
      });

      // The app should have created a scoped key for the guest (via saveConversations).
      // What matters: foreign-owned data must NOT be in any key.
      const sharedKeyData = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return null;
        try { return JSON.parse(raw); } catch { return null; }
      });

      // Shared key must still contain the foreign entry (it was never touched).
      recordResult('A', 'shared key preserves foreign-owned data', !!sharedKeyData && sharedKeyData.some((c: any) => c.id === FOREIGN_ID),
        `Shared key missing foreign entry ${FOREIGN_ID}`);

      // Guest key must NOT contain the foreign entry.
      const guestIds = guestKeyData ? guestKeyData.map((c: any) => c.id) : [];
      recordResult('A', 'guest key excludes foreign-owned data', !guestIds.includes(FOREIGN_ID),
        `Guest key contains foreign ID ${FOREIGN_ID}`);

      // --- Assert A-4: No console errors during guest load ---
      recordResult('A', 'no console errors on guest load', consoleErrors.length === 0,
        `Console errors: ${JSON.stringify(consoleErrors.slice(-5))}`);

      await page.screenshot({ path: path.join(evidenceDirectory, 'scenario-a-guest-isolation.png'), fullPage: true });
    } finally { await context.close(); }
  })();

  // ================================================================
  // SCENARIO B: Auth user does NOT see foreign-owned conversations
  // in the legacy shared key.
  // ================================================================
  (async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

      // --- Inject three entries into the shared legacy key ---
      const USER_A_ID = 'userA_id_456';
      const CURRENT_USER_ID = 'userB_id_789';
      const USER_A_CONV1 = 'usera-conv-' + Date.now();
      const USER_B_SHARED = 'userb-shared-' + Date.now();
      const USER_A_CONV2 = 'also-a-conv-' + Date.now();

      await page.evaluate(({ aId, bId, c1, sId, c2 }) => {
        localStorage.setItem('aira_conversations_v1', JSON.stringify([
          { id: c1, title: "User A's Private", _owner: aId, createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'a-1', role: 'user' as const, content: 'Private to user A', timestamp: Date.now() }] },
          { id: sId, title: 'My Shared Draft', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 's-1', role: 'user' as const, content: 'Shared draft text', timestamp: Date.now() }] },
          { id: c2, title: "Also User A's", _owner: aId, createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'a2-1', role: 'assistant' as const, content: 'Another private to user A', timestamp: Date.now() }] },
        ]));
      }, { aId: USER_A_ID, bId: CURRENT_USER_ID, c1: USER_A_CONV1, sId: USER_B_SHARED, c2: USER_A_CONV2 });

      // --- Inject NeonAuth session for current user (userB) with NO scoped key ---
      await page.evaluate((uid) => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: uid, email: `userb-${uid}@test.local` },
        }));
        // NOTE: NOT writing to aira_conversations_user_<CURRENT_USER_ID>.
      }, CURRENT_USER_ID);

      const parsedUrl = new URL(URL);
      await page.goto(parsedUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2000);

      // --- Assert B-1: neither userA-conv nor also-A is visible in DOM ---
      const bodyText = await page.evaluate(() => document.body.innerText || '');
      recordResult('B', "user A's private data not rendered", !bodyText.includes("User A's Private"),
        `"User A's Private" found in DOM`);
      recordResult('B', "also user A's data not rendered", !bodyText.includes("Also User A's"),
        `"Also User A's" found in DOM`);

      // --- Assert B-2: shared draft IS visible and _owner is set to current user ---
      const scopedData = await page.evaluate((uid) => {
        const raw = localStorage.getItem('aira_conversations_user_' + uid);
        if (!raw) return null;
        try {
          const convs = JSON.parse(raw);
          return {
            count: convs.length,
            ids: convs.map((c: any) => c.id),
            owners: convs.map((c: any) => ({ id: c.id, owner: (c as any)._owner || 'none' })),
            titles: convs.map((c: any) => c.title),
          };
        } catch { return null; }
      }, CURRENT_USER_ID);

      recordResult('B', 'scoped key populated after auth login', !!scopedData && scopedData.count >= 1,
        `Scoped key empty or missing — found ${scopedData ?? 'null'}`);

      // The shared draft must be in the scoped data with _owner set to current user.
      const hasSharedDraft = scopedData?.titles.some((t: string) => t.includes('My Shared Draft'));
      recordResult('B', 'shared draft visible after migration', !!hasSharedDraft, '"My Shared Draft" not found in scoped key');

      // --- Assert B-3: foreign-owned entries are NOT claimed by current user ---
      const sharedKeyData = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return null;
        try { return JSON.parse(raw); } catch { return null; }
      });

      // Foreign-owned entries must still have their original _owner in shared key.
      recordResult('B', 'foreign _owner preserved in shared key', !!sharedKeyData && sharedKeyData.some((c: any) => c._owner === USER_A_ID),
        `Foreign owner ${USER_A_ID} not found in shared key`);

      // --- Assert B-4: scoped key contains ONLY entries claimed by current user ---
      if (scopedData) {
        const foreignInScoped = scopedData.owners.some(
          (o: { id: string; owner: string }) => o.owner === USER_A_ID
        );
        recordResult('B', 'no foreign-owned data in scoped key', !foreignInScoped,
          `Foreign entry with _owner=${USER_A_ID} found in scoped key`);

        // All claimed entries should have current user as owner.
        const allOwnedByCurrentUser = scopedData.owners.every(
          (o: { id: string; owner: string }) => o.owner === CURRENT_USER_ID || !o.owner
        );
        recordResult('B', 'all scoped entries owned by current user', allOwnedByCurrentUser,
          `Some scoped entries have wrong owner`);
      }

      // --- Assert B-5: no console errors ---
      recordResult('B', 'no console errors on auth load', consoleErrors.length === 0,
        `Console errors: ${JSON.stringify(consoleErrors.slice(-5))}`);

      await page.screenshot({ path: path.join(evidenceDirectory, 'scenario-b-auth-isolation.png'), fullPage: true });
    } finally { await context.close(); }
  })();

  // ================================================================
  // SCENARIO C: Guest migration survives destination write failure.
  // ================================================================
  (async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

      // --- Inject guest data into the ISOLATED guest key ---
      const MIGRATE_ME_ID = 'migrate-me-' + Date.now();
      await page.evaluate((mid) => {
        localStorage.setItem('aira_conversations_guest_v1', JSON.stringify([
          { id: mid, title: 'To Migrate', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'mm-1', role: 'user' as const, content: 'This must not be lost', timestamp: Date.now() }] },
        ]));
      }, MIGRATE_ME_ID);

      // Verify injection
      const preInject = await page.evaluate((mid) => {
        const raw = localStorage.getItem('aira_conversations_guest_v1');
        if (!raw) return null;
        try { return JSON.parse(raw).find((c: any) => c.id === mid); } catch { return null; }
      }, MIGRATE_ME_ID);
      assert.ok(preInject, 'Scenario C: Guest data injected before navigation');

      // --- Install localStorage interceptor BEFORE React hydrates ---
      const FRESH_USER_ID = 'fresh-migration-user-' + Date.now();
      await page.addInitScript((uid) => {
        if ((window as any).__aira_initScriptInstalled) return;
        (window as any).__aira_initScriptInstalled = true;

        const scopedKey = 'aira_conversations_user_' + uid;
        let failScopedWrites = false;
        let writeCount = 0;

        const originalSetItem = Storage.prototype.setItem;
        (Storage.prototype as any).__testOrigSetItem = originalSetItem;

        (Storage.prototype as any).setItem = function(key: string, value: string) {
          if (failScopedWrites && key === scopedKey) {
            writeCount++;
            const err = new Error('QuotaExceededError');
            err.name = 'QuotaExceededError';
            throw err;
          }
          return originalSetItem.call(this, key, value);
        };

        (window as any).__triggerScopedFail = () => { failScopedWrites = true; };
        (window as any).__scopedKeyForTest = scopedKey;
      }, FRESH_USER_ID);

      // --- Inject NeonAuth for fresh account ---
      await page.evaluate((uid) => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: uid, email: `fresh-${uid}@test.local` },
        }));
      }, FRESH_USER_ID);

      // Trigger the scoped-key write failure by navigating.
      const parsedUrl = new URL(URL);
      await page.goto(parsedUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

      // Force a second scoped-key write to trigger the interceptor (simulating step-3 claiming entry 2).
      await page.evaluate((uid) => {
        const scopedKey = 'aira_conversations_user_' + uid;
        (window as any).__triggerScopedFail();
        try {
          localStorage.setItem(scopedKey, JSON.stringify([{ id: 'should-fail', title: 'Should not persist' }]));
        } catch {} // Expected failure
      }, FRESH_USER_ID);

      await page.waitForTimeout(1000);

      // --- Assert C-1: guest data is NOT lost — still in guest key ---
      const guestDataAfterFailure = await page.evaluate((mid) => {
        const raw = localStorage.getItem('aira_conversations_guest_v1');
        if (!raw) return null;
        try { return JSON.parse(raw).find((c: any) => c.id === mid); } catch { return null; }
      }, MIGRATE_ME_ID);

      recordResult('C', 'guest data survives destination write failure', !!guestDataAfterFailure,
        `Guest entry ${MIGRATE_ME_ID} lost after scoped-key failure`);

      // --- Assert C-2: no crash or unhandled exception ---
      recordResult('C', 'no unhandled exceptions on write failure', consoleErrors.length === 0,
        `Console errors during failure injection: ${JSON.stringify(consoleErrors.slice(-5))}`);

      // --- Assert C-3: app remains responsive (DOM still accessible) ---
      const domAccessible = await page.evaluate(() => !!document.body).catch(() => false);
      recordResult('C', 'app DOM accessible after write failure', domAccessible, 'DOM inaccessible');

      // Clean up interceptor.
      await page.evaluate((uid) => {
        const scopedKey = 'aira_conversations_user_' + uid;
        delete (window as any).__triggerScopedFail;
        delete (window as any).__scopedKeyForTest;
        const restored = (Storage.prototype as any).__testOrigSetItem;
        if (restored) {
          (Storage.prototype as any).setItem = restored;
          delete (Storage.prototype as any).__testOrigSetItem;
        }
      }, FRESH_USER_ID);

      await page.screenshot({ path: path.join(evidenceDirectory, 'scenario-c-write-failure.png'), fullPage: true });
    } finally { await context.close(); }
  })();

  // ================================================================
  // SCENARIO D: Guest memory cache uses correct key (no cross-key contamination).
  // ================================================================
  (async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

      // --- Inject into the ISOLATED guest key ---
      const CACHE_TEST_ID = 'cache-test-' + Date.now();
      await page.evaluate((cid) => {
        localStorage.setItem('aira_conversations_guest_v1', JSON.stringify([
          { id: cid, title: 'Cache Check', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'ct-1', role: 'user' as const, content: 'Cache verification message', timestamp: Date.now() }] },
        ]));
      }, CACHE_TEST_ID);

      // --- Navigate as guest and reload 3 times ---
      const parsedUrl = new URL(URL);
      for (let i = 0; i < 3; i++) {
        await page.goto(parsedUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(1500);

        // --- Assert D-i: conversation persists across reloads ---
        const convInGuestKey = await page.evaluate((cid) => {
          const raw = localStorage.getItem('aira_conversations_guest_v1');
          if (!raw) return null;
          try { return JSON.parse(raw).find((c: any) => c.id === cid); } catch { return null; }
        }, CACHE_TEST_ID);

        recordResult(`D-reload-${i + 1}`, 'conversation persists across reload', !!convInGuestKey,
          `Entry ${CACHE_TEST_ID} missing after reload ${i + 1}`);
      }

      // --- Assert D-4: localStorage guest key is unchanged (no duplicate writes) ---
      const finalGuestData = await page.evaluate((cid) => {
        const raw = localStorage.getItem('aira_conversations_guest_v1');
        if (!raw) return null;
        try {
          const convs = JSON.parse(raw);
          // Count how many entries have the cache-test ID (should be exactly 1).
          return { count: convs.length, hasSingleEntry: convs.filter((c: any) => c.id === cid).length === 1 };
        } catch { return null; }
      }, CACHE_TEST_ID);

      recordResult('D', 'no duplicate writes to guest key', !!finalGuestData && finalGuestData.hasSingleEntry,
        `Duplicate entries found in guest key: ${JSON.stringify(finalGuestData)}`);

      // --- Assert D-5: no console errors across all reloads ---
      recordResult('D', 'no console errors during reload cycle', consoleErrors.length === 0,
        `Console errors: ${JSON.stringify(consoleErrors.slice(-5))}`);

      await page.screenshot({ path: path.join(evidenceDirectory, 'scenario-d-cache-key.png'), fullPage: true });
    } finally { await context.close(); }
  })();

  // ================================================================
  // SCENARIO E: Mixed-owner migration preserves foreign records intact.
  // ================================================================
  (async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

      // --- Inject mixed entries into the ISOLATED guest key ---
      const CURRENT_USER_ID = 'mixed-migration-user-' + Date.now();
      const FOREIGN_OWNER = 'foreign-owner-xyz';
      const UNOWNED_1 = 'unowned-mixed-1-' + Date.now();
      const UNOWNED_2 = 'unowned-mixed-2-' + Date.now();
      const FOREIGN_ID = 'foreign-in-guest-' + Date.now();

      await page.evaluate(({ uid, fOwner, u1, u2, fId }) => {
        localStorage.setItem('aira_conversations_guest_v1', JSON.stringify([
          // Unowned entries — should be claimed by current user.
          { id: u1, title: 'Unowned Mixed One', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'u1-1', role: 'user' as const, content: 'First unowned', timestamp: Date.now() }] },
          { id: u2, title: 'Unowned Mixed Two', createdAt: Date.now(), updatedAt: Date.now(), messages: [] },
          // Foreign-owned entry — must remain untouched in guest key.
          { id: fId, title: "Foreign Owner's Data", _owner: fOwner, createdAt: Date.now(), updatedAt: Date.now(), messages: [{ id: 'f-1', role: 'assistant' as const, content: 'Foreign private data', timestamp: Date.now() }] },
        ]));

        // Also ensure shared key is clean (no legacy data to confuse the test).
        localStorage.setItem('aira_conversations_v1', JSON.stringify([]));
      }, { uid: CURRENT_USER_ID, fOwner: FOREIGN_OWNER, u1: UNOWNED_1, u2: UNOWNED_2, fId: FOREIGN_ID });

      // --- Inject NeonAuth for current user (no scoped key) ---
      await page.evaluate((uid) => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: uid, email: `mixed-${uid}@test.local` },
        }));
      }, CURRENT_USER_ID);

      const parsedUrl = new URL(URL);
      await page.goto(parsedUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2000);

      // --- Assert E-1: only unowned entries are claimed and moved to scoped key ---
      const scopedData = await page.evaluate((uid) => {
        const raw = localStorage.getItem('aira_conversations_user_' + uid);
        if (!raw) return null;
        try {
          const convs = JSON.parse(raw);
          return {
            count: convs.length,
            ids: convs.map((c: any) => c.id),
            owners: convs.map((c: any) => ({ id: c.id, owner: (c as any)._owner || 'none' })),
            titles: convs.map((c: any) => c.title),
          };
        } catch { return null; }
      }, CURRENT_USER_ID);

      recordResult('E', 'scoped key populated after mixed migration', !!scopedData && scopedData.count >= 2,
        `Scoped key has ${scopedData?.count ?? 'null'} entries (expected >= 2)`);

      // Both unowned entries must be in the scoped data with current user as owner.
      recordResult('E', 'unowned entry 1 claimed by current user', !!scopedData && scopedData.ids.includes(UNOWNED_1),
        `Unowned entry ${UNOWNED_1} not found in scoped key`);
      recordResult('E', 'unowned entry 2 claimed by current user', !!scopedData && scopedData.ids.includes(UNOWNED_2),
        `Unowned entry ${UNOWNED_2} not found in scoped key`);

      // --- Assert E-2: foreign-owned entries remain untouched in guest namespace ---
      const guestKeyAfterMigration = await page.evaluate((fId) => {
        const raw = localStorage.getItem('aira_conversations_guest_v1');
        if (!raw) return null;
        try {
          const convs = JSON.parse(raw);
          const foreignEntry = convs.find((c: any) => c.id === fId);
          return {
            exists: !!foreignEntry,
            owner: foreignEntry ? (foreignEntry._owner || 'none') : null,
            totalCount: convs.length,
          };
        } catch { return null; }
      }, FOREIGN_ID);

      recordResult('E', 'foreign entry preserved in guest key after migration', !!guestKeyAfterMigration && guestKeyAfterMigration.exists,
        `Foreign entry ${FOREIGN_ID} missing from guest key`);
      recordResult('E', 'foreign entry retains original owner tag', !!guestKeyAfterMigration && guestKeyAfterMigration.owner === FOREIGN_OWNER,
        `Foreign entry owner changed to ${guestKeyAfterMigration?.owner ?? 'null'}`);

      // --- Assert E-3: shared legacy key NOT modified by this flow ---
      const sharedKeyData = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return null;
        try { return JSON.parse(raw).length; } catch { return null; }
      });

      recordResult('E', 'shared legacy key not modified by mixed migration', sharedKeyData === 0,
        `Shared key has ${sharedKeyData} entries (expected 0)`);

      // --- Assert E-4: no console errors ---
      recordResult('E', 'no console errors on mixed migration', consoleErrors.length === 0,
        `Console errors: ${JSON.stringify(consoleErrors.slice(-5))}`);

      await page.screenshot({ path: path.join(evidenceDirectory, 'scenario-e-mixed-owner.png'), fullPage: true });
    } finally { await context.close(); }
  })();

} finally { await browser.close(); }

// ================================================================
// Summary
// ================================================================
console.log('\n========== REGRESSION SUMMARY ==========');
console.log(`Total assertions: ${passCount + failCount}`);
console.log(`Passed: ${passCount}`);
console.log(`Failed: ${failCount}`);
if (failures.length > 0) {
  console.error('\nFailures:');
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
}

// Exit with non-zero if any assertion failed.
if (failCount > 0) {
  process.exitCode = 1;
} else {
  console.log('\nAll assertions passed.');
}
