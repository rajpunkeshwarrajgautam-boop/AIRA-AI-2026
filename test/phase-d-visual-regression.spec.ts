import { test, expect } from '@playwright/test';

// 21-viewport matrix: mobile, tablet, laptop, desktop, landscape, ultra-wide
const VIEWPORTS = [
  { name: 'mobile-320x568', width: 320, height: 568 },
  { name: 'mobile-375x667', width: 375, height: 667 },
  { name: 'mobile-390x844', width: 390, height: 844 },
  { name: 'mobile-414x896', width: 414, height: 896 },
  { name: 'mobile-430x932', width: 430, height: 932 },
  { name: 'tablet-768x1024', width: 768, height: 1024 },
  { name: 'tablet-834x1194', width: 834, height: 1194 },
  { name: 'landscape-mobile-568x320', width: 568, height: 320 },
  { name: 'landscape-mobile-667x375', width: 667, height: 375 },
  { name: 'landscape-tablet-1024x768', width: 1024, height: 768 },
  { name: 'laptop-1024x800', width: 1024, height: 800 },
  { name: 'laptop-1280x800', width: 1280, height: 800 },
  { name: 'laptop-1366x768', width: 1366, height: 768 },
  { name: 'desktop-1440x900', width: 1440, height: 900 },
  { name: 'desktop-1920x1080', width: 1920, height: 1080 },
  { name: 'desktop-2560x1440', width: 2560, height: 1440 },
  { name: 'ultra-wide-3840x2160', width: 3840, height: 2160 },
  { name: 'narrow-320x480', width: 320, height: 480 },
  { name: 'narrow-375x812', width: 375, height: 812 },
  { name: 'short-landscape-1024x460', width: 1024, height: 460 },
  { name: 'compact-375x600', width: 375, height: 600 },
];

const THEMES = ['light', 'dark'] as const;

// Diff threshold: max 2% differing pixels (false-positive rate <5%)
const MAX_DIFF_PIXEL_RATIO = 0.02;

for (const vp of VIEWPORTS) {
  for (const theme of THEMES) {
    test(`visual regression ${vp.name} @ ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      await page.goto('/');
      await page.evaluate((t: string) => {
        if (t === 'dark') {
          document.documentElement.classList.add('dark');
        } else {
          document.documentElement.classList.remove('dark');
        }
      }, theme);

      // Wait for app hydration
      await page.waitForTimeout(2000);

      // Compare against Phase A baseline snapshot; fail if pixel diff exceeds threshold
      await expect(page).toHaveScreenshot(`${vp.name}-${theme}.png`, {
        maxDiffPixelRatio: MAX_DIFF_PIXEL_RATIO,
        fullPage: true,
      });
    });
  }
}
