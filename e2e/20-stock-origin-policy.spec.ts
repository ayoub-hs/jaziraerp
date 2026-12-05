import { test, expect } from '@playwright/test';
import { API, auth, login } from './helpers.js';

test.describe('Stock origin policy', () => {
  test('a ticket consumes stock libre first and marks the invoice remainder to invoice', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Origin ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 0 }
    });
    expect(openRes.ok(), await openRes.text()).toBeTruthy();

    const enable = await request.put(`${API}/settings/shop`, {
      headers: auth(token),
      data: { fiscal_origin_mode: 'ENABLED' }
    });
    expect(enable.ok(), await enable.text()).toBeTruthy();

    try {
      const stamp = Date.now();
      const name = `Article Facturé Seul ${stamp}`;
      const code = `SKU-E2E-FACT-${stamp}`;
      const imported = await request.post(`${API}/import/articles`, {
        headers: auth(token),
        data: {
          csv: [
            'name,sku_code,retail_price,stock_quantity,stock_origin',
            `${name},${code},3.500,5,INVOICE`
          ].join('\n')
        }
      });
      expect(imported.ok(), await imported.text()).toBeTruthy();

      await page.goto('/');
      await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });

      await page.getByPlaceholder(/Rechercher/).fill(name);
      const card = page.getByTestId('pos-product-card').filter({ hasText: name }).first();
      await expect(card).toBeVisible();
      await card.click();

      const line = page.getByTestId('pos-cart-line').first();
      await line.getByRole('button', { name: /Modifier prix ou remise/ }).click();
      await expect(line.getByTestId('stock-origin-summary')).toContainText('5.00 facturé');
      await expect(line.getByTestId('stock-origin-to-invoice')).toContainText('1.00 à facturer');
      // The per-line Libre/Facturé toggle was removed: the rule is not negotiable.
      await expect(page.getByRole('button', { name: /^Libre \(/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Facturé \(/ })).toHaveCount(0);

      await page.getByRole('button', { name: /Encaisser/ }).click();
      await page.getByLabel('Montant espèces').fill('10');
      await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
      const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
      await expect(receipt).toBeVisible({ timeout: 20000 });
      const receiptNumber = (await receipt.innerText()).match(/REC-[A-Z0-9-]*\d{8}-\d{4,6}/)?.[0];
      expect(receiptNumber).toBeTruthy();

      const rows = await request.get(`${API}/sales?search=${encodeURIComponent(receiptNumber!)}`, {
        headers: auth(token)
      });
      const sale = (await rows.json())[0];
      expect(sale).toBeTruthy();
      const detail = await request.get(`${API}/sales/${sale.id}`, { headers: auth(token) });
      const body = await detail.json();
      expect(body.items[0].invoice_qty).toBe(1);
      expect(body.items[0].libre_qty).toBe(0);
    } finally {
      await request.put(`${API}/settings/shop`, {
        headers: auth(token),
        data: { fiscal_origin_mode: 'LEGACY' }
      });
    }
  });
});
