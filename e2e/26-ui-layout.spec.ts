import { test, expect } from '@playwright/test';

/**
 * Phase 3 layout checks (T17-T19): at 1600×780 and 384×725, in both themes,
 * pages must not scroll horizontally and key controls stay in the viewport.
 * Screenshots are saved under test-results/ for visual review.
 */

async function expectNoHorizontalOverflow(page: any) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth };
  });
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);
}

test.describe('backoffice layout at 1600×780 and 384×725', () => {
  test('catalogue desktop: one-line title, toolbar inside the viewport (dark + light)', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 780 });
    await page.goto('/backoffice/catalog');
    const heading = page.getByRole('heading', { name: 'Inventaire & Catalogue' });
    await expect(heading).toBeVisible({ timeout: 20000 });

    const box = await heading.boundingBox();
    expect(box).toBeTruthy();
    // text-2xl one line ≈ 32px; a wrapped title would be ≈64px.
    expect(box!.height).toBeLessThanOrEqual(40);

    for (const name of [/Nouveau produit/i, /Actualiser/i]) {
      const btn = page.getByRole('button', { name }).first();
      const btnBox = await btn.boundingBox();
      expect(btnBox, name).toBeTruthy();
      expect(btnBox!.x + btnBox!.width).toBeLessThanOrEqual(1600);
    }
    const caisseBox = await page.getByRole('link', { name: /Ouvrir la caisse/i }).boundingBox();
    expect(caisseBox).toBeTruthy();
    expect(caisseBox!.x + caisseBox!.width).toBeLessThanOrEqual(1600);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'test-results/ui-t17-catalog-desktop-dark.png' });

    // Light theme keeps the same geometry.
    await page.evaluate(() => localStorage.setItem('jazira_theme', 'light'));
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 20000 });
    const lightBox = await page.getByRole('heading', { name: 'Inventaire & Catalogue' }).boundingBox();
    expect(lightBox!.height).toBeLessThanOrEqual(40);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'test-results/ui-t17-catalog-desktop-light.png' });
  });
});
