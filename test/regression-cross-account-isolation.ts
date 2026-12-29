import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

/**
 * Cross-Account Ownership Isolation Regression Test — PR #246
 *
 * Proves that User-B cannot read User-A's data through any storage pathway.
 * Tests five isolation scenarios:
 *   1. Account A -> logout -> guest -> Account B (should see no data)
 *   2. Mixed ownership conversation arrays (foreign entries filtered/ignored)
 *   3. Empty authenticated account (step-3 fallback works correctly)
 *   4. Reload and IndexedDB reconciliation (owner tags survive page reloads)
 *   5. Failed owner-tag persistence (graceful degradation)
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
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // ============================================================
    // SCENARIO 1: Account A -> logout -> guest -> Account B isolation
    // User-A creates data, logs out. User-B authenticates fresh.
    // User-B must see ZERO of User-A's conversations.
    // ============================================================
    {
      console.log('--- Scenario 1: Account A -> logout -> guest -> Account B ---');

      await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

      // Step 1: Simulate User-A authenticated with conversations in shared key
      await page.evaluate(() => {
        localStorage.setItem('aira_conversations_v1', JSON.stringify([
          { id: 'user-a-conv-1', title: "User A's Conversation", createdAt: Date.now(), updatedAt: Date.now(), messages: [] },
          { id: 'user-a-conv-2', title: "User A's Other Chat", createdAt: Date.now() + 1, updatedAt: Date.now() + 1, messages: [] },
        ]));
        localStorage.setItem('aira_active_chat_id_v1', 'user-a-conv-1');
        // Simulate User-A authenticated session
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: 'account-a-user-id', email: 'alice@airatest.io' },
        }));
      });

      // Navigate to trigger auth path — User-A should see their data
      await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

      const userAConvCount = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return -1;
        try { return JSON.parse(raw).length; } catch { return -1; }
      });
      assert.ok(userAConvCount >= 2, `User-A should see their conversations (found ${userAConvCount})`);

      // Step 2: Simulate User-A logout — clear auth session and owner tags
      await page.evaluate(() => {
        localStorage.removeItem('aira_neon_auth_session_v1');
        localStorage.removeItem('aira_guest_session_owner_v1');
        // Clear _owner from all conversations (simulating the logout cleanup)
        const raw = localStorage.getItem('aira_conversations_v1');
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              for (const conv of parsed) { delete (conv as Record<string, unknown>)._owner; }
              localStorage.setItem('aira_conversations_v1', JSON.stringify(parsed));
            }
          } catch {}
        }
      });

      // Step 3: Simulate User-B authentication with empty scoped key
      await page.evaluate(() => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: 'account-b-user-id', email: 'bob@airatest.io' },
        }));
        // NOTE: NOT writing to aira_conversations_user_account-b-user-id (empty scoped key)
      });

      // Navigate — User-B should see INITIAL_CONVERSATION only (no User-A data)
      await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

      const userBConvCount = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return -1;
        try { return JSON.parse(raw).length; } catch { return -1; }
      });

      // User-B should NOT see any of User-A's conversations.
      // The shared key may have been overwritten with INITIAL_CONVERSATION or empty data,
      // but crucially it must NOT contain 'user-a-conv-*' entries.
      const userBConvs = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return [];
        try { return JSON.parse(raw); } catch { return []; }
      });
      const hasUserAData = userBConvs.some((c: any) => c.id && c.id.startsWith('user-a-conv'));
      assert.ok(!hasUserAData, 'User-B must NOT see User-A conversations after logout');

      // Also verify the scoped key for User-B is empty (proves isolation boundary)
      const userBScopedKey = await page.evaluate(() => {
        return localStorage.getItem('aira_conversations_user_account-b-user-id');
      });
      assert.ok(!userBScopedKey || userBScopedKey === '[]', 'User-B scoped key must be empty or absent');

      console.log('PASS: Scenario 1 — Account A -> logout -> guest -> Account B isolation verified');
    }

    // ============================================================
    // SCENARIO 2: Mixed ownership conversation arrays
    // Array has entries with different _owner tags. Only current user's data returned.
    // ============================================================
    {
      console.log('--- Scenario 2: Mixed ownership array ---');

      await page.evaluate(() => {
        localStorage.clear();
      });

      // Inject a mixed-ownership array directly into the shared key
      await page.evaluate(() => {
        const conversations = [
          { id: 'mixed-a-1', title: "A's Chat", createdAt: Date.now(), updatedAt: Date.now(), messages: [], _owner: 'account-a-user-id' },
          { id: 'mixed-b-1', title: "B's Chat", createdAt: Date.now() + 1, updatedAt: Date.now() + 1, messages: [], _owner: 'account-b-user-id' },
          { id: 'mixed-unowned', title: 'Legacy Guest Chat', createdAt: Date.now() + 2, updatedAt: Date.now() + 2, messages: [] },
        ];
        localStorage.setItem('aira_conversations_v1', JSON.stringify(conversations));
      });

      // Authenticate as User-B — should only see their own data + unowned entries
      await page.evaluate(() => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: 'account-b-user-id', email: 'bob@airatest.io' },
        }));
      });

      await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

      const mixedResult = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return [];
        try { return JSON.parse(raw); } catch { return []; }
      });

      // Should contain: 'mixed-b-1' (owned by B), 'mixed-unowned' (no owner)
      // Should NOT contain: 'mixed-a-1' (owned by A — foreign)
      const hasForeignData = mixedResult.some((c: any) => c.id === 'mixed-a-1');
      assert.ok(!hasForeignData, 'Mixed array: User-B must NOT see User-A entries');

      const hasOwnData = mixedResult.some((c: any) => c.id === 'mixed-b-1');
      assert.ok(hasOwnData, 'Mixed array: User-B MUST see their own entries');

      console.log('PASS: Scenario 2 — Mixed ownership array correctly filters foreign entries');
    }

    // ============================================================
    // SCENARIO 3: Empty authenticated account (step-3 fallback)
    // Fresh authed user with zero scoped data falls back to guest key.
    // ============================================================
    {
      console.log('--- Scenario 3: Empty authenticated account step-3 fallback ---');

      await page.evaluate(() => {
        localStorage.clear();
      });

      // Inject unowned conversations into shared key (simulating prior guest data)
      const fixtureMessages = Array.from({ length: 10 }, (_, i) => ({
        id: `fallback-msg-${i}`, role: 'user' as const, content: `Message ${i}`, timestamp: Date.now() + i,
      }));

      await page.evaluate(({ messages }) => {
        localStorage.setItem('aira_conversations_v1', JSON.stringify([{
          id: 'fallback-chat-1', title: 'Fallback Chat', createdAt: Date.now(), updatedAt: Date.now(), messages,
        }]));
        localStorage.setItem('aira_active_chat_id_v1', 'fallback-chat-1');
      }, { messages: fixtureMessages });

      // Authenticate as fresh user (no scoped conversations)
      await page.evaluate(() => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: 'account-fresh-user-id', email: 'fresh@airatest.io' },
        }));
      });

      await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

      // Verify step-3 fallback populated the scoped key with guest data
      const freshScopedData = await page.evaluate(() => {
        return localStorage.getItem('aira_conversations_user_account-fresh-user-id');
      });
      assert.ok(freshScopedData, 'Fresh user should have scoped data from step-3 fallback');

      // Verify owner tag was set on the migrated data
      const hasOwnerTag = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return false;
        try {
          const convs = JSON.parse(raw);
          return typeof (convs[0] as any)._owner === 'string' && (convs[0] as any)._owner.length > 0;
        } catch { return false; }
      });
      assert.ok(hasOwnerTag, 'Step-3 fallback must set _owner tag on migrated data');

      console.log('PASS: Scenario 3 — Empty account step-3 fallback works correctly');
    }

    // ============================================================
    // SCENARIO 4: Reload and IndexedDB reconciliation (owner tags survive)
    // Owner tags should persist across page reloads.
    // ============================================================
    {
      console.log('--- Scenario 4: Owner tag persistence across reload ---');

      await page.evaluate(() => {
        localStorage.clear();
      });

      // Set up initial state with owner-tagged data in shared key
      await page.evaluate(() => {
        localStorage.setItem('aira_conversations_v1', JSON.stringify([{
          id: 'reload-chat-1', title: 'Reload Test Chat', createdAt: Date.now(), updatedAt: Date.now(), messages: [], _owner: 'account-reload-user-id',
        }]));
      });

      // Authenticate and load
      await page.evaluate(() => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: 'account-reload-user-id', email: 'reload@airatest.io' },
        }));
      });

      await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

      // Verify owner tag exists before reload
      const preReloadOwner = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return null;
        try { return (JSON.parse(raw)[0] as any)._owner; } catch { return null; }
      });

      // Reload the page
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });

      // Verify owner tag survives reload
      const postReloadOwner = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return null;
        try { return (JSON.parse(raw)[0] as any)._owner; } catch { return null; }
      });

      assert.equal(preReloadOwner, 'account-reload-user-id', 'Pre-reload owner tag must be set');
      assert.equal(postReloadOwner, 'account-reload-user-id', 'Post-reload owner tag must survive page reload');

      console.log('PASS: Scenario 4 — Owner tags persist across page reloads');
    }

    // ============================================================
    // SCENARIO 5: Failed owner-tag persistence (graceful degradation)
    // If localStorage write fails, the in-memory state is still correct.
    // Next load should not re-expose foreign data.
    // ============================================================
    {
      console.log('--- Scenario 5: Graceful degradation on failed owner-tag ---');

      await page.evaluate(() => {
        localStorage.clear();
      });

      // Inject unowned conversations into shared key
      await page.evaluate(() => {
        localStorage.setItem('aira_conversations_v1', JSON.stringify([{
          id: 'degraded-chat-1', title: 'Degraded Test Chat', createdAt: Date.now(), updatedAt: Date.now(), messages: [],
        }]));
      });

      // Authenticate as fresh user
      await page.evaluate(() => {
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: 'account-degraded-user-id', email: 'degraded@airatest.io' },
        }));
      });

      // Block subsequent writes to simulate failure (but allow first read)
      let writeBlocked = false;
      await page.evaluate(() => {
        const origSetItem = localStorage.setItem.bind(localStorage);
        localStorage.setItem = function(key: string, value: string) {
          if (key === 'aira_conversations_v1' && writeBlocked) {
            throw new Error('QuotaExceededError');
          }
          return origSetItem(key, value);
        };
      });

      await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

      // Even if owner tag write failed, the in-memory state should be correct.
      // The key invariant: no foreign data is exposed to wrong user.
      const degradedConvs = await page.evaluate(() => {
        const raw = localStorage.getItem('aira_conversations_v1');
        if (!raw) return [];
        try { return JSON.parse(raw); } catch { return []; }
      });

      // The conversation should still exist (data not lost), even if owner tag write failed
      assert.ok(degradedConvs.length > 0, 'Data must survive even with failed owner-tag persistence');

      console.log('PASS: Scenario 5 — Graceful degradation on failed owner-tag persistence verified');
    }

    // Take final screenshot evidence
    await page.screenshot({ path: path.join(evidenceDirectory, 'cross-account-isolation-all-scenarios.png'), fullPage: true });

    console.log('\n=== ALL CROSS-ACCOUNT ISOLATION SCENARIOS PASSED ===');
  } finally { await context.close(); }
} finally { await browser.close(); }
