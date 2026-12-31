import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

/**
 * Regression test for PR #246 deployed acceptance failure.
 *
 * Bug: When an authed account has zero server conversations but a valid
 * pending session chat ID exists in localStorage, activeChatId was left
 * pointing to a conversation that no longer existed in the (now empty)
 * conversations array — causing MessageFeed to fall back to welcomeConversation
 * with 0 messages. All 48 fixture messages failed to render.
 *
 * Fix: Only clear activeChatId when there's truly no valid conversation to show;
 * preserve pending session chat ID if local data exists.
 *
 * This test injects a fake NeonAuth session (triggering the bug path) and verifies
 * messages still render despite zero server conversations.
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
const evidenceDirectory = path.resolve('artifacts/regression-guest-active-chat');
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

    // Navigate to the preview URL first (without fixture data)
    await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

    const chatId = 'regression-fixture-chat';
    const messages = Array.from({ length: 48 }, (_, i) => ({
      id: `regression-msg-${i}`,
      role: (i % 2 === 0) ? 'user' : 'assistant',
      content: i === 47
        ? 'Final display math: \\[n_s={120f \\\\over P}\\]'
        : 'Regression fixture message ' + i + ' '.repeat(25),
      timestamp: Date.now() + i,
    }));

    // Inject guest-mode fixture conversations into localStorage
    await page.evaluate(({ chatId, messages }) => {
      localStorage.setItem('aira_conversations_v1', JSON.stringify([{
        id: chatId,
        title: 'Regression guest activeChatId preservation',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages,
      }]));
      localStorage.setItem('aira_active_chat_id_v1', chatId);
      sessionStorage.setItem('aira_active_chat_session', chatId);
    }, { chatId, messages });

    // Inject a fake NeonAuth session so the `if (user)` branch is taken.
    // CRITICAL: Only write to the GUEST key (shared), NOT the user-scoped key.
    // This forces loadConversations(userId) step 2 to fail (empty scoped key)
    // and triggers step 3 guest fallback — which is exactly what we're testing.
    await page.evaluate(() => {
      localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
        user: { id: 'fake-regression-user-id-12345', email: 'regression@test.local' },
      }));
      // NOTE: NOT writing to aira_conversations_user_fake-regression-user-id-12345.
      // The step-3 guest fallback must be the ONLY source of data for this account.
    });

    // Navigate with the c= parameter to trigger the full auth lifecycle
    const url = new URL(PREVIEW_URL);
    url.searchParams.set('c', chatId);
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Wait for the chat scroll region to appear (React hydration complete)
    const region = page.locator('[data-testid="chat-scroll-region"]');
    await region.waitFor({ state: 'visible', timeout: 15000 });

    // ASSERTION 1: Messages must render (not fall back to empty welcome screen)
    const proseEls = await page.locator('.aira-prose').count();
    assert.ok(proseEls > 0, `Expected messages to render but found ${proseEls} .aira-prose elements`);

    // Take screenshot evidence before KaTeX wait in case it fails
    await page.screenshot({
      path: path.join(evidenceDirectory, 'regression-guest-active-chat.png'),
      fullPage: true,
    });

    // ASSERTION 2: KaTeX must render (proves messages are actually rendered)
    try {
      await page.waitForSelector('.katex', { timeout: 25000 });
    } catch (err) {
      const deepDiagnostics = await page.evaluate(() => {
        const proseEls = document.querySelectorAll('.aira-prose');
        return {
          proseCount: proseEls.length,
          messageDivs: document.querySelectorAll('[data-message-index]').length,
          localStorageConvCount: (() => {
            try { return JSON.parse(localStorage.getItem('aira_conversations_v1') || '[]').length; } catch { return -1; }
          })(),
          localStorageActiveChatId: localStorage.getItem('aira_active_chat_id_v1'),
        };
      });
      throw new Error(
        `.katex not found after 25s. Diagnostics: ${JSON.stringify(deepDiagnostics)}. ` +
        `Console errors: ${JSON.stringify(consoleErrors.slice(-10)).substring(0, 1000)}`
      );
    }

    // ASSERTION 3: The last message content must be present
    await page.getByText('Final display math', { exact: false }).waitFor({ timeout: 10000 });

    // ASSERTION 4: activeChatId in localStorage must match the fixture chat ID
    const storedActiveChat = await page.evaluate(() =>
      localStorage.getItem('aira_active_chat_id_v1')
    );
    assert.equal(storedActiveChat, chatId, 'activeChatId must be preserved');

    // ASSERTION 5: Conversation list must not be empty (proves conversations weren't wiped).
    // Shared key is preserved untouched — migration only reads from it, never wipes it.
    const convCount = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_v1');
      if (!raw) return -1;
      try { return JSON.parse(raw).length; } catch { return -1; }
    });
    assert.ok(convCount > 0, `Conversation list must not be empty but found ${convCount}`);

    // ASSERTION 6: Verify owner tag was set on migrated conversations (cross-account isolation).
    // The auth user claims unowned entries from the shared key and writes them to the user-scoped key.
    const userId = 'fake-regression-user-id-12345';
    const scopedKey = `aira_conversations_user_${userId}`;
    const scopedRaw = await page.evaluate((key) => localStorage.getItem(key), scopedKey);
    assert.ok(scopedRaw, `User-scoped key ${scopedKey} must exist after migration`);
    const scopedConvs = JSON.parse(scopedRaw || '[]');
    assert.ok(
      scopedConvs.length > 0,
      'User-scoped key must contain migrated conversations'
    );
    assert.ok(
      scopedConvs.every((c) => typeof c._owner === 'string' && c._owner === userId),
      'All migrated entries must have _owner tag set to current user'
    );

    // ASSERTION 6b: Shared key must be preserved untouched (no cross-account data modification).
    const sharedRaw = await page.evaluate(() => localStorage.getItem('aira_conversations_v1'));
    assert.ok(sharedRaw, 'Shared key must be preserved after migration');
    const sharedConvs = JSON.parse(sharedRaw || '[]');
    assert.ok(
      sharedConvs.length > 0,
      'Shared key entries must be preserved (not wiped by migration)'
    );

    console.log('PASS: regression-guest-active-chat — activeChatId preserved despite authed account with zero server conversations (step-3 guest fallback verified)');
  } finally { await context.close(); }
} finally { await browser.close(); }
