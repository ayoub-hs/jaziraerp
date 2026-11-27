import { test, expect, type Page } from '@playwright/test';
import { API, auth, login } from './helpers.js';

const PRODUCT = 'Eau de Javel Désinfectante Concentrée';

function formatTND(value: number): string {
  return `${(Math.round(Number(value) * 1000) / 1000).toFixed(3)} DT`;
}

async function addProduct(page: Page) {
  await page.getByPlaceholder(/Rechercher/).fill(PRODUCT);
  const card = page.getByTestId('pos-product-card').filter({ hasText: PRODUCT }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
}

async function nextSale(page: Page) {
  await page.getByRole('dialog', { name: /Vente enregistrée/ })
    .getByRole('button', { name: 'Vente suivante' }).click();
}

test.describe('Cashier day — money text, tenders and blind close', () => {
  test('cash and card sales reconcile to the DB and the blind Z', async ({ page, request }) => {
    const consoleErrors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => consoleErrors.push(String(error)));
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Day ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 100 }
    });
    expect(openRes.ok()).toBeTruthy();
    const session = await openRes.json();

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: new RegExp(session.session_number) }).click();
    const register = page.getByRole('dialog', { name: /Caisse & clôture/ });
    await expect(register).toBeVisible();
    // Blind count: expected drawer must not be visible before the count.
    await expect(register.getByText('Attendu', { exact: true })).toHaveCount(0);
    await register.getByRole('button', { name: 'Fermer', exact: true }).last().click();

    // Cash sale, tendered 100.
    await addProduct(page);
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    const receiptText = await receipt.innerText();
    const receiptNumber = receiptText.match(/REC-[A-Z0-9-]*\d{8}-\d{4,6}/)?.[0];
    expect(receiptNumber).toBeTruthy();

    const salesRes = await request.get(`${API}/sales?search=${encodeURIComponent(receiptNumber!)}`, {
      headers: auth(token)
    });
    expect(salesRes.ok()).toBeTruthy();
    const cashSale = (await salesRes.json())[0];
    expect(cashSale).toBeTruthy();
    expect(receiptText).toContain(formatTND(cashSale.total_ttc));
    expect(cashSale.cash_paid).toBe(cashSale.total_ttc);
    expect(cashSale.change_given).toBeGreaterThan(0);
    await nextSale(page);

    // Card sale at the exact total (the CARD tab pre-fills it).
    await addProduct(page);
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByRole('tab', { name: 'Carte' }).click();
    await page.getByLabel('Référence carte').fill('E2E-DAY-CARD');
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    await expect(page.getByRole('dialog', { name: /Vente enregistrée/ })).toBeVisible({ timeout: 15000 });
    const allSales = await (await request.get(`${API}/sales?session_id=${session.id}`, { headers: auth(token) })).json();
    expect(allSales.length).toBeGreaterThanOrEqual(2);
    const card = allSales.find((sale: any) => sale.card_paid > 0);
    expect(card).toBeTruthy();
    await nextSale(page);

    // Expected drawer = opening 100 + cash applied on the cash sale.
    const expected = Math.round((100 + Number(cashSale.cash_paid)) * 1000) / 1000;
    await page.getByRole('button', { name: new RegExp(session.session_number) }).click();
    const closeDialog = page.getByRole('dialog', { name: /Caisse & clôture/ });
    await expect(closeDialog).toBeVisible();
    await expect(closeDialog.getByText('Attendu', { exact: true })).toHaveCount(0);
    await expect(closeDialog.getByText(formatTND(expected))).toHaveCount(0);

    await closeDialog.getByLabel('Espèces comptées').fill(expected.toFixed(3));
    await closeDialog.getByRole('button', { name: /Clôturer la caisse/ }).click();
    await expect(closeDialog.getByText('Session clôturée')).toBeVisible({ timeout: 15000 });
    await expect(closeDialog.getByText('Attendu', { exact: true })).toBeVisible();
    await expect(closeDialog.getByText(formatTND(expected)).first()).toBeVisible();
    await expect(closeDialog.getByText('Écart', { exact: true })).toBeVisible();
    await expect(closeDialog.getByText('0.000 DT').first()).toBeVisible();

    const closedRes = await request.get(`${API}/register/sessions/${session.id}`, { headers: auth(token) });
    const closed = await closedRes.json();
    expect(closed.status).toBe('CLOSED');
    expect(Math.round(Number(closed.expected_cash) * 1000)).toBe(Math.round(expected * 1000));
    expect(Math.round(Number(closed.difference) * 1000)).toBe(0);

    const zRes = await request.get(`${API}/register/sessions/${session.id}/report-x`, { headers: auth(token) });
    const z = await zRes.json();
    const salesTotal = allSales.reduce((sum: number, sale: any) => sum + Math.round(Number(sale.total_ttc) * 1000), 0);
    expect(Math.round(Number(z.payments.total_sales_ttc) * 1000)).toBe(salesTotal);
    const tenderTotal = ['cash_paid', 'card_paid', 'check_paid', 'traite_paid', 'transfer_paid', 'wallet_paid', 'credit_amount']
      .reduce((sum, key) => sum + Math.round(Number(z.payments[key] || 0) * 1000), 0);
    expect(tenderTotal).toBe(salesTotal);
    expect(consoleErrors).toEqual([]);
  });
});
