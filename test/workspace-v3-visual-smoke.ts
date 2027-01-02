import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const LOCAL_PORT = 4173;
const widths = [320, 360, 375, 390, 430, 640, 768, 1024, 1280, 1440, 1920, 2560];
const processOutput: string[] = [];

/** Resolve the target URL. In CI a production build is served externally; locally we spawn Vite. */
function resolveBase(): { base: string; viteChild?: ChildProcess } {
  const envUrl = process.env.BASE_URL?.trim();
  if (envUrl) return { base: envUrl };

  const port = LOCAL_PORT;
  const base = `http://127.0.0.1:${port}`;

  const child: ChildProcess = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    env: { ...process.env, VITE_ADAPTIVE_STUDIO_PREVIEW: 'true' },
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', chunk => processOutput.push(String(chunk)));
  child.stderr?.on('data', chunk => processOutput.push(String(chunk)));

  return { base, viteChild: child };
}

async function waitForVite(base: string): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const res = await fetch(base);
      if (res.ok) return;
    } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Vite did not start: ${processOutput.slice(-15).join(' ')}`);
}

async function main() {
  await mkdir('artifacts/workspace-v3-ui', { recursive: true });

  const { base, viteChild } = resolveBase();

  if (!process.env.BASE_URL) {
    await waitForVite(base);
  }

  let childProcess: ChildProcess | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

    // Install diagnostic scripts BEFORE navigation to catch JS errors and console output
    await page.addInitScript(() => {
      (window as any).__capturedConsole = [];
      (window as any).__networkErrors = [];
      (window as any).__jsError = null;

      // Capture all console messages
      const origLog = console.log;
      const origError = console.error;
      const origWarn = console.warn;
      console.log = (...args: any[]) => { (window as any).__capturedConsole.push({ level: 'log', args }); origLog.apply(console, args); };
      console.error = (...args: any[]) => { (window as any).__capturedConsole.push({ level: 'error', args }); origError.apply(console, args); };
      console.warn = (...args: any[]) => { (window as any).__capturedConsole.push({ level: 'warn', args }); origWarn.apply(console, args); };

      // Capture unhandled JS errors
      window.addEventListener('error', (e) => {
        (window as any).__jsError = e?.error?.stack || String(e?.error);
      });
      window.addEventListener('unhandledrejection', (e) => {
        (window as any).__jsError = e?.reason?.stack || String(e?.reason);
      });

      // Capture network errors (failed script loads)
      const origFetch = fetch;
      window.fetch = async (...args: any[]) => {
        try {
          return await origFetch(...args);
        } catch (err) {
          (window as any).__networkErrors.push({ url: args[0], error: String(err) });
          throw err;
        }
      };
    });

    await page.goto(base, { waitUntil: 'load' });
    // Wait for DOM attachment (not visibility) — CI runners need extra time for React hydration.
    try {
      await page.waitForSelector('[data-testid="chat-scroll-region"]', { state: 'attached', timeout: 30000 });
    } catch (e) {
      // Capture diagnostics before throwing
      const bodyText = await page.textContent('body') || '';
      const testIds = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid]')).map(el => el.getAttribute('data-testid'))
      );
      const consoleMessages = await page.evaluate(() => {
        return (window as any).__capturedConsole || [];
      });
      const networkErrors = await page.evaluate(() => {
        return (window as any).__networkErrors || [];
      });
      // Try to get the JS error from the page
      const jsError = await page.evaluate(() => {
        return (window as any).__jsError;
      });
      console.error('=== REACT HYDRATION DIAGNOSTICS ===');
      console.error('Body text length:', bodyText.length);
      console.error('Body HTML snippet:', bodyText.slice(0, 500));
      console.error('Test IDs found:', testIds);
      console.error('Console messages:', JSON.stringify(consoleMessages.slice(-10), null, 2));
      console.error('Network errors:', JSON.stringify(networkErrors.slice(-5), null, 2));
      console.error('JS Error:', jsError);
      console.error('=== END DIAGNOSTICS ===');

      throw new Error(
        `[data-testid="chat-scroll-region"] not attached after 30s. Body: ${bodyText.length} chars, testIds: [${testIds.join(', ')}]. See logs for diagnostics.`
      );
    }
    if (await page.locator('.aira-adaptive-mode-toggle').count()) {
      throw new Error('Duplicate header mode selector must not appear in Workspace V3');
    }
    if (await page.locator('.aira-composer [aria-label="Execution Mode"] button').count() !== 2) {
      throw new Error('Both Chat and Agent controls must remain available in the composer');
    }
    if (await page.locator('[data-testid="aira-v3-header-context"]').count() !== 1) {
      throw new Error('Conversation context must replace the duplicate header switch');
    }
    if (await page.locator('[data-testid="model-selector-button"]').count() !== 1 ||
        await page.locator('.aira-v3-composer-trailing [data-testid="model-selector-button"]').count() !== 1) {
      throw new Error('Workspace V3 must have one model selector within the composer toolbar');
    }
    const welcomeStyle = page.locator('.aira-v3-intro-style-trigger');
    if (await welcomeStyle.count()) {
      if (await page.locator('.aira-v3-intro-tones button:visible').count() !== 0) {
        throw new Error('Welcome tone options should not compete with the main chat action by default');
      }
      await welcomeStyle.click();
      if (await page.locator('.aira-v3-intro-tones button:visible').count() !== 4) {
        throw new Error('All four welcome tones must remain accessible');
      }
      await page.locator('.aira-v3-intro-tones button', { hasText: 'Friendly' }).click();
      if (!(await welcomeStyle.textContent())?.includes('Friendly')) {
        throw new Error('Selecting a welcome tone did not update the active style');
      }
      await page.locator('.aira-v3-intro-tones button', { hasText: 'Minimal' }).click();
      await welcomeStyle.click();
    }
    await page.getByRole('button', { name: 'Use light theme' }).click();
    await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
    const lightSidebarBackground = await page.locator('.aira-sidebar-shell').first()
      .evaluate(element => getComputedStyle(element).backgroundColor);
    for (const width of widths) {
      await page.setViewportSize({ width, height: width <= 430 ? 740 : 900 });
      await page.waitForTimeout(200);
      const geometry = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        composer: document.querySelector('.aira-composer')?.getBoundingClientRect().toJSON(),
        feed: document.querySelector('[data-testid="chat-scroll-region"]')?.getBoundingClientRect().toJSON(),
        mark: document.querySelector('.aira-v3-intro-mark')?.getBoundingClientRect().toJSON(),
        tones: document.querySelector('.aira-v3-intro-tones')?.getBoundingClientRect().toJSON(),
      }));
      if (!geometry.composer || !geometry.feed) throw new Error(`Composer/feed absent at ${width}px`);
      if (geometry.overflow > 2) throw new Error(`Horizontal overflow ${geometry.overflow}px at ${width}px`);
      if (geometry.composer.width > width + 1 || geometry.composer.x < -1) throw new Error(`Composer clipped at ${width}px`);
      if (width <= 639) {
        const cardHeight = await page.locator('.aira-composer-card').evaluate(el => el.getBoundingClientRect().height);
        if (cardHeight > 145) throw new Error(`Empty mobile composer exceeds 145px at ${width}px: ${cardHeight}px`);
      }
      if (width <= 359) {
        const textarea = await page.locator('textarea[aria-label="Message Aira"]').evaluate(element => {
          const input = element as HTMLTextAreaElement;
          return { clientHeight: input.clientHeight, scrollHeight: input.scrollHeight };
        });
        if (textarea.scrollHeight > textarea.clientHeight + 2) {
          throw new Error(`Composer placeholder is vertically clipped at ${width}px: ${JSON.stringify(textarea)}`);
        }
      }
      if (width <= 359 && geometry.mark && geometry.tones) {
        if (geometry.mark.top < geometry.feed.top - 1 || geometry.tones.bottom > geometry.feed.bottom + 1) {
          throw new Error(`Intro mark or tone selector clipped at ${width}px: ${JSON.stringify(geometry)}`);
        }
      }
      const controls = await page.locator('.aira-composer button:visible').evaluateAll(elements =>
        elements.map(element => {
          const rect = element.getBoundingClientRect();
          return { label: element.getAttribute('aria-label') || element.textContent?.trim() || 'button', w: rect.width, h: rect.height };
        }));
      const invalid = controls.filter(control => control.w < 39.5 || control.h < 39.5);
      if (invalid.length) throw new Error(`Composer touch targets below 40px at ${width}px: ${JSON.stringify(invalid)}`);
      await page.screenshot({ path: `artifacts/workspace-v3-ui/${width}-light.png`, fullPage: true });
    }
    // Mobile navigation is modal while open; keyboard focus must never leak
    // into the composer and should return to the button that opened it.
    await page.setViewportSize({ width: 390, height: 740 });
    // Model menu must remain usable when the composer is pinned to the bottom.
    await page.locator('[data-testid="model-selector-button"]').click();
    const modelMenu = page.locator('[data-testid="model-menu"]');
    await modelMenu.waitFor({ state: 'visible' });
    // Wait for Framer Motion spring animation to settle before measuring geometry
    await page.waitForFunction(() => {
      const menu = document.querySelector('[data-testid="model-menu"]');
      if (!menu) return false;
      const rect = menu.getBoundingClientRect();
      return rect.bottom <= window.innerHeight + 2 && rect.height > 0;
    }, { timeout: 5000 });
    const modelMenuGeometry = await modelMenu.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const view = window.visualViewport;
      return {
        top: rect.top, bottom: rect.bottom, height: rect.height,
        viewportTop: view?.offsetTop || 0,
        viewportBottom: (view?.offsetTop || 0) + (view?.height || window.innerHeight),
      };
    });
    if (modelMenuGeometry.top < modelMenuGeometry.viewportTop - 2 ||
        modelMenuGeometry.bottom > modelMenuGeometry.viewportBottom + 2 ||
        modelMenuGeometry.height < 160) {
      throw new Error('Composer model picker is clipped or too short on mobile: ' + JSON.stringify(modelMenuGeometry));
    }
    await page.keyboard.press('Escape');
    await modelMenu.waitFor({ state: 'hidden' });

    const closeSidebar = page.getByRole('button', { name: 'Close sidebar navigation' });
    if (await closeSidebar.isVisible().catch(() => false)) await closeSidebar.click();
    const openSidebar = page.getByRole('button', { name: 'Open sidebar navigation' });
    await openSidebar.click();
    const mobileDrawer = page.getByRole('dialog', { name: 'Workspace navigation' });
    await mobileDrawer.waitFor({ state: 'visible' });
    if (await mobileDrawer.getAttribute('aria-modal') !== 'true') {
      throw new Error('Mobile navigation must advertise aria-modal=true');
    }
    await closeSidebar.focus();
    await page.keyboard.press('Shift+Tab');
    const focusStayedInside = await page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="sidebar-drawer"]');
      return Boolean(dialog?.contains(document.activeElement));
    });
    if (!focusStayedInside) throw new Error('Shift+Tab escaped mobile navigation');
    await page.keyboard.press('Escape');
    // CI runners are slower to restore focus after Escape key dismissal.
    let escapeFocusRestored = false;
    for (let attempt = 0; attempt < 5 && !escapeFocusRestored; attempt++) {
      await page.waitForTimeout(200);
      try {
        escapeFocusRestored = await page.evaluate(() =>
          document.activeElement?.getAttribute('aria-label') === 'Open sidebar navigation'
        );
      } catch {
        // Page may still be transitioning.
      }
    }
    if (!escapeFocusRestored) throw new Error('Escape key dismiss did not restore focus to trigger button');
    if (await page.locator('[data-testid="sidebar-drawer"]').count()) {
      await page.locator('[data-testid="sidebar-drawer"]').waitFor({ state: 'hidden' });
    }
    // All three mobile dismissal paths must restore focus to the remounted
    // trigger. Checking the click paths catches a regression masked by Escape.
    await openSidebar.click();
    await closeSidebar.click();
    // Retry focus restoration after close button click (CI runners can be slow).
    let closeBtnFocusRestored = false;
    for (let attempt = 0; attempt < 5 && !closeBtnFocusRestored; attempt++) {
      await page.waitForTimeout(200);
      try {
        closeBtnFocusRestored = await page.evaluate(() =>
          document.activeElement?.getAttribute('aria-label') === 'Open sidebar navigation'
        );
      } catch {
        // Page may still be transitioning.
      }
    }
    if (!closeBtnFocusRestored) throw new Error('Close button dismiss did not restore focus to trigger button');
    await openSidebar.click();
      // Dismiss sidebar by clicking on the backdrop element directly.
      // locator.click() natively dispatches DOM pointer events — must reach the backdrop, not fall back to Escape.
      // The drawer is anchored to the left, matching its header trigger.
      // Click the exposed right edge to exercise native backdrop hit testing.
      const backdrop = page.locator('[data-testid="sidebar-backdrop"]');
      await backdrop.waitFor({ state: 'visible' });
      await page.waitForFunction(() => {
        const drawer = document.querySelector('[data-testid="sidebar-drawer"]');
        return !!drawer && Math.abs(drawer.getBoundingClientRect().left) <= 1;
      });
      const viewport = page.viewportSize();
      if (!viewport) throw new Error('Expected a browser viewport');
      await backdrop.click({ position: { x: viewport.width - 10, y: 50 } });

    // Wait for the sidebar to close (drawer opacity → 0 via Framer Motion exit animation).
    // Both drawer and backdrop unmount when isOpen=false; the drawer animates out first.
    await page.waitForFunction(() => {
      const drawer = document.querySelector('[data-testid="sidebar-drawer"]');
      if (!drawer) return true; // already unmounted
      const opacity = getComputedStyle(drawer).opacity;
      return parseFloat(opacity) <= 0.01;
    }, { timeout: 5000 });

    // Retry focus restoration after backdrop dismiss (CI runners can be slow).
    let focusRestored = false;
    for (let attempt = 0; attempt < 10 && !focusRestored; attempt++) {
      await page.waitForTimeout(200);
      try {
        focusRestored = await page.evaluate(() =>
          document.activeElement?.getAttribute('aria-label') === 'Open sidebar navigation'
        );
      } catch {
        // Page may still be transitioning.
      }
    }
    if (!focusRestored) throw new Error('Sidebar backdrop dismiss did not restore focus to trigger button');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Use dark theme' }).click();
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    // The theme tokens change synchronously, but browser-composited surface colors
    // may still be transitioning. Assert the rendered sidebar settles to a new
    // color, not just that html has the .dark class.
    await page.waitForFunction((lightColor) => {
      const sidebar = document.querySelector<HTMLElement>('.aira-sidebar-shell');
      return sidebar && getComputedStyle(sidebar).backgroundColor !== lightColor;
    }, lightSidebarBackground, { timeout: 5000 });
    const darkSidebarBackground = await page.locator('.aira-sidebar-shell').first()
      .evaluate(element => getComputedStyle(element).backgroundColor);
    const themeDiagnostics = await page.evaluate(() => {
      const root = document.documentElement;
      const side = document.querySelector<HTMLElement>('.aira-sidebar-shell');
      const outer = document.querySelector<HTMLElement>('.aira-v3-shell');
      const styles = side && getComputedStyle(side);
      return {
        htmlClass: root.className,
        dataTheme: root.dataset.theme,
        rootSurface: getComputedStyle(root).getPropertyValue('--bg-surface-secondary').trim(),
        shellSurface: outer ? getComputedStyle(outer).getPropertyValue('--bg-surface-secondary').trim() : null,
        actualSurface: styles?.backgroundColor,
        otherSurface: getComputedStyle(document.body).backgroundColor,
        selectorExists: !!side,
      };
    });
    console.log('Dark mode sidebar diagnostic', JSON.stringify({ lightSidebarBackground, darkSidebarBackground, ...themeDiagnostics }));
    if (lightSidebarBackground === darkSidebarBackground) {
      throw new Error('Desktop sidebar background did not respond to dark mode: ' + JSON.stringify({ lightSidebarBackground, darkSidebarBackground, ...themeDiagnostics }));
    }
    await page.screenshot({ path: 'artifacts/workspace-v3-ui/1440-dark.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 740 });
    await page.screenshot({ path: 'artifacts/workspace-v3-ui/390-dark.png', fullPage: true });
    console.log(`Workspace V3 responsive smoke: ${widths.length} widths, reduced-motion and dark-mode capture passed`);
    await page.close();
  } finally {
    await browser?.close();
    viteChild?.kill('SIGTERM');
    childProcess?.kill('SIGTERM');
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
