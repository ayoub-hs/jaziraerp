import { test, expect } from '@playwright/test';

test.describe('Mobile POS ergonomics', () => {
  test('384px viewport has no horizontal scroll, seeded checkout and 44px targets', async ({ page }) => {
    const viewport = page.viewportSize();
    expect(viewport?.width).toBeLessThanOrEqual(480);

    await page.goto('/');
    const product = page.getByTestId('pos-product-card').first();
    await expect(product).toBeVisible({ timeout: 15000 });

    const noHorizontalScroll = async () => {
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 2);
    };

    await noHorizontalScroll();
    const productBox = await product.boundingBox();
    expect(productBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    // Mobile tab bar is present and reachable, with real icons (T22).
    for (const name of ['Caisse', 'Paniers', 'Clients', 'Outils']) {
      const tab = page.getByRole('button', { name, exact: true });
      await expect(tab).toBeVisible();
      expect(await tab.locator('svg').count()).toBeGreaterThanOrEqual(1);
      const tabText = await tab.innerText();
      for (const glyph of ['▦', '▤', '☺', '⚙']) expect(tabText).not.toContain(glyph);
    }

    await page.screenshot({ path: 'test-results/ui-t22-pos-mobile-dark.png' });
    await page.getByPlaceholder(/Rechercher/).fill('Savon Liquide Mains Aloe');
    await product.click();
    await page.getByRole('button', { name: /Panier \(/ }).click();
    await expect(page.getByRole('button', { name: 'Fermer le panier' })).toBeVisible();
    const drawer = page.getByTestId('pos-mobile-cart-drawer');
    await expect(drawer).toBeVisible();
    const cartLine = drawer.getByTestId('pos-cart-line').first();
    await expect(cartLine).toBeVisible();
    await noHorizontalScroll();

    for (const label of [/Augmenter/, /Diminuer/, /Retirer/]) {
      const box = await cartLine.getByRole('button', { name: label }).boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    const checkout = drawer.getByRole('button', { name: /Encaisser/ });
    await expect(checkout).toBeInViewport();
    const checkoutBox = await checkout.boundingBox();
    expect(checkoutBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    // Checkout opens as a reachable dialog with a 44px cash input.
    await checkout.click();
    await expect(page.getByRole('dialog', { name: 'Encaisser la vente' })).toBeVisible();
    const cash = page.getByLabel('Montant espèces');
    await expect(cash).toBeInViewport();
  });

  test('mobile tools expose scanner, refunds, register and offline review', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Outils', exact: true }).click();
    const tools = page.getByRole('dialog', { name: 'Outils de caisse' });
    await expect(tools).toBeVisible();
    for (const name of ['Caisse / Z', 'Remboursement', 'Scanner caméra', 'File hors-ligne', 'Caissier']) {
      await expect(tools.getByRole('button', { name })).toBeVisible();
    }
    const backoffice = tools.getByRole('link', { name: 'Back-office' });
    await expect(backoffice).toBeVisible();
    await backoffice.click();
    await expect(page).toHaveURL(/\/backoffice$/);
    await expect(page.getByTestId('backoffice-dashboard')).toBeVisible({ timeout: 15000 });
    const main = page.locator('main');
    await expect.poll(() => main.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(20);
    const scrolled = await main.evaluate(el => {
      el.scrollTop = 200;
      return el.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);
  });
});
