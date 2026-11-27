import { test, expect } from '@playwright/test';
import { API, auth, login } from './helpers.js';

test.describe('Fiscal origin — vente comptoir split and deferred invoice', () => {
  test('ticket → facture différée → pending zero → A4 print', async ({ page, request }) => {
    const consoleErrors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => consoleErrors.push(String(error)));

    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Fiscal ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 0 }
    });
    expect(openRes.ok()).toBeTruthy();
    const session = await openRes.json();

    const saleRes = await request.post(`${API}/sales`, {
      headers: auth(token),
      data: {
        session_id: session.id,
        items: [{ sku_id: 'prod-02', quantity: 2, unit_price: 5.8, stock_origin: 'INVOICE' }],
        cash_paid: 11.6,
        cash_tendered: 11.6
      }
    });
    expect(saleRes.status(), await saleRes.text()).toBe(201);
    const sale = await saleRes.json();
    expect(sale.items[0].invoice_qty).toBe(2);
    expect(sale.items[0].libre_qty).toBe(0);

    await page.goto('/backoffice/sales');
    await expect(page.getByText(sale.receipt_number).first()).toBeVisible({ timeout: 15000 });
    await page.getByText(sale.receipt_number).first().click();
    await expect(page.getByText(/Détail Vente/)).toBeVisible();

    const facturer = page.getByRole('button', { name: /Facturer \(à facturer\)/ });
    await expect(facturer).toBeVisible();
    await facturer.click();

    const composer = page.getByRole('dialog', { name: 'Facturer le ticket' });
    await expect(composer).toBeVisible();
    await expect(composer.getByLabel(/Quantité à facturer/).first()).toHaveValue('2');
    await composer.getByRole('button', { name: 'Émettre la facture' }).click();

    await expect(composer.getByText(/Facture FAC-\d{4}-\d{4} émise/)).toBeVisible({ timeout: 15000 });
    const invoiceNumber = (await composer.getByText(/Facture FAC-\d{4}-\d{4} émise/).innerText())
      .match(/FAC-\d{4}-\d{4}/)?.[0];
    expect(invoiceNumber).toBeTruthy();

    const printDialog = page.getByRole('dialog', { name: 'Facture différée' });
    await expect(printDialog).toBeVisible();
    await expect(printDialog.getByText(invoiceNumber!, { exact: true })).toBeVisible();
    await expect(printDialog.getByText('Client Passager')).toBeVisible();
    await printDialog.getByRole('button', { name: 'Fermer' }).click();

    const pendingRes = await request.get(`${API}/reports/pending-invoices`, { headers: auth(token) });
    expect(pendingRes.ok()).toBeTruthy();
    const pending = await pendingRes.json();
    expect(pending.rows.filter((row: any) => row.sale_id === sale.sale_id)).toHaveLength(0);

    const vatRes = await request.get(
      `${API}/reports/vat-return?from=${new Date().toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`,
      { headers: auth(token) }
    );
    expect(vatRes.ok()).toBeTruthy();
    const vat = await vatRes.json();
    expect(vat.fiscal_invoices.count).toBeGreaterThanOrEqual(1);
    expect(vat.fiscal_invoices.vat).toBeGreaterThan(0);

    // The POS must not offer a vente facturée while the browser is offline.
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.context().setOffline(true);
    await expect(page.getByRole('button', { name: 'Facture', exact: true })).toBeDisabled();
    await page.context().setOffline(false);

    expect(consoleErrors).toEqual([]);
  });
});
