import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { auth, login } from './helpers.js';

test.describe('MANAGER exception access', () => {
  test('opens the exception tab but not the admin security tab', async ({ page, request }) => {
    const adminToken = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const pin = String(2000 + (Date.now() % 7000)).padStart(4, '0');
    const created = await request.post('/api/cashiers', {
      headers: auth(adminToken),
      data: { name: `Manager E2E ${pin}`, pin, role: 'MANAGER' }
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const manager = await created.json();

    const managerToken = await login(request, { pin, cashier_id: manager.id });
    const me = await request.get('/api/auth/me', { headers: auth(managerToken) });
    expect(me.ok()).toBeTruthy();
    const meBody = await me.json();
    expect(meBody.session.role).toBe('MANAGER');
    expect(meBody.capabilities.view_reports).toBe(true);

    await page.addInitScript(({ token, session }) => {
      localStorage.setItem('aljazira_admin_token', token);
      localStorage.setItem('aljazira_admin_session', JSON.stringify(session));
    }, { token: managerToken, session: meBody.session });

    await page.goto('/backoffice/exceptions');
    await expect(page.getByRole('heading', { name: 'Journal des exceptions' })).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('security-exceptions')).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const blocking = axe.violations.filter(v => v.impact === 'critical' || v.impact === 'serious');
    expect(blocking.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);

    await page.goto('/backoffice/security');
    await expect(page).toHaveURL(/\/backoffice\/sales/, { timeout: 15000 });
    await expect(page.getByTestId('security-tab')).toHaveCount(0);
    await expect(page.getByText('Accès administrateur requis')).toHaveCount(0);
  });
});
