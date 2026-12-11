import { test, expect } from '@playwright/test';
import { API, auth, login, gotoPos } from './helpers.js';

test.describe('POS sale location', () => {
  test('switches the per-device sale location and back', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const name = `Camion E2E ${Date.now().toString().slice(-6)}`;
    const created = await request.post(`${API}/inventory/locations`, {
      headers: auth(token),
      data: { name, type: 'VAN' }
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const locationId = (await created.json()).id as string;

    try {
      await gotoPos(page);
      await page.getByRole('button', { name: /Emplacement de vente/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Emplacement de vente' });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('radio', { name: new RegExp(name) }).click();
      await dialog.getByRole('button', { name: 'Utiliser cet emplacement' }).click();

      await expect(page.getByRole('button', { name: `Emplacement de vente : ${name}` })).toBeVisible();
      await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

      const stored = await page.evaluate(() => localStorage.getItem('jazira_pos_location_id'));
      expect(stored).toBe(locationId);

      await page.getByRole('button', { name: /Emplacement de vente/ }).click();
      const back = page.getByRole('dialog', { name: 'Emplacement de vente' });
      await back.getByRole('radio', { name: /Magasin/ }).click();
      await back.getByRole('button', { name: 'Utiliser cet emplacement' }).click();
      await expect(page.getByRole('button', { name: 'Emplacement de vente : Magasin' })).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem('jazira_pos_location_id'))).toBe('loc-main');
    } finally {
      await request.delete(`${API}/inventory/locations/${locationId}`, { headers: auth(token) });
    }
  });
});
