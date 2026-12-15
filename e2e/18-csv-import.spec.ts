import { test, expect } from '@playwright/test';

test.describe('CSV article import', () => {
  test('validates then imports an article and refreshes the catalogue', async ({ page }) => {
    const stamp = Date.now();
    const name = `Article E2E Import ${stamp}`;
    const code = `SKU-E2E-${stamp}`;

    await page.goto('/backoffice/catalog');
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: 'Plus', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Importer CSV' }).click();
    const dialog = page.getByRole('dialog', { name: 'Importer des articles (CSV)' });
    await expect(dialog).toBeVisible();

    await dialog.locator('textarea').fill(
      ['name,item_type,sku_code,retail_price,stock_quantity', `${name},SIMPLE,${code},3.500,5`].join('\n')
    );
    await dialog.getByRole('button', { name: 'Vérifier', exact: true }).click();
    await expect(dialog.getByText('1 ligne(s) valide(s).')).toBeVisible();

    await dialog.getByLabel('Vérifier sans enregistrer').uncheck();
    await dialog.getByRole('button', { name: 'Importer', exact: true }).click();
    await expect(dialog.getByText('1 ligne(s) valide(s).')).toBeVisible();
    await dialog.getByRole('button', { name: 'Fermer' }).click();

    await page.getByPlaceholder('Produit, SKU, code-barres...').fill(name);
    const row = page.getByRole('row').filter({ hasText: name });
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row).toContainText(code);
    await expect(row).toContainText('3.500 DT');
  });

  test('shows row errors and imports nothing when a row is invalid', async ({ page }) => {
    const stamp = Date.now();
    const name = `Article E2E Refusé ${stamp}`;

    await page.goto('/backoffice/catalog');
    await page.getByRole('button', { name: 'Plus', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Importer CSV' }).click();
    const dialog = page.getByRole('dialog', { name: 'Importer des articles (CSV)' });
    await expect(dialog).toBeVisible();

    await dialog.locator('textarea').fill(`name,sku_code\n${name},`);
    await dialog.getByRole('button', { name: 'Vérifier', exact: true }).click();
    await expect(dialog.getByText(/Ligne 2/)).toBeVisible();
    await expect(dialog.getByText('Import refusé, aucune ligne enregistrée.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Fermer' }).click();

    await page.getByPlaceholder('Produit, SKU, code-barres...').fill(name);
    await expect(page.getByText(name)).toBeHidden({ timeout: 5000 });
  });
});
