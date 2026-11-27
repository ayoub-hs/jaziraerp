import { test, expect, type Page } from '@playwright/test';
import { API, auth, login } from './helpers.js';

const PRODUCT = 'Eau de Javel Désinfectante Concentrée';

async function addProduct(page: Page) {
  await page.getByPlaceholder(/Rechercher/).fill(PRODUCT);
  const card = page.getByTestId('pos-product-card').filter({ hasText: PRODUCT }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
}

test.describe('Cold start requires a session', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('shows the cashier login before the catalogue, survives a reload, then sells', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Connexion à la caisse' })).toBeVisible();
    await expect(page.getByTestId('pos-product-card')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Encaisser/ })).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Connexion à la caisse' })).toBeVisible();
    await expect(page.getByTestId('pos-product-card')).toHaveCount(0);

    await page.getByLabel('Code PIN caissier').fill('1234');
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();

    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await addProduct(page);
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    await expect(page.getByRole('dialog', { name: /Vente enregistrée/ })).toBeVisible({ timeout: 15000 });
  });
});

test.describe('Authenticated back-office lifecycle', () => {
  test('an expired bearer opens the login prompt and the settings route retries', async ({ page }) => {
    await page.goto('/backoffice/settings');
    await expect(page.getByRole('heading', { name: 'Paramètres', exact: true })).toBeVisible({ timeout: 15000 });

    await page.evaluate(() => {
      localStorage.setItem('aljazira_admin_token', 'expired-token');
    });
    await page.reload();

    await expect(page.getByRole('heading', { name: 'Connexion administrateur' })).toBeVisible({ timeout: 15000 });
    await page.getByLabel(/Mot de passe principal/i).fill('admin123');
    await page.getByRole('button', { name: /Se connecter/i }).click();

    await expect(page.getByRole('heading', { name: 'Connexion administrateur' })).toHaveCount(0, { timeout: 20000 });
    await expect(page.getByRole('heading', { name: 'Paramètres', exact: true })).toBeVisible({ timeout: 20000 });
    const token = await page.evaluate(() => localStorage.getItem('aljazira_admin_token'));
    expect(token).toBeTruthy();
    expect(token).not.toBe('expired-token');
  });

  test('logout from sales leaves no customer or sale text in the DOM', async ({ page, request }) => {
    // Use a dedicated session: logging out revokes it, so it must not be the
    // shared storage-state token other specs still need.
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    await page.goto('/');
    await page.evaluate(([adminToken]) => {
      localStorage.setItem('aljazira_admin_token', String(adminToken));
      localStorage.setItem('aljazira_admin_session', JSON.stringify({
        role: 'ADMIN',
        cashier_id: 'cashier-admin',
        name: 'Administrateur',
        expires_at: new Date(Date.now() + 60 * 60_000).toISOString()
      }));
    }, [token]);

    await page.goto('/backoffice/sales');
    await expect(page.getByRole('heading', { name: 'Historique des Ventes' })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Mme Amel Trabelsi').first()).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: /^Admin ·/ }).click();

    await expect(page.getByRole('heading', { name: 'Connexion administrateur' })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Historique des Ventes' })).toHaveCount(0);
    await expect(page.getByText('Mme Amel Trabelsi')).toHaveCount(0);
  });

  test('a cashier deep link to reports shows access denied without mounting the tab', async ({ page, request }) => {
    const token = await login(request, { pin: '1234', cashier_id: 'cashier-1' });
    await page.goto('/');
    await page.evaluate(([cashierToken]) => {
      localStorage.setItem('aljazira_admin_token', String(cashierToken));
      localStorage.setItem('aljazira_admin_session', JSON.stringify({
        role: 'CASHIER',
        cashier_id: 'cashier-1',
        name: 'Caissier Principal',
        expires_at: new Date(Date.now() + 60 * 60_000).toISOString()
      }));
    }, [token]);

    await page.goto('/backoffice/reports');
    await expect(page.getByRole('heading', { name: 'Accès administrateur requis' })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('link', { name: 'Retour aux ventes' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Rapports/ })).toHaveCount(0);
  });
});
