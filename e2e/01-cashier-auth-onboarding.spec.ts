import { test, expect } from '@playwright/test';
import { API } from './helpers.js';

test.describe('Cashier authentication & PosV2 boot', () => {
  test('admin and cashier PINs issue scoped sessions and reject a wrong PIN', async ({ request }) => {
    const adminRes = await request.post(`${API}/auth/session`, {
      data: { pin: '0000', cashier_id: 'cashier-admin' }
    });
    expect(adminRes.ok()).toBeTruthy();
    expect(await adminRes.json()).toMatchObject({ session: { role: 'ADMIN' } });

    const cashierRes = await request.post(`${API}/auth/session`, {
      data: { pin: '1234', cashier_id: 'cashier-1' }
    });
    expect(cashierRes.ok()).toBeTruthy();
    expect(await cashierRes.json()).toMatchObject({ session: { role: 'CASHIER' } });

    const wrongPin = await request.post(`${API}/auth/session`, {
      data: { pin: '9999', cashier_id: 'cashier-1' }
    });
    expect(wrongPin.status()).toBe(401);
  });

  test('PosV2 loads with the persisted admin session and renders the SKU catalogue', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner').getByText('Caisse', { exact: true })).toBeVisible();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByPlaceholder(/Rechercher/)).toBeVisible();
  });
});
