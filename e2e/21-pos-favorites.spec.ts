import { test, expect, type Page } from '@playwright/test';
import { gotoPos } from './helpers.js';

const FAVORITE = 'Eau de Javel Désinfectante Concentrée';
const SCANNED_ONLY = 'Javel Parfumée Citron Frais';
const SCANNED_BARCODE = '619100000001';

async function clickProductCard(page: Page, name: string): Promise<void> {
  const search = page.getByPlaceholder(/Rechercher/);
  await search.fill(name);
  const card = page.getByTestId('pos-product-card').filter({ hasText: name }).first();
  await expect(card).toBeVisible();
  await card.click();
}

test.describe('POS Favoris tab', () => {
  test('fills from clicks only, survives a reload and never counts a scan', async ({ page }) => {
    await gotoPos(page);

    await clickProductCard(page, FAVORITE);
    await clickProductCard(page, FAVORITE);
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(1);

    await page.getByPlaceholder(/Rechercher/).fill('');
    await page.getByTestId('pos-favorites-tab').click();
    await expect(page.getByTestId('pos-product-card').filter({ hasText: FAVORITE })).toBeVisible();
    await expect(page.getByTestId('pos-product-card').filter({ hasText: SCANNED_ONLY })).toHaveCount(0);
    await expect(page.getByTestId('pos-frequent-row')).toHaveCount(0);

    // A hardware/keyboard scan is global but must not enter Favoris.
    await page.getByRole('tab', { name: 'Tout', exact: true }).click();
    const search = page.getByPlaceholder(/Rechercher/);
    await search.fill(SCANNED_BARCODE);
    await search.press('Enter');
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(2);

    await page.getByTestId('pos-favorites-tab').click();
    await expect(page.getByTestId('pos-product-card').filter({ hasText: FAVORITE })).toBeVisible();
    await expect(page.getByTestId('pos-product-card').filter({ hasText: SCANNED_ONLY })).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await page.getByTestId('pos-favorites-tab').click();
    await expect(page.getByTestId('pos-product-card').filter({ hasText: FAVORITE })).toBeVisible();
    await expect(page.getByTestId('pos-product-card').filter({ hasText: SCANNED_ONLY })).toHaveCount(0);
  });

  test('explains the empty state', async ({ page }) => {
    await gotoPos(page);
    await page.getByTestId('pos-favorites-tab').click();
    await expect(page.getByText(/Aucun favori pour l’instant/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Voir tout le catalogue' })).toBeVisible();
  });

  test('searches globally from any tab and clears on a category click', async ({ page }) => {
    await gotoPos(page);
    await page.getByRole('tab', { name: 'Hygiène & Soins', exact: true }).click();

    const search = page.getByPlaceholder(/Rechercher/);
    await search.fill('Javel Désinfectante');
    await expect(page.getByTestId('pos-product-card').filter({ hasText: FAVORITE })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Tout', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Recherche dans tout le catalogue')).toBeVisible();

    await page.getByRole('tab', { name: 'Détergents & Nettoyants', exact: true }).click();
    await expect(search).toHaveValue('');
    await expect(page.getByRole('tab', { name: 'Détergents & Nettoyants', exact: true })).toHaveAttribute('aria-selected', 'true');
  });
});
