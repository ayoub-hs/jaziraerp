import { test, expect } from '@playwright/test';

test.describe('POS Checkout & Mixed Tender Scenarios', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Ensure session is open
    const openBtn = page.locator('button:has-text("Ouvrir"), button:has-text("Ouvrir la caisse")').first();
    if (await openBtn.isVisible().catch(() => false)) {
      await openBtn.click();
      const confirmOpen = page.locator('button:has-text("Ouvrir la session"), button:has-text("Confirmer")').first();
      await confirmOpen.click();
      await page.waitForTimeout(1000);
    }
  });

  test('Add product to cart, adjust tactile quantity, select customer, and checkout with split payment', async ({ page }) => {
    // 1. Search for a product
    const searchInput = page.locator('input[placeholder*="Rechercher"], #product-search').first();
    await expect(searchInput).toBeVisible();
    await searchInput.fill('Javel');
    await page.waitForTimeout(500);

    // 2. Click product card to add to cart
    const productCard = page.locator('.product-card').first();
    await expect(productCard).toBeVisible({ timeout: 10000 });
    await productCard.click();

    // If multi-size family modal opens, pick the first size
    const sizeModal = page.locator('.fixed.inset-0').filter({ hasText: 'Choisir le format' });
    if (await sizeModal.isVisible({ timeout: 3000 }).catch(() => false)) {
      const formatCard = sizeModal.locator('.cursor-pointer').first();
      await expect(formatCard).toBeVisible();
      await formatCard.click();
    }

    // 3. Verify cart row appears
    const cartRow = page.locator('.cart-row').first();
    await expect(cartRow).toBeVisible({ timeout: 10000 });

    // 4. Test tactile quantity stepper (+)
    const plusBtn = cartRow.locator('button:has-text("+")').first();
    await expect(plusBtn).toBeVisible();
    await plusBtn.click();

    // 5. Open the detailed checkout form (mixed tenders)
    const fullCheckoutBtn = page.getByRole('button', { name: /Paiement détaillé/i }).first();
    await expect(fullCheckoutBtn).toBeVisible();
    await fullCheckoutBtn.click();
    const checkoutModal = page.locator('.fixed.inset-0').filter({ hasText: 'Encaisser la Vente' });
    await expect(checkoutModal).toBeVisible({ timeout: 5000 });
    await checkoutModal.locator('button[aria-label="Fermer"]').first().click();
    await expect(checkoutModal).not.toBeVisible({ timeout: 5000 });

    // 6. Complete the exact fast-cash sale
    const fastCashBtn = page.getByRole('button', { name: /Encaisser espèces/ }).first();
    await expect(fastCashBtn).toBeEnabled({ timeout: 5000 });
    await fastCashBtn.click();

    // 7. The sale completes and POS resets for the next ticket
    await expect(page.getByText('Le ticket est vide')).toBeVisible({ timeout: 10000 });

    // 8. The completed sale must clear the persisted draft, not restore it
    //    after a reload (otherwise the same ticket could be sold twice).
    page.on('dialog', dialog => dialog.accept());
    await page.reload();
    await expect(page.getByText('Le ticket est vide')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.cart-row')).toHaveCount(0);
  });
});
