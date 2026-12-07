import { test, expect } from '@playwright/test';
import { API, auth, login } from './helpers.js';

test.describe('POS catalogue list and B2B facture', () => {
  test('switches cards/list at 1440 but keeps cards at 1024', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Vue liste' }).click();
    await expect(page.getByTestId('pos-product-row').first()).toBeVisible();
    await expect(page.getByTestId('pos-product-card').first()).toBeHidden();

    // The catalogue view is a per-device preference.
    await page.reload();
    await expect(page.getByTestId('pos-product-row').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('pos-product-card').first()).toBeHidden();

    const cart = page.getByLabel('Panier et encaissement');
    const dock = page.getByLabel('Totaux et pavé de saisie');
    expect(Math.round((await cart.boundingBox())?.width ?? 0)).toBe(557);
    expect(Math.round((await dock.boundingBox())?.width ?? 0)).toBe(362);

    await page.getByTestId('pos-product-row').first().click();
    const picker = page.getByRole('dialog');
    if (await picker.isVisible().catch(() => false)) {
      await picker.getByRole('button', { name: /DT/ }).first().click();
    }
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(1);

    await page.getByRole('button', { name: 'Vue cartes' }).click();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible();
    await expect(page.getByTestId('pos-product-row').first()).toBeHidden();

    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible();
    await expect(page.getByTestId('pos-product-row').first()).toBeHidden();
    await expect(page.getByRole('button', { name: 'Vue liste' })).toBeHidden();
    expect(Math.round((await cart.boundingBox())?.width ?? 0)).toBe(420);
    expect(Math.round((await dock.boundingBox())?.width ?? 0)).toBe(300);
  });

  test('blocks a facture and explains when stock facturé is short', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const shopBefore = await (await request.get(`${API}/settings/shop`, { headers: auth(token) })).json();

    try {
      const settingsRes = await request.put(`${API}/settings/shop`, {
        headers: auth(token),
        data: { fiscal_origin_mode: 'ENABLED' }
      });
      expect(settingsRes.ok(), await settingsRes.text()).toBeTruthy();

      const stamp = Date.now();
      const name = `Article Libre Seul ${stamp}`;
      const code = `SKU-E2E-LIBRE-${stamp}`;
      const imported = await request.post(`${API}/import/articles`, {
        headers: auth(token),
        data: {
          csv: [
            'name,sku_code,retail_price,stock_quantity,stock_origin',
            `${name},${code},3.500,2,NO_INVOICE`
          ].join('\n')
        }
      });
      expect(imported.ok(), await imported.text()).toBeTruthy();

      await page.goto('/');
      await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
      await page.getByPlaceholder(/Rechercher/).fill(name);
      const card = page.getByTestId('pos-product-card').filter({ hasText: name }).first();
      await expect(card).toBeVisible();
      await card.click();

      await page.getByRole('button', { name: 'Facture', exact: true }).click();
      const alert = page.getByRole('alert').filter({ hasText: 'Stock facturé insuffisant' });
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(name);
      await expect(page.getByTestId('pos-cart-checkout')).toBeDisabled();
    } finally {
      await request.put(`${API}/settings/shop`, {
        headers: auth(token),
        data: { fiscal_origin_mode: shopBefore.fiscal_origin_mode }
      });
    }
  });

  test('shows the pro customer card and the facture timbre/stock summary', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const shopBefore = await (await request.get(`${API}/settings/shop`, { headers: auth(token) })).json();
    const customers = await (await request.get(`${API}/customers`, { headers: auth(token) })).json();
    const rows = Array.isArray(customers) ? customers : customers.customers;
    const pro = rows.find((customer: any) => customer.name.includes('Grossiste Ben Salem'));
    expect(pro).toBeTruthy();

    const customerBefore = {
      matricule_fiscal: pro.matricule_fiscal ?? null,
      credit_limit: pro.credit_limit ?? null
    };

    try {
      const settingsRes = await request.put(`${API}/settings/shop`, {
        headers: auth(token),
        data: { fiscal_origin_mode: 'ENABLED', sale_timbre_mode: 'STANDARD' }
      });
      expect(settingsRes.ok(), await settingsRes.text()).toBeTruthy();
      const customerRes = await request.put(`${API}/customers/${pro.id}`, {
        headers: auth(token),
        data: { matricule_fiscal: '1168830/P/A/M/000', credit_limit: 500 }
      });
      expect(customerRes.ok(), await customerRes.text()).toBeTruthy();

      await page.goto('/');
      await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

      const search = page.getByPlaceholder(/Rechercher/);
      await search.fill('Eau de Javel Désinfectante Concentrée');
      const card = page.getByTestId('pos-product-card').filter({ hasText: 'Bidon 5L' }).first();
      await expect(card).toBeVisible();
      await card.click();
      await expect(page.getByTestId('pos-cart-line')).toHaveCount(1);

      await page.getByRole('button', { name: /Client passager/ }).click();
      await page.getByTestId('pos-customer-option').filter({ hasText: 'Grossiste Ben Salem' }).click();
      await expect(page.getByText(/Tarif Revendeur/i).first()).toBeVisible();

      await page.getByRole('button', { name: 'Facture', exact: true }).click();
      await expect(page.getByText(/Total facture TTC/i)).toBeVisible();
      await expect(page.getByText('B2B', { exact: true })).toBeVisible();
      await expect(page.getByText(/^Stock facturé 1\.00$/)).toBeVisible();
      await expect(page.getByText(/Timbre/)).toBeVisible();
      await expect(page.getByText(/Net à payer/i)).toBeVisible();
      await expect(page.getByText(/1168830/)).toBeVisible();
      await expect(page.getByText(/Plafond/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Encaisser', exact: true })).toBeVisible();
    } finally {
      await request.put(`${API}/settings/shop`, {
        headers: auth(token),
        data: {
          fiscal_origin_mode: shopBefore.fiscal_origin_mode,
          sale_timbre_mode: shopBefore.sale_timbre_mode
        }
      });
      await request.put(`${API}/customers/${pro.id}`, {
        headers: auth(token),
        data: customerBefore
      });
    }
  });
});
