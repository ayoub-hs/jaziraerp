import { test, expect } from '@playwright/test';

test.describe('Backoffice Inventory, Formulations & Executive Reports', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('Navigate to Backoffice, view stock inventory, formulation recipes, and Grand Livre financial analytics', async ({ page }) => {
    // 1. Click Back-Office & Stocks in top header navigation
    const boNavBtn = page.getByRole('button', { name: /^Back-office$/i });
    await expect(boNavBtn).toBeVisible({ timeout: 10000 });
    await boNavBtn.click();

    // 2. Assert Backoffice dashboard rendered
    await expect(page.getByText('Back-Office ERP')).toBeVisible({ timeout: 10000 });

    // 3. Navigate to Production tab
    const prodTab = page.getByRole('button', { name: 'Production' });
    await expect(prodTab).toBeVisible();
    await prodTab.click();
    await expect(page.getByRole('heading', { name: /Assistant de Production/ })).toBeVisible({ timeout: 5000 });

    // 4. Navigate to Grand Livre tab
    const grandLivreTab = page.getByRole('button', { name: 'Grand Livre' });
    await expect(grandLivreTab).toBeVisible();
    await grandLivreTab.click();
    await expect(page.getByRole('heading', { name: /Grand Livre/ })).toBeVisible({ timeout: 5000 });

    // 5. Navigate to Rapports tab
    const reportsTab = page.getByRole('button', { name: 'Rapports' });
    await expect(reportsTab).toBeVisible();
    await reportsTab.click();
    await expect(page.getByText('Encaissé Immédiat')).toBeVisible({ timeout: 5000 });

    // 6. Negative-stock discrepancy report (admin-only, management view)
    await page.getByRole('button', { name: '5. Stock Négatif' }).click();
    await expect(page.getByText('Unités Manquantes')).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('Impact Coût')).toBeVisible();
    await expect(page.getByText(/Aucun stock négatif|Politique/i).first()).toBeVisible();

    // 7. Back-office tabs are addressable and survive a reload.
    await expect(page).toHaveURL(/\/backoffice\/reports$/);
    await page.reload();
    await expect(page.getByText('Rapports Financiers & Opérationnels')).toBeVisible({ timeout: 15000 });
    await expect(page).toHaveURL(/\/backoffice\/reports$/);

    // 8. Switching tabs and returning to the POS updates the URL, not a new view.
    await page.getByRole('button', { name: 'Catalogue & Articles' }).click();
    await expect(page).toHaveURL(/\/backoffice\/catalog$/);
    await page.getByRole('button', { name: 'Caisse', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('input[placeholder*="Rechercher ou scanner"]').first()).toBeVisible({ timeout: 10000 });
  });

  test('every extracted back-office tab renders after the split', async ({ page }) => {
    test.setTimeout(90000);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await page.getByRole('button', { name: /^Back-office$/i }).click();
    await expect(page.getByText('Back-Office ERP')).toBeVisible({ timeout: 10000 });

    const tabs: Array<[string, string]> = [
      ['Catalogue & Articles', 'Inventaire & Catalogue'],
      ['Matières Premières', 'Matières Premières & Emballages'],
      ['Production', 'Assistant de Production par Lots'],
      ['Clients & Créances', 'Comptes Clients & Billets de Dette'],
      ['Fournisseurs & Achats', 'Fournisseurs & Achats'],
      ['Consignes', 'Suivi des Consignes & Emballages'],
      ['Caissiers', 'Gestion des Caissiers & Audit des Ventes'],
      ['Effets (Chèques/Traites)', 'Gestion des Effets de Commerce'],
      ['Grand Livre', 'Grand Livre & Flux Financiers'],
      ['Rapports', 'Rapports Financiers & Opérationnels'],
      ['Sauvegardes', 'Sauvegardes Automatiques Quotidiennes'],
      ['Paramètres', 'Paramètres']
    ];

    for (const [tab, heading] of tabs) {
      await page.getByRole('button', { name: tab }).click();
      await expect(page.getByRole('heading', { name: new RegExp(heading) })).toBeVisible({ timeout: 10000 });
    }

    // Settings uses a sub-rail: sections are one click away and the URL keeps
    // the selected section across a reload.
    await page.getByRole('button', { name: 'Ventes & tarifs' }).click();
    await expect(page.getByRole('heading', { name: 'Ventes & tarifs' })).toBeVisible();
    await expect(page).toHaveURL(/section=sales/);
  });
});
