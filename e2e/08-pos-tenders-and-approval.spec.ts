import { test, expect, type Page } from '@playwright/test';
import { API, auth, login, gotoPos } from './helpers.js';

const PRODUCT = 'Eau de Javel Désinfectante Concentrée';

async function addProduct(page: Page) {
  await page.getByPlaceholder(/Rechercher/).fill(PRODUCT);
  const card = page.getByTestId('pos-product-card').filter({ hasText: PRODUCT }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
}

async function chooseCustomer(page: Page, name: string) {
  await page.getByRole('button', { name: /Client passager/ }).click();
  await page.getByTestId('pos-customer-option').filter({ hasText: name }).click();
}

async function selectKeypadMode(page: Page, mode: 'Prix' | 'Remise' | 'Quantité') {
  await page.getByRole('group', { name: 'Mode du pavé numérique' }).getByRole('button', { name: mode }).click();
}

async function openCheckout(page: Page) {
  await page.getByRole('button', { name: /Encaisser/ }).click();
  await expect(page.getByRole('dialog', { name: 'Encaisser la vente' })).toBeVisible();
}

async function confirm(page: Page) {
  await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
  const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
  await expect(receipt).toBeVisible({ timeout: 15000 });
  return receipt;
}

test.describe('POS tenders, discounts and approval', () => {
  test.beforeEach(async ({ page }) => {
    await gotoPos(page);
  });

  test('records a card payment with a reference', async ({ page }) => {
    await addProduct(page);
    await openCheckout(page);
    await page.getByRole('tab', { name: 'Carte' }).click();
    await page.getByLabel('Référence carte').fill('TPE-4242');
    const receipt = await confirm(page);
    await expect(receipt).toContainText('5.800 DT');
  });

  test('records a cheque with number, bank and customer', async ({ page }) => {
    await addProduct(page);
    await chooseCustomer(page, 'Mme Amel Trabelsi');
    await openCheckout(page);
    await page.getByRole('tab', { name: 'Chèque' }).click();
    await page.getByLabel('Numéro de chèque').fill(`CHQ-E2E-${Date.now()}`);
    await page.getByLabel('Banque du chèque').selectOption('BIAT');
    await expect(page.getByLabel('Échéance du chèque')).toBeVisible();
    const receipt = await confirm(page);
    await expect(receipt).toContainText('5.800 DT');
  });

  test('records a traite with number, bank and due date', async ({ page }) => {
    await addProduct(page);
    await chooseCustomer(page, 'Grossiste Ben Salem & Frères');
    await openCheckout(page);
    await page.getByRole('tab', { name: 'Traite' }).click();
    await page.getByLabel('Numéro de traite').fill(`TRT-E2E-${Date.now()}`);
    await page.getByLabel('Banque de la traite').selectOption('BNA');
    await expect(page.getByLabel('Échéance de la traite')).toBeVisible();
    const receipt = await confirm(page);
    await expect(receipt).toContainText('DT');
  });

  test('records a bank transfer with a reference', async ({ page }) => {
    await addProduct(page);
    await openCheckout(page);
    await page.getByRole('tab', { name: 'Virement' }).click();
    await page.getByLabel('Référence virement').fill(`VIR-E2E-${Date.now()}`);
    await page.getByLabel('Banque du virement').selectOption('STB');
    const receipt = await confirm(page);
    await expect(receipt).toContainText('5.800 DT');
  });

  test('splits a sale between wallet and cash', async ({ page }) => {
    await addProduct(page);
    await chooseCustomer(page, 'Mme Amel Trabelsi');
    await openCheckout(page);
    await page.getByRole('tab', { name: 'Mixte' }).click();
    await page.getByLabel('Montant portefeuille').fill('2');
    await page.getByLabel('Montant espèces').fill('3.8');
    const receipt = await confirm(page);
    await expect(receipt).toContainText('5.800 DT');
  });

  test('records a customer credit sale and exposes the debt ticket', async ({ page }) => {
    await addProduct(page);
    await chooseCustomer(page, 'Grossiste Ben Salem & Frères');
    await openCheckout(page);
    await page.getByLabel('Montant espèces').fill('0');
    await page.getByLabel('Montant crédit').fill('5.8');
    await page.getByRole('button', { name: 'Tout à crédit' }).click();
    const receipt = await confirm(page);
    await expect(receipt).toContainText(/TKT-/);
  });

  test('applies a line price override, line discount and global discount', async ({ page }) => {
    await addProduct(page);
    const line = page.getByTestId('pos-cart-line').first();
    await line.getByTestId('pos-cart-line-summary').click();
    await selectKeypadMode(page, 'Prix');
    await page.getByRole('button', { name: /^5$/ }).click();
    await page.getByRole('button', { name: 'Valider le prix' }).click();
    await line.getByTestId('pos-cart-line-summary').click();
    await selectKeypadMode(page, 'Remise');
    await page.getByRole('button', { name: /^0$/ }).click();
    await page.getByRole('button', { name: /^\.$/ }).click();
    await page.getByRole('button', { name: /^5$/ }).click();
    await page.getByRole('button', { name: 'Valider la remise' }).click();
    await page.getByTestId('pos-global-discount').click();
    await page.getByLabel('Remise globale').fill('0.2');
    await page.getByRole('button', { name: 'Valider', exact: true }).click();
    await openCheckout(page);
    await page.getByLabel('Montant espèces').fill('4.3');
    const receipt = await confirm(page);
    await expect(receipt).toContainText('4.300 DT');
  });

  test('applies a server-priced coupon and freezes it on the sale', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const code = `E2E${Date.now().toString().slice(-8)}`;
    const created = await request.post(`${API}/promotions`, {
      headers: auth(token),
      data: { code, name: 'E2E coupon', type: 'PERCENT', value: 10, max_uses: 1 }
    });
    expect(created.ok()).toBeTruthy();

    await addProduct(page);
    await page.getByTestId('pos-global-discount').click();
    await page.getByRole('button', { name: 'Code promo' }).click();
    await page.getByRole('textbox', { name: 'Code promotionnel' }).fill(code);
    await page.getByRole('button', { name: 'Appliquer' }).click();
    await expect(page.getByTestId('pos-applied-coupon')).toContainText(code);

    await openCheckout(page);
    await page.getByLabel('Montant espèces').fill('5.22');
    const receipt = await confirm(page);
    await expect(receipt).toContainText('5.220 DT');
  });

  test('redeems loyalty points as a commercial discount', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const settings = await request.put(`${API}/settings`, {
      headers: auth(token),
      data: {
        loyalty_enabled: '1',
        loyalty_earn_rate: '1',
        loyalty_point_value: '0.010',
        loyalty_min_redeem_points: '100',
        loyalty_max_redeem_percent: '50'
      }
    });
    expect(settings.ok()).toBeTruthy();
    const grant = await request.post(`${API}/loyalty/adjust`, {
      headers: auth(token),
      data: { customer_id: 'cust-2', points: 1000, reason: 'E2E fidélité' }
    });
    expect(grant.ok(), await grant.text()).toBeTruthy();

    try {
      await addProduct(page);
      await chooseCustomer(page, 'Mme Amel Trabelsi');
      await page.getByTestId('pos-open-loyalty').click();
      const dialog = page.getByRole('dialog', { name: 'Points de fidélité' });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel('Points à utiliser').fill('200');
      await dialog.getByRole('button', { name: /Utiliser 200 point/ }).click();

      await openCheckout(page);
      await page.getByLabel('Montant espèces').fill('3.8');
      const receipt = await confirm(page);
      await expect(receipt).toContainText('3.800 DT');
    } finally {
      await request.put(`${API}/settings`, {
        headers: auth(token),
        data: { loyalty_enabled: '0' }
      });
    }
  });

  test('requires administrator approval for a cashier price override and retries after approval', async ({ request, page }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const setRes = await request.put(`${API}/settings`, {
      headers: auth(token),
      data: { pos_price_approval_enabled: '1' }
    });
    expect(setRes.ok()).toBeTruthy();

    try {
      await page.goto('/');
      await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
      // Switch the POS to the non-admin cashier.
      await page.getByRole('button', { name: /Changer de caissier/ }).click();
      const cashierDialog = page.getByRole('dialog', { name: 'Caissier' });
      await cashierDialog.getByLabel('Caissier', { exact: true }).selectOption('cashier-1');
      await cashierDialog.getByLabel('PIN caissier').fill('1234');
      await cashierDialog.getByRole('button', { name: /Ouvrir la session caissier/ }).click();
      await expect(page.getByRole('banner').getByText('Caissier Principal')).toBeVisible();

      const identityBefore = await page.evaluate(() => ({
        token: localStorage.getItem('aljazira_admin_token'),
        session: JSON.parse(localStorage.getItem('aljazira_admin_session') || 'null')
      }));

      await addProduct(page);
      const line = page.getByTestId('pos-cart-line').first();
      await line.getByTestId('pos-cart-line-summary').click();
      await selectKeypadMode(page, 'Prix');
      await page.getByRole('button', { name: /^5$/ }).click();
      await page.getByRole('button', { name: 'Valider le prix' }).click();

      await openCheckout(page);
      await page.getByLabel('Montant espèces').fill('5');
      await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
      await expect(page.getByText('Approbation responsable ou administrateur requise')).toBeVisible();
      await page.getByLabel('PIN responsable ou administrateur').fill('0000');
      await page.getByRole('button', { name: 'Approuver et encaisser' }).click();
      const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
      await expect(receipt).toBeVisible({ timeout: 15000 });
      await expect(receipt).toContainText('5.000 DT');

      const identityAfter = await page.evaluate(() => ({
        token: localStorage.getItem('aljazira_admin_token'),
        session: JSON.parse(localStorage.getItem('aljazira_admin_session') || 'null')
      }));
      expect(identityAfter.token).toBe(identityBefore.token);
      expect(identityAfter.session.role).toBe('CASHIER');
      expect(identityAfter.session.cashier_id).toBe(identityBefore.session.cashier_id);

      const receiptNumber = (await receipt.innerText()).match(/REC-[A-Z0-9]+-\d{8}-\d{4,6}/)?.[0];
      expect(receiptNumber).toBeTruthy();
      const salesRes = await request.get(`${API}/sales?search=${encodeURIComponent(receiptNumber!)}`, {
        headers: auth(token)
      });
      expect(salesRes.ok()).toBeTruthy();
      const sale = (await salesRes.json()).find((row: any) => row.receipt_number === receiptNumber);
      expect(sale?.cashier_id).toBe('cashier-1');
      expect(sale?.approved_by).toBe('Administrateur');
      expect(sale?.approval_id).toBeTruthy();
    } finally {
      await request.put(`${API}/settings`, {
        headers: auth(token),
        data: { pos_price_approval_enabled: '0' }
      });
    }
  });
});

test.describe('POS speed and attribution', () => {
  test('fast-cash completes an exact-cash sale without opening the tender modal', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await addProduct(page);
    await page.getByRole('button', { name: /Encaissement rapide/ }).click();
    const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await expect(receipt).toContainText('5.800 DT');
  });

  test('attributes a sale to the cashier who opened the device session', async ({ request, page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: /Changer de caissier/ }).click();
    const cashierDialog = page.getByRole('dialog', { name: 'Caissier' });
    await cashierDialog.getByLabel('Caissier', { exact: true }).selectOption('cashier-1');
    await cashierDialog.getByLabel('PIN caissier').fill('1234');
    await cashierDialog.getByRole('button', { name: /Ouvrir la session caissier/ }).click();
    await expect(page.getByRole('banner').getByText('Caissier Principal')).toBeVisible();

    await addProduct(page);
    await page.getByRole('button', { name: /Encaissement rapide/ }).click();
    const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    const receiptNumber = (await receipt.innerText()).match(/REC-[A-Z0-9]+-\d{8}-\d{4,6}/)?.[0];
    expect(receiptNumber).toBeTruthy();

    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const salesRes = await request.get(`${API}/sales?search=${encodeURIComponent(receiptNumber!)}`, {
      headers: auth(token)
    });
    expect(salesRes.ok()).toBeTruthy();
    const sale = (await salesRes.json()).find((row: any) => row.receipt_number === receiptNumber);
    expect(sale?.cashier_id).toBe('cashier-1');
    expect(sale?.cashier_name).toBe('Caissier Principal');
  });
});
