import { test, expect } from '@playwright/test';

const PRODUCT = 'Eau de Javel Désinfectante Concentrée';

async function addProduct(page: import('@playwright/test').Page) {
  await page.getByPlaceholder(/Rechercher/).fill(PRODUCT);
  const card = page.getByTestId('pos-product-card').filter({ hasText: PRODUCT }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
  return page.getByTestId('pos-cart-line').first();
}

async function chooseCustomer(page: import('@playwright/test').Page, name: string) {
  await page.getByRole('button', { name: /Client passager/ }).click();
  await page.getByTestId('pos-customer-option').filter({ hasText: name }).click();
}

test.describe('POS checkout', () => {
  test('opens the keyboard shortcut help with ? and closes it', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('?');
    const dialog = page.getByRole('dialog', { name: 'Raccourcis clavier' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Encaissement rapide en espèces exactes')).toBeVisible();
    await expect(dialog.getByText('Choisir un client')).toBeVisible();

    await dialog.getByRole('button', { name: 'Fermer' }).click();
    await expect(dialog).toBeHidden();
  });

  test('adds a SKU, changes quantity, attaches a customer and completes a cash sale', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

    const cartLine = await addProduct(page);
    const productName = (await cartLine.locator('.font-bold').first().innerText()).trim();
    await page.getByRole('button', { name: `Augmenter ${productName}` }).click();
    await expect(page.getByLabel(`Quantité ${productName}`)).toHaveValue('2');

    await chooseCustomer(page, 'Mme Amel Trabelsi');
    await expect(page.getByText(/Portefeuille :/)).toBeVisible();

    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();

    const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await expect(receipt).toContainText(/REC-/);
    await receipt.getByRole('button', { name: 'Vente suivante' }).click();

    await expect(page.getByText('Panier vide')).toBeVisible();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Panier vide')).toBeVisible();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(0);
  });

  test('uses reseller pricing for a reseller customer', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

    const line = await addProduct(page);
    await chooseCustomer(page, 'Grossiste Ben Salem & Frères');

    await expect(line).toContainText('Revendeur');
    await expect(line).toContainText('4.165 DT');
  });

  test('sells a carton UoM and scans its pack barcode', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

    const search = page.getByPlaceholder(/Rechercher/);
    await search.fill('619100000001-6');
    await search.press('Enter');

    const line = page.getByTestId('pos-cart-line').first();
    await expect(line).toBeVisible();
    await expect(line).toContainText('Carton de 6 bouteilles');
    await expect(line).toContainText('13.500 DT');
    await line.getByRole('button', { name: /Modifier prix ou remise/ }).click();
    await expect(line.getByLabel(/Conditionnement/)).toHaveValue('pack-1-6');
  });
});

test('the desktop catalogue grid scrolls while the cart stays visible', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

  const scroll = page.getByTestId('pos-catalog-scroll');
  await expect.poll(() => scroll.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(40);
  const top = await scroll.evaluate(el => {
    el.scrollTop = 300;
    return el.scrollTop;
  });
  expect(top).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: /Encaisser/ })).toBeInViewport();
});

test('keeps the checkout pane visible while the catalogue scrolls independently', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
  await addProduct(page);

  const checkout = page.getByRole('button', { name: /Encaisser/ });
  await expect(checkout).toBeInViewport();
  const box = await checkout.boundingBox();
  const viewport = page.viewportSize();
  expect(box?.y ?? 0).toBeGreaterThan(0);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((viewport?.height ?? 0) + 1);

  const cart = page.getByLabel('Panier et encaissement');
  const cartBox = await cart.boundingBox();
  expect(cartBox?.height ?? 0).toBeLessThanOrEqual((viewport?.height ?? 0) + 1);
});

test('opens the receipt, invoice and delivery-note print previews after a sale', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
  await addProduct(page);
  await page.getByRole('button', { name: /^Options/ }).click();
  await page.getByRole('button', { name: 'Facture', exact: true }).click();
  await page.getByRole('button', { name: /Encaisser/ }).click();
  await page.getByLabel('Montant espèces').fill('10');
  await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
  const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
  await expect(receipt).toBeVisible({ timeout: 15000 });

  await receipt.getByRole('button', { name: 'Ticket', exact: true }).click();
  await expect(page.getByText('Ticket Thermique 58mm')).toBeVisible();
  await page.getByRole('button', { name: 'Fermer' }).last().click();

  await receipt.getByRole('button', { name: 'Facture' }).click();
  await expect(page.getByRole('heading', { name: 'Aperçu de la Facture A4' })).toBeVisible();
  await page.getByRole('button', { name: 'Fermer' }).last().click();

  await receipt.getByRole('button', { name: 'Bon livraison' }).click();
  await expect(page.getByRole('heading', { name: 'Bon de Livraison (BL)' })).toBeVisible();
  await expect(page.getByText(/Aucun BL émis/i)).toBeVisible();
  await expect(page.getByText(/BL-\d{8}-\d{4}/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Créer le bon de livraison' }).click();
  const blNumber = await page.getByText(/BL-\d{8}-\d{4}/).first().innerText();
  expect(blNumber).toMatch(/BL-\d{8}-\d{4}/);
});
