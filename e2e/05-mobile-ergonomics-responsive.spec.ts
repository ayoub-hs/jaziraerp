import { test, expect } from '@playwright/test';

test.describe('Mobile PosV2 ergonomics', () => {
  test('384px viewport has no horizontal scroll and keeps touch targets at least 44px', async ({ page }) => {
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

    await product.click();
    await page.getByRole('button', { name: /Panier \(/ }).click();
    await expect(page.getByRole('button', { name: 'Fermer le panier' })).toBeVisible();
    const cartLine = page.getByTestId('pos-cart-line').first();
    await expect(cartLine).toBeVisible();
    await noHorizontalScroll();

    for (const label of [/Augmenter/, /Diminuer/, /Retirer/]) {
      const box = await cartLine.getByRole('button', { name: label }).boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    const checkout = page.getByRole('button', { name: 'Encaisser' });
    await expect(checkout).toBeInViewport();
    const checkoutBox = await checkout.boundingBox();
    expect(checkoutBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  });
});
