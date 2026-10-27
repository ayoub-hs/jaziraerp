import { test, expect } from '@playwright/test';

test.describe('Mobile Ergonomics, Touch Targets & Responsive Layout', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('Mobile viewport (384px) has no document-level horizontal scroll and maintains touch targets >= 44px', async ({ page }) => {
    // 1. Check viewport width
    const viewport = page.viewportSize();
    if (viewport && viewport.width <= 480) {
      // 2. Assert zero document-level horizontal scroll on initial screen
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 2);

      // 3. Switch to Mobile Register view via top mobile menu
      const menuBtn = page.getByRole('button', { name: 'Menu' });
      await expect(menuBtn).toBeVisible({ timeout: 10000 });
      await menuBtn.click();

      const caisseOption = page.locator('.animate-in button:has-text("Caisse")').first();
      await expect(caisseOption).toBeVisible();
      await caisseOption.click();

      // 4. Verify mobile bottom navigation exists
      const bottomNav = page.locator('nav.fixed.bottom-0');
      await expect(bottomNav).toBeVisible({ timeout: 10000 });

      const navButtons = bottomNav.locator('button');
      const count = await navButtons.count();
      expect(count).toBe(4);

      // 5. Assert all nav buttons satisfy >= 44px touch target
      for (let i = 0; i < count; i++) {
        const box = await navButtons.nth(i).boundingBox();
        if (box) {
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
      }

      // 6. Assert zero document-level horizontal scroll on Mobile Register
      const mobileScrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      const mobileClientWidth = await page.evaluate(() => document.documentElement.clientWidth);
      expect(mobileScrollWidth).toBeLessThanOrEqual(mobileClientWidth + 2);
    }
  });
});
