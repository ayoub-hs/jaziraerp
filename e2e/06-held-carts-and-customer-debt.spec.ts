import { test, expect, Page } from '@playwright/test';

async function handleCashierAuthIfPresent(page: Page) {
  const cashierModal = page.locator('text=Sélectionner un caissier');
  if (await cashierModal.isVisible({ timeout: 2000 }).catch(() => false)) {
    const firstCashierCard = page.locator('button:has-text("Actif"), button:has-text("Nouveau"), button:has-text("Admin")').first();
    if (await firstCashierCard.isVisible()) {
      await firstCashierCard.click();
      const pinSetup = page.locator('text=Créer votre code PIN');
      const pinEnter = page.locator('text=Entrez votre code PIN');
      if (await pinSetup.isVisible({ timeout: 1500 }).catch(() => false)) {
        for (const digit of ['1', '2', '3', '4']) {
          await page.locator(`button[aria-label="Chiffre ${digit}"]`).click();
        }
        await page.locator('button:has-text("Enregistrer le code PIN")').click();
      } else if (await pinEnter.isVisible({ timeout: 1500 }).catch(() => false)) {
        for (const digit of ['1', '2', '3', '4']) {
          await page.locator(`button[aria-label="Chiffre ${digit}"]`).click();
        }
      }
    }
  }
}

async function addFirstProductToCart(page: Page) {
  const searchInput = page.locator('input[placeholder*="Rechercher"], #product-search').first();
  await expect(searchInput).toBeVisible();
  await searchInput.fill('Javel');
  await page.waitForTimeout(400);

  const productCard = page.locator('.product-card').first();
  await expect(productCard).toBeVisible({ timeout: 10000 });
  await productCard.click();

  const sizeModal = page.locator('.fixed.inset-0').filter({ hasText: 'Choisir le format' });
  if (await sizeModal.isVisible({ timeout: 3000 }).catch(() => false)) {
    const formatCard = sizeModal.locator('.cursor-pointer').first();
    await expect(formatCard).toBeVisible();
    await formatCard.click();
  }

  const cartRow = page.locator('.cart-row').first();
  await expect(cartRow).toBeVisible({ timeout: 10000 });
}

test.describe('POS - Cart Hold & Customer Account Workflow', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await handleCashierAuthIfPresent(page);
    await expect(page.locator('h1:has-text("Mon Entreprise")')).toBeVisible({ timeout: 10000 });
  });

  test('holds active cart, displays badge, and restores cart from modal', async ({ page }) => {
    // 1. Add product to cart
    await addFirstProductToCart(page);

    // 2. Click Hold button ("En attente")
    const holdButton = page.locator('button[aria-label="En attente"]');
    await expect(holdButton).toBeVisible();
    await holdButton.click();

    // 3. Verify cart is reset (shows "Le ticket est vide")
    await expect(page.locator('.cart-row')).toHaveCount(0);
    await expect(page.locator('text=Le ticket est vide')).toBeVisible();

    // 4. Verify held carts button displays "Paniers ("
    const heldCartsBtn = page.locator('button[title="Paniers en attente"]');
    await expect(heldCartsBtn).toBeVisible();
    await expect(heldCartsBtn).toContainText('Paniers (');

    // 5. Open Held Carts Modal
    await heldCartsBtn.click();
    const modalHeading = page.locator('h2:has-text("Paniers en attente")');
    await expect(modalHeading).toBeVisible({ timeout: 5000 });

    // 6. Restore the cart via "Reprendre ce panier"
    const resumeButton = page.locator('button:has-text("Reprendre ce panier")').first();
    await expect(resumeButton).toBeVisible();
    await resumeButton.click();

    // 7. Verify modal closed and item is restored in the active cart
    await expect(modalHeading).not.toBeVisible({ timeout: 5000 });
    await expect(page.locator('.cart-row').first()).toBeVisible({ timeout: 5000 });
  });

  test('selects a customer account and verifies customer details in checkout', async ({ page }) => {
    // 1. Add a product to cart first
    await addFirstProductToCart(page);

    // 2. Open Customer Dropdown
    const customerInput = page.locator('input[placeholder*="Rechercher client"]');
    await expect(customerInput).toBeVisible();
    await customerInput.click();

    // 3. Select a seeded customer (e.g. searching "Mohamed" or clicking first customer item)
    await customerInput.fill('Mohamed');
    await page.waitForTimeout(300);

    const customerCard = page.locator('.divide-y > div.cursor-pointer:has-text("Mohamed")').first();
    if (await customerCard.isVisible({ timeout: 3000 }).catch(() => false)) {
      await customerCard.click();

      // Verify customer banner is rendered
      const unselectButton = page.locator('button[title="Désélectionner le client"]');
      await expect(unselectButton).toBeVisible();
      await expect(page.locator('span:has-text("Mohamed")').first()).toBeVisible();

      // 4. Open the full checkout form and verify customer details
      const fullCheckoutBtn = page.getByRole('button', { name: /Paiement détaillé/i }).first();
      await expect(fullCheckoutBtn).toBeVisible();
      await fullCheckoutBtn.click();

      const checkoutModal = page.locator('.fixed.inset-0').filter({ hasText: 'Encaisser la Vente' });
      await expect(checkoutModal).toBeVisible({ timeout: 5000 });
      await expect(checkoutModal.getByText(/Mohamed/).first()).toBeVisible();

      const closeBtn = checkoutModal.locator('button[aria-label="Fermer"]').first();
      if (await closeBtn.isVisible()) {
        await closeBtn.click();
      }
    }
  });

  test('keeps the active cart across a view switch and a page reload', async ({ page }) => {
    await addFirstProductToCart(page);
    await expect(page.locator('.cart-row')).toHaveCount(1);
    const productName = (await page.locator('.cart-row').first().innerText()).trim();

    // Switch to the back-office and back: the cart is a draft owned by the
    // POS workspace, so it must be restored untouched.
    await page.getByRole('button', { name: /^Back-office$/i }).click();
    await expect(page.getByText('Back-Office ERP')).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Caisse', exact: true }).click();
    await expect(page.locator('.cart-row')).toHaveCount(1, { timeout: 10000 });
    expect((await page.locator('.cart-row').first().innerText()).trim()).toBe(productName);

    // A reload must restore the same draft for the same register session.
    page.on('dialog', dialog => dialog.accept());
    await page.reload();
    await expect(page.locator('.cart-row').first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.cart-row')).toHaveCount(1);
    expect((await page.locator('.cart-row').first().innerText()).trim()).toBe(productName);
  });
});
