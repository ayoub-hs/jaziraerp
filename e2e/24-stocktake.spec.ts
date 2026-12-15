import { test, expect } from '@playwright/test';

test.describe('Physical inventory', () => {
  test('counts a line, finalizes it and posts the variance', async ({ page }) => {
    test.setTimeout(90000);
    await page.goto('/backoffice/catalog');
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Plus', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Inventaire' }).click();
    const dialog = page.getByRole('dialog', { name: 'Inventaire physique' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Démarrer/ }).click();
    await expect(dialog.getByText(/INV-\d{8}-\d{4}/)).toBeVisible({ timeout: 15000 });

    const countInput = dialog.getByLabel(/Quantité comptée /).first();
    await expect(countInput).toBeVisible();
    const inputs = dialog.getByLabel(/Quantité comptée /);
    const lineCount = await inputs.count();
    expect(lineCount).toBeGreaterThan(0);
    // A full inventory must count every line. Count each line as expected and
    // add one unit to the first non-negative line to post a COUNT_ERROR
    // variance; earlier E2E specs may leave a line with negative stock, which
    // must be counted as zero.
    let bumped = false;
    for (let index = 0; index < lineCount; index += 1) {
      const input = inputs.nth(index);
      const row = input.locator('xpath=ancestor::tr');
      const expected = Number(String(await row.locator('td').nth(2).textContent()).trim());
      expect(Number.isFinite(expected)).toBe(true);
      const add = !bumped && expected >= 0 ? 1 : 0;
      if (add) bumped = true;
      await input.fill(String(Math.max(0, expected + add)));
    }
    expect(bumped).toBe(true);
    await dialog.getByRole('button', { name: 'Enregistrer les comptages' }).click();
    await expect(dialog.getByRole('status')).toContainText(new RegExp(`${lineCount} comptage\\(s\\) enregistré\\(s\\)`));

    await dialog.getByRole('button', { name: 'Clôturer l’inventaire' }).click();
    await dialog.getByRole('button', { name: 'Confirmer la clôture' }).click();
    await expect(dialog.getByRole('status')).toContainText(/\d+ ajustement\(s\) de stock comptabilisé\(s\)/);
    await expect(dialog.getByText('Clôturé').first()).toBeVisible();
    await expect(countInput).toBeDisabled();
    await expect(dialog.getByText('+1').first()).toBeVisible();
  });
});
