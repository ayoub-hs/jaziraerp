import { test, expect, type Page } from '@playwright/test';
import { API, auth, login } from './helpers.js';

async function addProduct(page: Page, name: string) {
  await page.getByPlaceholder(/Rechercher/).fill(name);
  const card = page.getByTestId('pos-product-card').filter({ hasText: name }).first();
  await expect(card).toBeVisible({ timeout: 15000 });
  await card.click();
  await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
}

async function cashSale(page: Page) {
  await page.getByRole('button', { name: /Encaisser/ }).click();
  await page.getByLabel('Montant espèces').fill('100');
  await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
  const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
  await expect(receipt).toBeVisible({ timeout: 15000 });
  const text = await receipt.innerText();
  return text.match(/REC-[A-Z0-9-]*\d{8}-\d{4,6}/)?.[0] || null;
}

test.describe('Two counters and the last unit', () => {
  test('both counters can sell the last unit; stock goes negative, is flagged and audited', async ({ browser, page, request }) => {
    const consoleErrors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => consoleErrors.push(String(error)));
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Last ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 0 }
    });
    expect(openRes.ok()).toBeTruthy();
    const session = await openRes.json();

    const productName = `Dernière unité ${Date.now()}`;
    const created = await request.post(`${API}/catalog-v2/products`, {
      headers: auth(token),
      data: {
        name: productName,
        item_type: 'SIMPLE',
        stock_role: 'GOODS',
        skus: [{ code: `SKU-LAST-${Date.now()}`, base_uom: 'pc', retail_price: 10 }]
      }
    });
    expect(created.ok()).toBeTruthy();
    const skuId = (await created.json()).skus[0].id;
    const move = await request.post(`${API}/catalog-v2/stock/move`, {
      headers: auth(token),
      data: { sku_id: skuId, qty_base: 1, unit_cost: 4, move_type: 'OPENING' }
    });
    expect(move.status()).toBe(201);

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: new RegExp(session.session_number) }).click();
    await page.getByRole('dialog', { name: /Caisse & clôture/ }).getByRole('button', { name: 'Fermer', exact: true }).last().click();
    await addProduct(page, productName);

    const secondContext = await browser.newContext({
      storageState: 'test-results/.auth/admin.json',
      viewport: { width: 1600, height: 900 }
    });
    const secondPage = await secondContext.newPage();
    await secondPage.goto('/');
    await expect(secondPage.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await secondPage.getByRole('button', { name: new RegExp(session.session_number) }).click();
    await secondPage.getByRole('dialog', { name: /Caisse & clôture/ }).getByRole('button', { name: 'Fermer', exact: true }).last().click();
    await addProduct(secondPage, productName);

    const [firstReceipt, secondReceipt] = await Promise.all([cashSale(page), cashSale(secondPage)]);
    expect(firstReceipt).toBeTruthy();
    expect(secondReceipt).toBeTruthy();
    expect(firstReceipt).not.toBe(secondReceipt);

    const salesRes = await request.get(`${API}/sales?session_id=${session.id}&limit=50`, { headers: auth(token) });
    const sales = await salesRes.json();
    expect(sales.filter((sale: any) => String(sale.receipt_number).includes(firstReceipt!)).length).toBe(1);
    expect(sales.filter((sale: any) => String(sale.receipt_number).includes(secondReceipt!)).length).toBe(1);

    const stockRes = await request.get(`${API}/catalog-v2/stock/${skuId}`, { headers: auth(token) });
    expect(Math.round(Number((await stockRes.json()).qty) * 1000)).toBe(-1000);
    const report = await request.get(`${API}/reports/negative-stock`, { headers: auth(token) });
    expect(report.ok()).toBeTruthy();
    const body = await report.json();
    const rows = Array.isArray(body) ? body : [...(body.products || []), ...(body.materials || [])];
    const row = rows.find((entry: any) => entry.id === skuId);
    expect(row).toBeTruthy();

    await secondContext.close();
    expect(consoleErrors).toEqual([]);
  });
});
