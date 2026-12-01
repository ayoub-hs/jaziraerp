import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureOpenSession, gotoPos, login } from './helpers.js';

async function expectNoSeriousViolations(
  page: import('@playwright/test').Page,
  label: string,
  selector?: string
) {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']);
  if (selector) builder = builder.include(selector);
  const results = await builder.analyze();
  const blocking = results.violations.filter(
    violation => violation.impact === 'critical' || violation.impact === 'serious'
  );
  expect(
    blocking.map(violation => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.map(node => node.target)
    })),
    `${label} has serious/critical axe violations`
  ).toEqual([]);
}

async function addProductByBarcode(page: import('@playwright/test').Page) {
  const search = page.getByPlaceholder(/Rechercher/);
  await search.fill('619100000001');
  await search.press('Enter');
  await expect(page.getByRole('button', { name: 'Encaisser', exact: true })).toBeEnabled();
}

test.describe('Gate 1 accessibility', () => {
  test('POS checkout dialog has no serious/critical violations', async ({ page }) => {
    await gotoPos(page);
    await addProductByBarcode(page);
    await page.getByRole('button', { name: 'Encaisser', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Encaisser la vente' })).toBeVisible();
    await expectNoSeriousViolations(page, 'POS checkout', '[role="dialog"]');
  });

  test('register close dialog has no serious/critical violations', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    await ensureOpenSession(request, token);
    await page.goto('/');
    const sessionButton = page.getByRole('button', { name: /^(SES|SESS)-/ }).first();
    await expect(sessionButton).toBeVisible({ timeout: 15000 });
    await sessionButton.click();
    await expect(page.getByRole('dialog', { name: 'Caisse & clôture' })).toBeVisible();
    await expectNoSeriousViolations(page, 'Register close', '[role="dialog"]');
  });

  test('sales history has no serious/critical violations', async ({ page }) => {
    await page.goto('/backoffice/sales');
    await expect(page.getByRole('heading', { name: /Historique des Ventes/ })).toBeVisible({ timeout: 15000 });
    await expectNoSeriousViolations(page, 'Sales history');
  });

  test('dashboard setup checklist and employee preview have no serious/critical violations', async ({ page }) => {
    await page.goto('/backoffice');
    await expect(page.getByTestId('setup-checklist')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('employee-preview')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Préparation de l’installation' })).toBeVisible();
    await expect(page.getByText(/prêt\(s\)/)).toBeVisible();
    await expect(page.getByText('Catalogue de vente')).toBeVisible();
    await expect(page.getByText('Encaisser une vente')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Aperçu employé' })).toBeVisible();
    await expectNoSeriousViolations(page, 'Dashboard setup');
  });

  test('settings has no serious/critical violations', async ({ page }) => {
    await page.goto('/backoffice/settings');
    await expect(page.getByRole('heading', { name: /Paramètres/ })).toBeVisible({ timeout: 15000 });
    await expectNoSeriousViolations(page, 'Settings');
  });

  test('back-office main pane scrolls on desktop', async ({ page }) => {
    await page.goto('/backoffice/catalog');
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 15000 });
    const main = page.locator('main');
    await expect.poll(() => main.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(50);
    const scrolled = await main.evaluate(el => {
      el.scrollTop = 300;
      return el.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);
  });

  test('every settings section has no serious/critical violations', async ({ page }) => {
    test.setTimeout(120000);
    const sections = ['company', 'sales', 'documents', 'modules', 'payments', 'delivery', 'tax', 'fiscal', 'appearance', 'backup', 'security'];
    const blocking: Array<{ section: string; id: string; targets: unknown[] }> = [];
    for (const section of sections) {
      await page.goto(`/backoffice/settings?section=${section}`);
      await expect(page.getByRole('heading', { name: /Paramètres/ })).toBeVisible({ timeout: 15000 });
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      for (const violation of results.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')) {
        blocking.push({
          section,
          id: violation.id,
          targets: violation.nodes.map(node => node.target)
        });
      }
    }
    expect(blocking, 'settings sections have serious/critical axe violations').toEqual([]);
  });
});
