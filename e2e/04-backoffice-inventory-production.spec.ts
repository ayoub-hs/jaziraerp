import { test, expect } from '@playwright/test';

const tabs: Array<{ button: string; path: string; heading: RegExp }> = [
  { button: 'Ventes', path: '/backoffice/sales', heading: /Historique des Ventes/ },
  { button: 'Catalogue & Articles', path: '/backoffice/catalog', heading: /Inventaire & Catalogue/ },
  { button: 'Matières Premières', path: '/backoffice/materials', heading: /Matières premières & emballages/i },
  { button: 'Production', path: '/backoffice/production', heading: /Nomenclatures & ordres de production/ },
  { button: 'Clients & Créances', path: '/backoffice/customers', heading: /Comptes Clients & Billets de Dette/ },
  { button: 'Fournisseurs & Achats', path: '/backoffice/suppliers', heading: /Fournisseurs & Achats/ },
  { button: 'Consignes', path: '/backoffice/containers', heading: /Suivi des Consignes & Emballages/ },
  { button: 'Effets (Chèques/Traites)', path: '/backoffice/commercial-paper', heading: /Gestion des Effets de Commerce/ },
  { button: 'TEJ & Retenues', path: '/backoffice/withholding', heading: /Retenue à la Source/ },
  { button: 'Caissiers', path: '/backoffice/cashiers', heading: /Gestion des Caissiers/ },
  { button: 'Clôtures de Caisse', path: '/backoffice/sessions', heading: /Historique des Clôtures de Caisse/ },
  { button: 'Grand Livre', path: '/backoffice/accounting', heading: /Grand Livre & Flux Financiers/ },
  { button: 'Rapports', path: '/backoffice/reports', heading: /Rapports Financiers & Opérationnels/ },
  { button: 'Sauvegardes', path: '/backoffice/backups', heading: /Sauvegardes Automatiques Quotidiennes/ },
  { button: 'Paramètres', path: '/backoffice/settings', heading: /^Paramètres$/ }
];

test.describe('BackofficeApp navigation', () => {
  test('every shipped tab renders with its addressable URL', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/backoffice');
    await expect(page.getByText('Back-Office ERP')).toBeVisible({ timeout: 20000 });

    for (const tab of tabs) {
      await page.getByRole('button', { name: tab.button, exact: true }).click();
      await expect(page.getByRole('heading', { name: tab.heading }).first()).toBeVisible({ timeout: 20000 });
      await expect(page).toHaveURL(new RegExp(`${tab.path.replace(/\//g, '\\/')}$`));
    }
  });

  test('reports deep link survives reload and settings keeps its section', async ({ page }) => {
    await page.goto('/backoffice/reports');
    await expect(page.getByRole('heading', { name: /Rapports Financiers & Opérationnels/ })).toBeVisible({ timeout: 20000 });
    await page.reload();
    await expect(page.getByRole('heading', { name: /Rapports Financiers & Opérationnels/ })).toBeVisible({ timeout: 20000 });
    await expect(page).toHaveURL(/\/backoffice\/reports$/);

    await page.goto('/backoffice/settings');
    await expect(page.getByRole('heading', { name: /^Paramètres$/ })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Ventes & tarifs', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ventes & tarifs' })).toBeVisible({ timeout: 10000 });
    await expect(page).toHaveURL(/section=sales/);
  });
});
