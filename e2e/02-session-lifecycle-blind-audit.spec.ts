import { test, expect } from '@playwright/test';
import { API, auth, login } from './helpers.js';

test.describe('Register session lifecycle & blind audit invariants', () => {
  test('open-session payload hides expected cash and closed sessions are listed', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });

    const currentRes = await request.get(`${API}/register/current?counter_name=Comptoir`, {
      headers: auth(token)
    });
    expect(currentRes.ok()).toBeTruthy();
    const current = await currentRes.json();
    expect(current.active_session?.status).toBe('OPEN');

    // Blind count: no expected cash, variance or counted amount before close.
    expect(current.active_session).not.toHaveProperty('expected_cash');
    expect(current.active_session).not.toHaveProperty('difference');
    expect(current.active_session).not.toHaveProperty('counted_cash');
    expect(current.active_session).not.toHaveProperty('cash_sales');
    expect(JSON.stringify(current)).not.toContain('expected_cash');

    await page.goto('/');
    await expect(page.getByRole('button', { name: /SESS-/ }).first()).toBeVisible({ timeout: 15000 });

    await page.goto('/backoffice/sessions');
    await expect(page.getByRole('heading', { name: 'Historique des Clôtures de Caisse' })).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('sessions-table').getByText('SESS-20261009-001')).toBeVisible();
  });
});
