import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Regression test for PR #245 deployed acceptance failure.
 *
 * Bug: When an authed account has zero server conversations but a valid
 * pending session chat ID exists in localStorage, activeChatId was left
 * pointing to a conversation that no longer existed in the (now empty)
 * conversations array — causing MessageFeed to fall back to welcomeConversation
 * with 0 messages. All 48 fixture messages failed to render.
 *
 * Fix: Only clear activeChatId when there's truly no valid conversation to show;
 * preserve pending session chat ID if local data exists.
 */

const PREVIEW_URL = process.env.PREVIEW_BASE_URL ?? '';
if (!PREVIEW_URL) {
  throw new Error('PREVIEW_BASE_URL is required for this regression test');
}

test.describe('guest activeChatId preservation', () => {
  test('preserves active chat when authed account has zero server conversations', async ({ page }) => {
    const evidenceDir = path.resolve('artifacts/regression-guest-active-chat');
    fs.mkdirSync(evidenceDir, { recursive: true });

    // Navigate to the preview URL first (without fixture data)
    await page.goto(PREVIEW_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Inject guest-mode fixture conversations into localStorage
    const messages = Array.from({ length: 48 }, (_, i) => ({
      id: `regression-msg-${i}`,
      role: (i % 2 === 0) ? 'user' : 'assistant',
      content: i === 47
        ? 'Final display math: \\[n_s={120f \\\\over P}\\]'
        : 'Regression fixture message ' + i + ' '.repeat(25),
      timestamp: Date.now() + i,
    }));

    const chatId = 'regression-fixture-chat';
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

    // Also inject a fake NeonAuth session so the `if (user)` branch is taken.
    // This simulates ensureGuestSession succeeding — the scenario that triggers the bug.
    await page.evaluate(({ chatId, messages }) => {
      localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
        user: { id: 'fake-regression-user-id-12345', email: 'regression@test.local' },
      }));
      // Also write to the user-scoped key so React picks up fixtures for this account.
      localStorage.setItem('aira_conversations_user_fake-regression-user-id-12345', JSON.stringify([{
        id: chatId,
        title: 'Regression guest activeChatId preservation',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages,
      }]));
    }, { chatId, messages });

    // Navigate with the c= parameter to trigger the full auth lifecycle
    const url = new URL(PREVIEW_URL);
    url.searchParams.set('c', chatId);
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Wait for the chat scroll region to appear
    const region = page.locator('[data-testid="chat-scroll-region"]');
    await region.waitFor({ state: 'visible', timeout: 15000 });

    // ASSERTION 1: Messages must render (not fall back to empty welcome screen)
    const proseEls = await page.locator('.aira-prose').count();
    await expect(proseEls).toBeGreaterThan(0);

    // Take screenshot evidence before KaTeX wait in case it fails
    await page.screenshot({
      path: path.join(evidenceDir, 'regression-guest-active-chat.png'),
      fullPage: true,
    });

    // ASSERTION 2: KaTeX must render (proves messages are actually rendered)
    await expect(page.locator('.katex')).toBeVisible();

    // ASSERTION 3: The last message content must be present
    await expect(page.getByText('Final display math', { exact: false })).toBeVisible();

    // ASSERTION 4: activeChatId in localStorage must match the fixture chat ID
    const storedActiveChat = await page.evaluate(() =>
      localStorage.getItem('aira_active_chat_id_v1')
    );
    expect(storedActiveChat).toBe(chatId);

    // ASSERTION 5: Conversation list must not be empty (proves conversations weren't wiped)
    const convCount = await page.evaluate(() => {
      const raw = localStorage.getItem('aira_conversations_user_fake-regression-user-id-12345');
      if (!raw) return -1; // guest key only
      try { return JSON.parse(raw).length; } catch { return -1; }
    });
    expect(convCount).toBeGreaterThan(0);

    console.log('PASS: regression-guest-active-chat — activeChatId preserved despite authed account with zero server conversations');
  });
});
