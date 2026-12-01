import { test, expect } from '@playwright/test';
import { API, auth, login } from './helpers.js';

test.describe('Per-device register counter', () => {
  test('a phone opens its own counter instead of joining the desktop session', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const stamp = Date.now();
    const desktopCounter = `E2E Desktop ${stamp}`;
    const phoneCounter = `E2E Phone ${stamp}`;

    const desktop = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: desktopCounter, opening_cash: 0 }
    });
    expect(desktop.ok(), await desktop.text()).toBeTruthy();
    const desktopSession = await desktop.json();

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });

    // The first visit on this device adopts the most recent open session.
    const headerSession = page.getByRole('button', { name: /^(SES|SESS)-/ }).first();
    await expect(headerSession).toBeVisible({ timeout: 15000 });
    await expect(headerSession).toHaveText(desktopSession.session_number);

    await headerSession.click();
    const dialog = page.getByRole('dialog', { name: 'Caisse & clôture' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(desktopCounter);

    // The phone explicitly opens a second counter; the desktop one stays open.
    await dialog.getByRole('button', { name: 'Ouvrir une autre caisse sur ce poste' }).click();
    await dialog.getByLabel('Comptoir').fill(phoneCounter);
    await dialog.getByRole('button', { name: 'Ouvrir la caisse' }).click();

    await expect(dialog).toContainText(phoneCounter, { timeout: 15000 });
    await expect.poll(() => page.evaluate(() => localStorage.getItem('jazira_pos_counter')))
      .toBe(phoneCounter);

    const phoneActive = await request.get(
      `${API}/register/active?counter_name=${encodeURIComponent(phoneCounter)}`,
      { headers: auth(token) }
    );
    expect(phoneActive.ok()).toBeTruthy();
    const phoneSession = await phoneActive.json();
    expect(phoneSession.counter_name).toBe(phoneCounter);
    expect(phoneSession.id).not.toBe(desktopSession.id);

    const desktopActive = await request.get(
      `${API}/register/active?counter_name=${encodeURIComponent(desktopCounter)}`,
      { headers: auth(token) }
    );
    expect(desktopActive.ok()).toBeTruthy();
    expect((await desktopActive.json()).id).toBe(desktopSession.id);

    // A reload keeps this device on its own counter.
    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: /^(SES|SESS)-/ }).first()).toHaveText(phoneSession.session_number);
  });
});
