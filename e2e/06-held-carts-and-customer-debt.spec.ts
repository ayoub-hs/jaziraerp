import { test, expect } from '@playwright/test';
import {
  API,
  auth,
  login,
  readClientStore,
  waitForCachedPosData,
  waitForEmptyOutbox
} from './helpers.js';

test.describe('POS offline queue & customer wallet', () => {
  test('queues a UoM sale offline with a frozen tax snapshot and syncs after reconnect', async ({ page, context, request }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await waitForCachedPosData(page);

    await context.setOffline(true);
    await page.getByPlaceholder(/Rechercher/).fill('Eau de Javel Désinfectante Concentrée');
    await page.getByTestId('pos-product-card').filter({ hasText: 'Eau de Javel Désinfectante Concentrée' }).first().click();
    await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();

    const receipt = page.getByRole('dialog', { name: /Vente enregistrée hors-ligne/ });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await expect(receipt.getByText('Total HT')).toBeVisible();
    const receiptText = await receipt.innerText();
    const receiptNumber = receiptText.match(/REC-[A-Z0-9]+-\d{8}-\d{4,6}/)?.[0];
    expect(receiptNumber).toBeTruthy();

    const queue = await readClientStore(page, 'pending_sync_queue');
    const sale = queue.find(item => item.action_type === 'SALE');
    expect(sale).toBeTruthy();
    expect(sale.payload.items[0].uom_id).toBe('uom-base-prod-02');
    expect(sale.payload.items[0].qty_base).toBe(1);
    expect(sale.payload.tax_snapshot.total_ttc).toBe(sale.payload.total_ttc);
    expect(sale.payload.tax_snapshot.lines[0].tax_breakdown[0].rate).toBe(19);
    expect(sale.payload.subtotal_ht).toBeGreaterThan(0);
    expect(sale.payload.tva_amount).toBeGreaterThan(0);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitForEmptyOutbox(page);

    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const salesRes = await request.get(`${API}/sales?search=${encodeURIComponent(sale.payload.receipt_number)}`, {
      headers: auth(token)
    });
    expect(salesRes.ok()).toBeTruthy();
    const sales = await salesRes.json();
    const synced = sales.find((row: any) => row.receipt_number === sale.payload.receipt_number);
    expect(synced, `sale ${sale.payload.receipt_number} was reconciled`).toBeTruthy();
    const detailRes = await request.get(`${API}/sales/${synced.id}`, { headers: auth(token) });
    expect(detailRes.ok()).toBeTruthy();
    const detail = await detailRes.json();
    expect(detail.items?.[0]?.uom_id).toBeTruthy();
    expect(Number(synced.tva_amount)).toBeGreaterThan(0);
    expect(Number(synced.subtotal_ht) + Number(synced.tva_amount)).toBeCloseTo(Number(synced.total_ttc), 3);
  });

  test('pays a sale from the customer wallet', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

    await page.getByPlaceholder(/Rechercher/).fill('Savon Liquide Mains Aloe');
    await page.getByTestId('pos-product-card').filter({ hasText: 'Savon Liquide Mains Aloe' }).first().click();
    await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();

    await page.getByRole('button', { name: /Client passager/ }).click();
    await page.getByTestId('pos-customer-option').filter({ hasText: 'Mme Amel Trabelsi' }).click();
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByRole('button', { name: 'Utiliser le portefeuille' }).click();
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();

    const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await expect(receipt).toContainText('2.500 DT');
  });
});
