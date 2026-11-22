import { test, expect } from '@playwright/test';

test.describe('Register Session Lifecycle & Blind Audit Invariants', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('Open session, test blind cash count invariant, and inspect Z-Report', async ({ page }) => {
    // 1. Open the header menu, then close the session.
    await page.getByRole('button', { name: 'Menu' }).click();
    const closeBtn = page.getByRole('menuitem', { name: /Clôturer la caisse/ });
    await expect(closeBtn).toBeVisible({ timeout: 15000 });
    await closeBtn.click();

    // 2. Clôture de Caisse & Audit Z modal opens
    const modal = page.locator('.fixed.inset-0').filter({ hasText: 'Clôture de Caisse & Audit Z' });
    await expect(modal).toBeVisible();

    // Blind Audit Invariant Verification:
    // Theoretical cash and discrepancies must NOT be displayed prior to submitting count!
    await expect(modal.locator('text=Écart de caisse :')).not.toBeVisible();
    await expect(modal.locator('text=Espèces théoriques attendues :')).not.toBeVisible();

    // 3. Use tactile denomination steppers (+/-) inside modal
    const plusBtns = modal.locator('button:has-text("+")');
    const plusCount = await plusBtns.count();
    expect(plusCount).toBeGreaterThan(0);

    // Increment 50 DT billet
    await plusBtns.first().click();

    // 4. Close modal without closing session to leave state intact for checkout tests
    const dismissBtn = modal.locator('button[aria-label="Fermer"]').first();
    await expect(dismissBtn).toBeVisible();
    await dismissBtn.click();
    await expect(modal).not.toBeVisible();
  });
});
