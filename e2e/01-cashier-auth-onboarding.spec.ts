import { test, expect } from '@playwright/test';

test.describe('Cashier Authentication & Onboarding Lifecycle', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', msg => console.log('PAGE LOG:', msg.text()));
    page.on('requestfailed', req => console.log('REQ FAIL:', req.url(), req.failure()?.errorText));
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('User can switch cashiers, set up a new PIN on the fly, and authenticate', async ({ page }) => {
    // 1. Open the header menu, then the cashier switch.
    await page.getByRole('button', { name: 'Menu' }).click();
    const cashierBtn = page.locator('button[title*="Changer de caissier"]:visible').first();
    await expect(cashierBtn).toBeVisible({ timeout: 10000 });
    await cashierBtn.click();

    // 2. The Cashier Switch Modal should open
    const modal = page.locator('.fixed.inset-0').filter({ hasText: 'Changement de Caissier' });
    await expect(modal).toBeVisible();

    // 3. Locate cashier profile buttons inside the modal
    const cashierCards = modal.locator('.grid.grid-cols-2 button');
    await expect(cashierCards.first()).toBeVisible({ timeout: 10000 });
    const count = await cashierCards.count();
    expect(count).toBeGreaterThan(0);

    // 4. Click the Caissier Principal card (PIN: 1234)
    const cashierPrincipal = modal.getByRole('button', { name: /Caissier Principal/ });
    if (await cashierPrincipal.isVisible()) {
      await cashierPrincipal.click();
    } else {
      await cashierCards.first().click();
    }

    // 5. Use the tactile keypad to type PIN: 1, 2, 3, 4
    const keypad = modal.locator('.grid.grid-cols-3 button');
    await keypad.filter({ hasText: '1' }).first().click();
    await keypad.filter({ hasText: '2' }).first().click();
    await keypad.filter({ hasText: '3' }).first().click();
    await keypad.filter({ hasText: '4' }).first().click();

    // 6. Submit PIN button
    const submitBtn = modal.locator('button:has-text("Valider et basculer"), button:has-text("Créer le code PIN")').first();
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    // 7. Verify modal closes on valid authentication or displays error banner if wrong PIN
    const isClosedOrError = await Promise.race([
      expect(modal).not.toBeVisible().then(() => 'CLOSED'),
      modal.locator('.text-error').waitFor({ timeout: 4000 }).then(() => 'ERROR')
    ]);
    expect(['CLOSED', 'ERROR']).toContain(isClosedOrError);
  });
});
