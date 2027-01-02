import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const URL = process.env.AIRA_FRONTEND_TEST_URL || 'http://127.0.0.1:5173/';
const sizes = [[320, 568], [360, 640], [375, 812], [390, 844], [414, 896], [430, 932], [640, 360], [768, 1024], [820, 1180], [1279, 1300], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]];
const presets = ['default', 'warm-parchment', 'liquid-glass', 'linear-precision',
  'industrial-brutalist', 'nordic-moss', 'nordic-earth', 'solar-gold', 'tokyo-neon', 'vanguard-monolith'];

// Prefer Edge for rendering fidelity; fall back to Chromium when Edge isn't available (CI).
const BROWSER_CHANNEL = process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined);

async function main() {
  const browser = await chromium.launch({ headless: true, channel: BROWSER_CHANNEL });
  try {
    for (const [width, height] of sizes) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      await context.addInitScript(() => {
        if (sessionStorage.getItem('frontend-fixture')) return;
        sessionStorage.setItem('frontend-fixture', '1');
        const now = Date.now();
        const conversation = {
          id: 'preserved-history', title: 'Preserved frontend history', createdAt: now, updatedAt: now,
          messages: [{ id: 'saved-reply', role: 'assistant', timestamp: now,
            content: 'Saved response.\n\nSecond paragraph.\n\n- First item\n- Second item\n\n> Quotation\n\n| Column | Value |\n|---|---|\n| Test | $x^2$ |\n\n```js\nconst value = 1;\n```' }],
        };
        localStorage.setItem('aira_conversations_guest_v1', JSON.stringify([conversation]));
        localStorage.setItem('aira_active_chat_id_v1', conversation.id);
        localStorage.setItem('aira_settings_v1', JSON.stringify({ theme: 'light', aestheticPreset: 'default', activeModel: 'aira-auto', extendedThinking: true }));
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(URL);
      await page.locator('main textarea').waitFor();
      assert.equal(await page.locator('.aira-prose').count(), 0, 'Root must show welcome, not saved messages');
      assert.equal(await page.locator('main textarea').inputValue(), '');
      // Existing guest settings may contain Auto; the first render must be usable without manual selection.
      assert.match(await page.locator('[aria-haspopup="listbox"]').innerText(), /Aira Fast/, 'Guest default must be an entitled model');
      const history = await page.evaluate(() => localStorage.getItem('aira_conversations_guest_v1'));
      for (let visit = 0; visit < 2; visit++) {
        await page.reload();
        await page.locator('main textarea').waitFor();
        assert.equal(await page.locator('.aira-prose').count(), 0, 'Root reload must show welcome when no chat is active');
        assert.match(await page.locator('[aria-haspopup="listbox"]').innerText(), /Aira Fast/, 'Guest reload must retain safe effective model');
        assert.equal(await page.evaluate(() => localStorage.getItem('aira_conversations_guest_v1')), history,
          'Reload changes history or creates an empty conversation');
      }

      const openHistory = async () => {
        if (width < 1280) await page.getByRole('button', { name: 'Open sidebar navigation' }).click();
        // The narrow-screen drawer is an accessible dialog, while the
        // persistent desktop sidebar is a navigation landmark.
        const sidebar = width < 1280
          ? page.getByRole('dialog', { name: 'Workspace navigation' })
          : page.getByRole('navigation', { name: 'Workspace navigation' });
        await sidebar.getByRole('button', { name: 'Open conversation: Preserved frontend history' }).click();
        await page.locator('.aira-prose').waitFor();
      };
      await openHistory();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      assert.match(await page.locator('.aira-prose').innerText(), /Saved response/);
      assert.equal(await page.locator('.aira-prose table').count(), 1);
      assert.equal(await page.locator('.aira-prose pre code').count(), 1);
      assert.equal(await page.locator('.aira-prose blockquote').count(), 1);
      assert.equal(await page.locator('.aira-prose li').count(), 2);
      if (width < 640) {
        const reading = await page.locator('.aira-prose').evaluate(el => {
          const css = getComputedStyle(el);
          return { left: el.getBoundingClientRect().left, line: parseFloat(css.lineHeight) / parseFloat(css.fontSize) };
        });
        assert(reading.left <= 24, 'Mobile reply retains excessive avatar indentation');
        assert(reading.line <= 1.56, 'Mobile prose line spacing is excessive');
        // Measure layout height, independent of the preserved Framer layout transition.
        const composer = await page.locator('main textarea').evaluate(el => ({
          height: (el.parentElement as HTMLElement).offsetHeight,
          textarea: (el as HTMLElement).offsetHeight,
        }));
        assert(composer.height <= 145, `Empty mobile composer is too tall: ${JSON.stringify(composer)}`);
      }

      // Verify active conversation persists across reload
      await page.reload();
      await page.locator('main textarea').waitFor();
      await page.locator('.aira-prose').waitFor();
      assert.match(await page.locator('.aira-prose').innerText(), /Saved response/, 'Selected conversation must persist across reload');

      const trigger = page.locator('[aria-haspopup="listbox"]');
      const menu = page.getByTestId('model-menu');
      for (const preset of presets) {
        for (const dark of [false, true]) {
          // Isolated DOM theme fixture exercises actual CSS, including translucent themes.
          await page.evaluate(({ preset, dark }) => {
            document.documentElement.dataset.theme = preset;
            document.documentElement.classList.toggle('dark', dark);
          }, { preset, dark });
          await trigger.click();
          await menu.waitFor();
          await page.waitForFunction(() => {
            const menu = document.querySelector('[data-testid="model-menu"]');
            return menu && getComputedStyle(menu).opacity === '1';
          });
          const geometry = await menu.evaluate(el => {
            const box = el.getBoundingClientRect();
            const css = getComputedStyle(el);
            return { left: box.left, top: box.top, right: box.right, bottom: box.bottom,
              background: css.backgroundColor, overflow: css.overflowY, scroll: el.scrollHeight, height: el.clientHeight };
          });
          assert(geometry.left >= 0 && geometry.right <= width + 1 && geometry.bottom <= height + 1 && geometry.top >= 0,
            `${preset}: menu leaves viewport: ${JSON.stringify(geometry)}`);
          assert(!geometry.background.includes('rgba') && geometry.background !== 'transparent', `${preset}: menu is translucent`);
          assert.equal(geometry.overflow, 'auto');
          if (width >= 640) {
            const anchor = await trigger.boundingBox();
            assert(anchor, 'Model trigger must remain visible');
            const gapAbove = anchor.y - geometry.bottom;
            const gapBelow = geometry.top - (anchor.y + anchor.height);
            assert((gapAbove >= 4 && gapAbove <= 12) || (gapBelow >= 4 && gapBelow <= 12),
              `Model menu detached from trigger: ${JSON.stringify({ anchor, geometry, gapAbove, gapBelow })}`);
          }
          if (height <= 568) assert(geometry.scroll > geometry.height, 'Short menu has no internal scroll range');
          const options = menu.getByRole('option');
          await options.first().focus();
          await page.keyboard.press('End');
          assert(await options.last().evaluate(el => el === document.activeElement));
          const last = await options.last().evaluate(el => {
            const row = el.getBoundingClientRect();
            const menu = el.closest('[data-testid="model-menu"]')!.getBoundingClientRect();
            return { rowTop: row.top, rowBottom: row.bottom, menuTop: menu.top, menuBottom: menu.bottom };
          });
          assert(last.rowTop >= last.menuTop - 1 && last.rowBottom <= last.menuBottom + 1,
            `Last model is unreachable: ${width}x${height} ${preset} dark=${dark} ${JSON.stringify(last)}`);
          await page.keyboard.press('Escape');
          await menu.waitFor({ state: 'hidden' });
          assert(await trigger.evaluate(el => el === document.activeElement), 'Escape does not return focus');
        }
      }
      await trigger.click();
      await page.setViewportSize({ width, height: 220 });
      // The open menu must stay inside the resized viewport, not silently skip a failure.
      await page.waitForFunction(() => {
        const box = document.querySelector('[data-testid="model-menu"]')?.getBoundingClientRect();
        return !!box && box.top >= -1 && box.bottom <= window.innerHeight + 1 &&
          box.left >= -1 && box.right <= window.innerWidth + 1;
      }, { timeout: 5000 });
      await page.locator('header').click({ position: { x: 5, y: 5 } });
      await menu.waitFor({ state: 'hidden' });
      await page.setViewportSize({ width, height });
      if (width === 320) {
        // Assert the actual browser request before any manual model selection.
        await page.route('**/api/chat/stream', route => route.fulfill({
          status: 200, contentType: 'text/event-stream',
          body: 'event: content_delta\ndata: {"text":"GUEST_MODEL_FIXTURE_OK"}\n\nevent: done\ndata: [DONE]\n\n',
        }));
        const requestPromise = page.waitForRequest(req => req.url().endsWith('/api/chat/stream') && req.method() === 'POST');
        await page.locator('main textarea').fill('Reply exactly GUEST_MODEL_FIXTURE_OK.');
        await page.getByRole('button', { name: 'Send message' }).click();
        const payload = (await requestPromise).postDataJSON();
        assert.equal(payload.model, 'aira-fast', 'Guest chat request must use the entitled model');
        assert.equal(payload.extendedThinking, false, 'Guest request must not enable reasoning boosts');
        await page.getByText('GUEST_MODEL_FIXTURE_OK', { exact: true }).waitFor();
      }
      await trigger.click();
      await menu.getByRole('option', { name: /Aira Fast/ }).click();
      await menu.waitFor({ state: 'hidden' });
      assert.match(await trigger.innerText(), /Aira Fast/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
      assert.deepEqual(errors, []);
      console.log(`PASS welcome/history, compact chat, model menu themes/keyboard/resize ${width}x${height}`);
      await context.close();
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
