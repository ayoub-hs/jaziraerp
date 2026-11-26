import { test, expect } from '@playwright/test';

test.describe('PosV2 checkout', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
  });

  test('adds a SKU, changes quantity, attaches a customer and completes a cash sale', async ({ page }) => {
    const search = page.getByPlaceholder('Rechercher...');
    await search.fill('Javel');
    const product = page.getByTestId('pos-product-card').first();
    await expect(product).toBeVisible();
    await product.click();

    const cartLine = page.getByTestId('pos-cart-line').first();
    await expect(cartLine).toBeVisible();
    const productName = (await cartLine.locator('.font-bold').first().innerText()).trim();

    await cartLine.getByRole('button', { name: `Augmenter ${productName}` }).click();
    await expect(cartLine).toContainText('2');

    await page.getByLabel('Client').selectOption({ label: 'Mme Amel Trabelsi' });
    await expect(page.getByLabel('Portefeuille')).toBeVisible();

    await page.getByLabel('Espèces').fill('100');
    await page.getByRole('button', { name: 'Encaisser' }).click();

    const receipt = page.getByTestId('pos-receipt');
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await expect(receipt).toContainText(/REC-/);
    await expect(receipt.getByText('Vente enregistrée', { exact: true })).toBeVisible();
    await receipt.getByRole('button', { name: 'Fermer' }).click();

    await expect(page.getByText('Panier vide')).toBeVisible();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Panier vide')).toBeVisible();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(0);
  });
});
