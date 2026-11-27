import { test, expect } from '@playwright/test';

const TABLET_WIDTHS = [768, 1024];

async function assertWithinViewport(page: import('@playwright/test').Page, locator: import('@playwright/test').Locator) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, 'primary action must have a layout box').not.toBeNull();
  const viewport = page.viewportSize();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual((viewport?.width || 0) + 1);
}

for (const width of TABLET_WIDTHS) {
  test.describe(`tablet ${width}px`, () => {
    test.use({ viewport: { width, height: 1024 } });

    test('POS checkout stays reachable without horizontal clipping', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
      const search = page.getByPlaceholder(/Rechercher/);
      await search.fill('619100000001');
      await search.press('Enter');

      const checkout = page.getByRole('button', { name: 'Encaisser', exact: true });
      await expect(checkout).toBeEnabled();
      await assertWithinViewport(page, checkout);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    });

    test('back-office sales actions stay visible and reachable', async ({ page }) => {
      await page.goto('/backoffice/sales');
      await expect(page.getByRole('heading', { name: /Historique des Ventes/ })).toBeVisible({ timeout: 15000 });
      const actions = page.getByRole('columnheader', { name: 'Actions' });
      await assertWithinViewport(page, actions);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

      await page.goto('/backoffice/settings');
      await expect(page.getByRole('heading', { name: /Paramètres/ })).toBeVisible({ timeout: 15000 });
      const save = page.getByRole('button', { name: /Enregistrer/ }).first();
      if (await save.count()) await assertWithinViewport(page, save);
    });
  });
}
