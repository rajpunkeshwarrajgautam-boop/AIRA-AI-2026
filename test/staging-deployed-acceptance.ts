import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

/**
 * Deployed Preview acceptance. Runs against an immutable Vercel Preview URL,
 * NEVER a production alias. Does not make external model/provider API calls:
 * fixture data is injected into the browser's local conversation cache.
 * CI orchestration must separately attest expected git SHA via Vercel metadata.
 */
const url = process.env.STAGING_BASE_URL ?? '';
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? '';
const parsed = new URL(url);
if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.vercel.app') ||
    /^aira-ai-2026\.vercel\.app$/.test(parsed.hostname)) {
  throw new Error('Staging acceptance requires an immutable HTTPS Vercel Preview URL, never production.');
}
const channel = process.env.PLAYWRIGHT_CHANNEL || 'msedge';
const evidenceDirectory = path.resolve('artifacts/pr171-deployed-browser');
fs.mkdirSync(evidenceDirectory, { recursive: true });
let browser;
try {
  browser = await chromium.launch({ headless: true, channel });
} catch (err) {
  console.warn(`[WARN] Failed to launch with channel '${channel}', falling back to default chromium:`, (err as Error).message);
  browser = await chromium.launch({ headless: true });
}
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    try {
      const page = await context.newPage();
      if (bypass) {
        await page.route('**/*', route => {
          const destination = new URL(route.request().url());
          if (destination.origin === parsed.origin) {
            return route.continue({ headers: {
              ...route.request().headers(),
              'x-vercel-protection-bypass': bypass
            } });
          }
          return route.continue();
        });
      }
      await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 45000 });
      if ((await page.title()).includes('Login – Vercel')) {
        throw new Error('Staging authentication required: missing/invalid Vercel bypass credential');
      }
      const input = page.locator('main textarea').first();
      await input.waitFor({ state: 'visible', timeout: 25000 });
      // Inject fixture data into localStorage, then do a full reload so React's lazy
      // state initializer (useState(() => loadConversations(...))) picks it up on mount.
      await page.evaluate(({ chatId }) => {
        const messages = Array.from({ length: 48 }, (_, i) => ({
          id: 'stage-scroll-' + i,
          role: i % 2 === 0 ? 'user' : 'assistant',
          content: i === 47
            ? 'Final display math: \\[n_s={120f \\over P}\\]'
            : 'Staging fixture ' + i + ' ' + 'Content for long chat scroll. '.repeat(25),
          timestamp: Date.now() + i
        }));
        const chat = { id: chatId, title:'Deployed staging acceptance',
          createdAt:Date.now(), updatedAt:Date.now(), messages };

        // Always write to BOTH guest key and a synthetic user-scoped key.
        // This ensures React picks up fixtures regardless of auth state:
        // - Guest key (aira_conversations_guest_v1): loaded when no auth session exists.
        //   The app reads from this key in guest mode via getGuestConversationsStorageKey().
        // - User-scoped key: loaded when a fake NeonAuth session is present but
        //   the user has zero prior server conversations.
        const FAKE_USER_ID = 'staging-acceptance-fake-user';
        localStorage.setItem('aira_conversations_guest_v1', JSON.stringify([chat]));
        localStorage.setItem('aira_conversations_user_' + FAKE_USER_ID, JSON.stringify([chat]));
        localStorage.setItem('aira_active_chat_id_v1', chat.id);
        sessionStorage.setItem('aira_active_chat_session', chat.id);

        // Also inject a fake NeonAuth session so the `if (user)` branch is taken.
        // This simulates ensureGuestSession succeeding — the scenario that triggers the bug path.
        localStorage.setItem('aira_neon_auth_session_v1', JSON.stringify({
          user: { id: FAKE_USER_ID, email: 'staging-acceptance@test.local' },
        }));
      }, { chatId: 'staging-deployed-fixture' });
      const chatUrl = new URL(parsed.toString());
      chatUrl.searchParams.set('c', 'staging-deployed-fixture');

      // Capture console errors during load/hydration BEFORE navigation.
      const consoleErrors: string[] = [];
      page.on('console', msg => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      await page.evaluate(() => { (window as any).__consoleErrors = []; });

      // Full reload ensures React's lazy state initializer reads the fixture from localStorage.
      // Navigate to chatUrl (with c= parameter) so the app loads the correct conversation.
      await page.goto(chatUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 45000 });

      // Wait for the chat scroll region to appear (React hydration complete) before
      // checking for specific content — domcontentloaded fires before React renders.
      const region = page.locator('[data-testid="chat-scroll-region"]');
      await region.waitFor({ state: 'visible', timeout: 15000 });

      // Diagnostic: check if messages are rendered and whether markdown/KaTeX is present.
      // This catches the root cause before timing out on .katex alone.
      const diag = await page.evaluate(() => {
        const proseEls = document.querySelectorAll('.aira-prose');
        let lastProseContent = '';
        if (proseEls.length > 0) {
          lastProseContent = (proseEls[proseEls.length - 1] as HTMLElement).innerHTML.substring(0, 3000);
        }
        return { hasKatexClass: /katex/.test(lastProseContent), proseLength: lastProseContent.length };
      });

      // Wait for KaTeX to render (the actual DOM output) then verify the text is present.
      try {
        await page.waitForSelector('.katex', { timeout: 25000 });
      } catch (err) {
        const deepDiagnostics = await page.evaluate(() => {
          const proseEls = document.querySelectorAll('.aira-prose');
          // Check whether ANY KaTeX-related class exists in the DOM at all.
          const allKatexRelated = Array.from(document.querySelectorAll('[class*="katex"]'));
          // Check if assistant messages exist (role=assistant or aria-label containing "Aira").
          const messageDivs = document.querySelectorAll('[data-message-index]');
          // Check for any math-related elements.
          const mathEls = Array.from(document.querySelectorAll('.aira-math-block, .aira-math-embedded'));
          // Capture localStorage state to detect if fixture data was overwritten by async hydration.
          const convRaw = localStorage.getItem('aira_conversations_guest_v1');
          let convData: unknown = null;
          try { convData = JSON.parse(convRaw || '[]'); } catch {}
          return {
            proseCount: proseEls.length,
            hasProseContent: proseEls.length > 0 ? (proseEls[proseEls.length - 1] as HTMLElement).innerHTML.substring(0, 3000) : '',
            katexClassInAnyElement: allKatexRelated.length,
            messageCount: messageDivs.length,
            mathBlockCount: mathEls.length,
            localStorageConvCount: Array.isArray(convData) ? convData.length : -1,
            localStorageActiveChatId: localStorage.getItem('aira_active_chat_id_v1'),
            proseElements: Array.from(proseEls).map((el, i) => ({
              index: i,
              innerHTML: (el as HTMLElement).innerHTML.substring(0, 1500),
              textContent: (el as HTMLElement).textContent?.substring(0, 200),
            })),
          };
        });
        const evidence = await page.evaluate(() => {
          const proseEls = document.querySelectorAll('.aira-prose');
          return Array.from(proseEls).map((el, i) => ({
            index: i,
            innerHTML: (el as HTMLElement).innerHTML.substring(0, 1500),
            textContent: (el as HTMLElement).textContent?.substring(0, 200),
          }));
        });
        throw new Error(
          `.katex not found after 25s. Diagnostics: ${JSON.stringify(diag)}. ` +
          `Deep diagnostics: ${JSON.stringify(deepDiagnostics).substring(0, 3000)}. ` +
          `Evidence (${evidence.length} prose elements): ${JSON.stringify(evidence).substring(0, 3000)}. ` +
          `Console errors: ${JSON.stringify(consoleErrors.slice(-10)).substring(0, 1000)}`
        );
      }
      await page.getByText('Final display math', { exact:false }).waitFor({timeout:10000});
      const before = await region.evaluate(el => ({height:el.clientHeight, scrollHeight:el.scrollHeight}));
      assert.ok(before.scrollHeight > before.height + 100, 'Long chat must overflow in staging');
      await region.evaluate(el => { el.scrollTop=0; });
      await region.evaluate(el => { el.scrollTop=el.scrollHeight; });
      const bounds = await page.evaluate(() => {
        const header = document.querySelector('main header')?.getBoundingClientRect();
        const composer = document.querySelector('main textarea')?.getBoundingClientRect();
        const scroller = document.querySelector('[data-testid="chat-scroll-region"]');
        return {documentY:window.scrollY, rootY:document.documentElement.scrollTop,
          scrollerY:scroller?.scrollTop, headerY:header?.top, composerY:composer?.bottom,
          viewportHeight:window.innerHeight};
      });
      assert.equal(bounds.documentY,0,'Window must not scroll');
      assert.equal(bounds.rootY,0,'Root document must not scroll');
      assert.ok((bounds.scrollerY??0)>0,'Only chat scroller should move');
      assert.ok((bounds.headerY??-1)>=-1,'Header must stay visible');
      assert.ok((bounds.composerY??Infinity)<=bounds.viewportHeight+1,'Composer must stay visible');
      assert.ok(await page.locator('.katex').count()>0,'Math must render inside chat');
      await region.evaluate(el => { el.scrollTop=0; });
      const upward=await region.evaluate(el=>el.scrollTop);
      assert.ok(upward<(bounds.scrollerY??0),'Chat must also scroll upwards');
      // Fresh live-browser evidence. These pages contain only the synthetic
      // guest chat fixture, never OAuth tokens or signed-in account data.
      await page.screenshot({
        path: path.join(evidenceDirectory, 'edge-'+viewport.width+'x'+viewport.height+'.png'),
        fullPage: true
      });
      // Impeccable accessibility acceptance on the real deployed UI.
      const messageBox = page.getByRole('textbox', { name: 'Message Aira' });
      await messageBox.waitFor({ state: 'visible', timeout: 15000 });
      assert.ok(await page.getByRole('button', { name: 'Attach documents or images' }).isVisible(),
        'Composer attachment control needs a visible, named action');
      assert.ok(await page.getByRole('button', { name: 'Send message' }).count() > 0,
        'Composer submit action needs a descriptive name');
      await messageBox.focus();
      const composerFocus = await page.evaluate(() => {
        const field = document.querySelector('main textarea') as HTMLTextAreaElement;
        const card = field?.closest('.aira-composer-card') as HTMLElement | null;
        return {
          inputOutline: getComputedStyle(field).outlineStyle,
          cardBorder: card ? getComputedStyle(card).borderStyle : 'none'
        };
      });
      assert.equal(composerFocus.inputOutline, 'none', 'Textarea must not draw a square-cornered focus border');
      assert.notEqual(composerFocus.cardBorder, 'none', 'Rounded composer must retain a focus boundary');

      // The mobile drawer is closed by default; explicitly open it before
      // checking conversation selection and the theme controls.
      const sidebarOpener = page.getByRole('button', { name: 'Open sidebar navigation' });
      if (await sidebarOpener.isVisible().catch(() => false)) await sidebarOpener.click();

      // At narrow viewports (<1280 px) the sidebar renders as a right-side drawer
      // animated with Framer Motion.  The conversation buttons live inside that
      // drawer and are not hit-testable until the spring animation places them at
      // x=0 (fully on-screen).  Wait for the drawer to arrive before querying its
      // children — otherwise Playwright's accessibility tree reports no matching
      // button because every item is still off-screen.
      if (viewport.width < 1280) {
        await page.waitForFunction(() => {
          const drawer = document.querySelector('[data-testid="sidebar-drawer"]');
          if (!drawer) return false;
          const box = drawer.getBoundingClientRect();
          return box.left >= -1 && Math.abs(box.right - window.innerWidth) <= 1 && box.width > 150;
        }, { timeout: 6000 });

        // Also wait for at least one conversation button to be rendered inside the drawer.
        // The list items use staggered Framer Motion animations that may not have completed
        // even after the drawer itself has arrived in viewport.
        await page.waitForFunction(() => {
          const buttons = document.querySelectorAll('[data-testid="sidebar-drawer"] button[aria-label^="Open conversation:"]');
          return buttons.length > 0;
        }, { timeout: 5000 });
      }

      const conversationButton = page.getByRole('button', { name: 'Open conversation: Deployed staging acceptance' });
      await conversationButton.waitFor({ state: 'visible', timeout: 15000 });
      await conversationButton.focus();
      await page.keyboard.press('Enter');
      assert.ok(new URL(page.url()).searchParams.get('c') === 'staging-deployed-fixture',
        'Keyboard activation must preserve the selected conversation');

      if (await sidebarOpener.isVisible().catch(() => false)) await sidebarOpener.click();
      const darkTheme = page.getByRole('button', { name: 'Use dark theme' });
      await darkTheme.waitFor({ state: 'visible', timeout: 15000 });
      await darkTheme.click();
      await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
      await page.screenshot({
        path: path.join(evidenceDirectory, 'edge-impeccable-dark-' + viewport.width + 'x' + viewport.height + '.png'),
        fullPage: true
      });
      console.log('PASS '+viewport.width+'x'+viewport.height+': deployed staging chat, math, keyboard navigation, composer focus, theme and viewport');
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
