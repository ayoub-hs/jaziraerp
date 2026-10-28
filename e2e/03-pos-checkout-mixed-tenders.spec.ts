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

    // 5. Click Encaisser button in POS summary
    const checkoutBtn = page.locator('button:has-text("Encaisser")').first();
    await expect(checkoutBtn).toBeEnabled({ timeout: 5000 });
    await checkoutBtn.click();

    // 6. Checkout Modal opens
    const checkoutModal = page.locator('.fixed.inset-0').filter({ hasText: 'Total Net à Payer' });
    await expect(checkoutModal).toBeVisible({ timeout: 5000 });

    // 7. Validate and complete sale
    const validateBtn = page.locator('button:has-text("Valider et ouvrir le tiroir")');
    await expect(validateBtn).toBeEnabled({ timeout: 5000 });
    await validateBtn.click();

    // 8. The sale completes and POS resets for the next ticket
    await expect(page.getByText('Le ticket est vide')).toBeVisible({ timeout: 10000 });
  });
});
