import { test, expect } from '@playwright/test';
import { API, auth, login, gotoPos, openCartOptions } from './helpers.js';

/** The ERP filters reports by the Africa/Tunis business date, not UTC. */
function businessToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
}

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

    // The A4 print modal opens on top; the composer is intentionally hidden
    // from assistive technology while the topmost dialog is active.
    const printDialog = page.getByRole('dialog', { name: 'Facture différée' });
    await expect(printDialog).toBeVisible({ timeout: 15000 });
    const invoiceNumberText = printDialog.getByText(/^FAC-\d{4}-\d{4}$/).first();
    await expect(invoiceNumberText).toBeVisible({ timeout: 15000 });
    const invoiceNumber = (await invoiceNumberText.innerText()).trim();
    expect(invoiceNumber).toMatch(/^FAC-\d{4}-\d{4}$/);
    await expect(printDialog.getByText('Client Passager')).toBeVisible();
    await printDialog.getByRole('button', { name: 'Fermer' }).click();

    const pendingRes = await request.get(`${API}/reports/pending-invoices`, { headers: auth(token) });
    expect(pendingRes.ok()).toBeTruthy();
    const pending = await pendingRes.json();
    expect(pending.rows.filter((row: any) => row.sale_id === sale.sale_id)).toHaveLength(0);

    const vatRes = await request.get(
      `${API}/reports/vat-return?from=${businessToday()}&to=${businessToday()}`,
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
    await openCartOptions(page);
    await expect(page.getByRole('button', { name: 'Facture', exact: true })).toBeDisabled();
    await page.context().setOffline(false);

    expect(consoleErrors.filter(text =>
      !text.includes('ERR_INTERNET_DISCONNECTED') && !text.includes('ERR_NETWORK_CHANGED')
    )).toEqual([]);
  });

  test('cancels a deferred invoice from the sale detail with a reason', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Cancel ${Date.now()}`;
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
        items: [{ sku_id: 'prod-02', quantity: 1, unit_price: 5.8, stock_origin: 'INVOICE' }],
        cash_paid: 5.8,
        cash_tendered: 5.8
      }
    });
    expect(saleRes.status(), await saleRes.text()).toBe(201);
    const sale = await saleRes.json();

    const invoiceRes = await request.post(`${API}/fiscal-invoices`, {
      headers: auth(token),
      data: {
        sale_id: sale.sale_id,
        date: new Date().toISOString(),
        items: [{ sale_item_id: sale.items[0].id, quantity: 1 }]
      }
    });
    expect(invoiceRes.status(), await invoiceRes.text()).toBe(201);
    const invoice = await invoiceRes.json();

    await page.goto('/backoffice/sales');
    await page.getByText(sale.receipt_number).first().click();
    const row = page.getByTestId('fiscal-invoice-row').filter({ hasText: invoice.invoice_number });
    await expect(row).toBeVisible({ timeout: 15000 });
    await row.getByRole('button', { name: 'Annuler' }).click();

    const dialog = page.getByRole('dialog', { name: 'Annuler la facture différée' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox').fill('Erreur de client');
    await dialog.getByRole('button', { name: 'Confirmer l’annulation' }).click();

    await expect(row.getByText('Annulée')).toBeVisible({ timeout: 15000 });
  });

  test('shows the stock libre allocation only in ENABLED mode and no per-line toggle', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const setMode = async (mode: 'LEGACY' | 'ENABLED') => {
      const res = await request.put(`${API}/settings/shop`, {
        headers: auth(token),
        data: { fiscal_origin_mode: mode }
      });
      expect(res.ok()).toBeTruthy();
    };

    try {
      await setMode('LEGACY');
      await gotoPos(page);
      const addJavelBidon = async () => {
        await page.getByPlaceholder(/Rechercher/).fill('Eau de Javel Désinfectante Concentrée');
        const card = page.getByTestId('pos-product-card').filter({ hasText: 'Bidon 5L' }).first();
        await expect(card).toBeVisible();
        await card.click();
      };
      await addJavelBidon();
      await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
      await expect(page.getByTestId('stock-origin-summary')).toHaveCount(0);
      // A reload restores the active cart draft by design; clear it so the
      // ENABLED-mode half starts from a known single line.
      await page.getByLabel('Vider le panier').click();

      await setMode('ENABLED');
      await page.goto('/');
      await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
      await addJavelBidon();
      await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();

      await page.getByTestId('pos-cart-line').first().getByRole('button', { name: /Modifier prix ou remise/ }).click();
      const summary = page.getByTestId('stock-origin-summary');
      await expect(summary).toBeVisible();
      await expect(summary).toContainText('libre');
      await expect(summary).toContainText('facturé');
      // Tickets consume stock libre first and there is no per-line origin toggle.
      await expect(page.getByTestId('stock-origin-to-invoice')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Auto', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Libre/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Facturé/ })).toHaveCount(0);
      await openCartOptions(page);
      await page.getByRole('button', { name: 'Facture', exact: true }).click();
      await expect(page.getByTestId('pos-document-banner')).toContainText('Stock facturé uniquement');
    } finally {
      await setMode('LEGACY');
    }
  });
});
