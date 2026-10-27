import { test, expect } from '@playwright/test';

test.describe('Backoffice Inventory, Formulations & Executive Reports', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('Navigate to Backoffice, view stock inventory, formulation recipes, and Grand Livre financial analytics', async ({ page }) => {
    // 1. Click Back-Office & Stocks in top header navigation
    const boNavBtn = page.getByRole('button', { name: /Back-Office/ });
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
  });
});
