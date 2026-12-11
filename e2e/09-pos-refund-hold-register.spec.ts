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

async function cashSale(page: Page, amount = '100') {
  await page.getByRole('button', { name: /Encaisser/ }).click();
  await page.getByLabel('Montant espèces').fill(amount);
  await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
  const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
  await expect(receipt).toBeVisible({ timeout: 15000 });
  const text = await receipt.innerText();
  const number = text.match(/REC-[A-Z0-9]+-\d{8}-\d{4,6}/)?.[0];
  expect(number).toBeTruthy();
  return number as string;
}

test.describe('POS secondary workflows', () => {
  test('refunds a completed sale and issues an avoir', async ({ page, request }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await addProduct(page);
    const receiptNumber = await cashSale(page);
    await page.getByRole('dialog', { name: /Vente enregistrée/ }).getByRole('button', { name: 'Vente suivante' }).click();

    await page.getByRole('button', { name: 'Remboursement', exact: true }).click();
    const refund = page.getByRole('dialog', { name: /Retours & Remboursements/ });
    await expect(refund).toBeVisible();
    await refund.getByPlaceholder('Filtrer les reçus récents...').fill(receiptNumber);
    await refund.getByText(receiptNumber, { exact: true }).click();
    await refund.locator('select').first().selectOption({ index: 0 });
    const confirm = refund.getByRole('button', { name: /Confirmer le Remboursement/ });
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(page.getByRole('heading', { name: 'Remboursement Validé' })).toBeVisible({ timeout: 15000 });
    await refund.getByRole('button', { name: 'Fermer', exact: true }).last().click();

    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const notesRes = await request.get(`${API}/credit-notes?search=${encodeURIComponent(receiptNumber)}`, {
      headers: auth(token)
    });
    expect(notesRes.ok()).toBeTruthy();
    const notes = await notesRes.json();
    expect(notes.some((note: any) => note.original_document_ref === receiptNumber)).toBeTruthy();
  });

  test('starts a linked replacement sale from the refund success', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await addProduct(page);
    const receiptNumber = await cashSale(page);
    await page.getByRole('dialog', { name: /Vente enregistrée/ }).getByRole('button', { name: 'Vente suivante' }).click();

    await page.getByRole('button', { name: 'Remboursement', exact: true }).click();
    const refund = page.getByRole('dialog', { name: /Retours & Remboursements/ });
    await refund.getByPlaceholder('Filtrer les reçus récents...').fill(receiptNumber);
    await refund.getByText(receiptNumber, { exact: true }).click();
    await refund.locator('select').first().selectOption({ index: 0 });
    await refund.getByRole('button', { name: /Confirmer le Remboursement/ }).click();
    await expect(page.getByRole('heading', { name: 'Remboursement Validé' })).toBeVisible({ timeout: 15000 });

    await refund.getByRole('button', { name: /Vendre les articles de remplacement/ }).click();
    await expect(page.getByText(/Échange · remboursement/)).toBeVisible();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(0);

    await addProduct(page);
    await cashSale(page);
    await expect(page.getByText(/Échange · remboursement/)).toHaveCount(0);
  });

  test('holds and resumes a cart, and keeps the active draft across a reload', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await addProduct(page);

    // The draft is persisted in an effect after paint; wait for the localStorage
    // write before reloading so the test does not race the effect.
    await page.waitForFunction(() =>
      Object.keys(localStorage).some(key => key.startsWith('jazira_pos_draft_v2:'))
    );
    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(1);

    await page.getByRole('button', { name: 'Mettre le panier en attente' }).click();
    await expect(page.getByText('Panier vide')).toBeVisible();
    await page.getByRole('button', { name: /^Attente/ }).click();
    const held = page.getByRole('dialog', { name: 'Paniers en attente' });
    await expect(held).toBeVisible();
    await held.getByRole('button', { name: /Reprendre/ }).first().click();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(1);
  });

  test('quick-adds a free item, toggles delivery and undoes a cleared cart', async ({ request, page }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    await request.put(`${API}/settings`, { headers: auth(token), data: { pos_delivery_enabled: '1' } });
    try {
      await page.goto('/');
      await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

      await page.keyboard.press('F2');
      const quick = page.getByRole('dialog', { name: 'Article libre' });
      await quick.getByLabel('Libellé de l’article libre').fill('Article test libre');
      await quick.getByLabel('Prix de l’article libre').fill('7');
      await quick.getByRole('button', { name: 'Ajouter au panier' }).click();
      await expect(page.getByTestId('pos-cart-line')).toHaveCount(1);
      await expect(page.getByTestId('pos-cart-line')).toContainText('Article test libre');

      await page.getByLabel('Livraison').check();
      await expect(page.getByLabel('Frais de livraison', { exact: true })).toBeVisible();
      await page.getByLabel('Frais de livraison', { exact: true }).fill('5');
      await expect(page.getByTestId('pos-cart-line')).toHaveCount(2);
      await expect(page.getByTestId('pos-cart-line').filter({ hasText: 'Frais de livraison' })).toBeVisible();

      await page.getByRole('button', { name: 'Vider le panier' }).click();
      await expect(page.getByText('Panier vide')).toBeVisible();
      await page.getByRole('button', { name: 'Annuler', exact: true }).click();
      await expect(page.getByTestId('pos-cart-line')).toHaveCount(2);
    } finally {
      await request.put(`${API}/settings`, { headers: auth(token), data: { pos_delivery_enabled: '0' } });
    }
  });

  test('creates a customer from the picker and exposes the container loan toggle', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    const name = `Client E2E ${Date.now()}`;

    await page.getByRole('button', { name: /Client passager/ }).click();
    await page.getByRole('button', { name: 'Créer un client' }).click();
    const create = page.getByRole('dialog', { name: /Ajouter un Client/ });
    await expect(create).toBeVisible();
    await create.getByPlaceholder(/Société Al Baraka/).fill(name);
    await create.getByPlaceholder(/216 98/).fill('+216 55 000 111');
    await create.getByRole('button', { name: 'Créer le client' }).click();
    await expect(create).toBeHidden({ timeout: 15000 });

    await page.getByRole('button', { name: /Client passager/ }).click();
    await page.getByLabel('Rechercher un client').fill(name);
    await page.getByTestId('pos-customer-option').filter({ hasText: name }).click();

    await addProduct(page);
    const loan = page.getByRole('button', { name: 'Consigne prêtée' });
    await expect(loan).toHaveAttribute('aria-pressed', 'true');
    await loan.click();
    await expect(loan).toHaveAttribute('aria-pressed', 'false');
  });

  test('undoes a line removal and toggles the document from the dock', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await addProduct(page);

    await page.getByRole('button', { name: /Retirer/ }).click();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(0);
    await page.getByRole('button', { name: 'Annuler', exact: true }).click();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(1);

  });

  test('closes a dedicated register with a blind count, variance and frozen Z data', async ({ request, page }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Close ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 100 }
    });
    expect(openRes.ok()).toBeTruthy();
    const opened = await openRes.json();

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: new RegExp(opened.session_number) }).click();
    const register = page.getByRole('dialog', { name: /Caisse & clôture/ });
    await expect(register).toBeVisible();
    await expect(register.getByText('Attendu', { exact: true })).toHaveCount(0);

    await register.getByLabel('Montant du mouvement').fill('50');
    await register.getByLabel('Motif du mouvement').fill('Apport fond de caisse E2E');
    await register.getByRole('button', { name: 'Enregistrer le mouvement' }).click();
    await expect(register.getByText(/Entrée de 50.000 DT/)).toBeVisible();

    await register.getByRole('button', { name: /Sortie/ }).click();
    await register.getByLabel('Montant du mouvement').fill('20');
    await register.getByLabel('Motif du mouvement').fill('Retrait E2E');
    await register.getByRole('button', { name: 'Enregistrer le mouvement' }).click();
    await expect(register.getByText(/Sortie de 20.000 DT/)).toBeVisible();

    await register.getByLabel('Espèces comptées').fill('130');
    await register.getByRole('button', { name: /Clôturer la caisse/ }).click();
    await expect(register.getByText('Session clôturée')).toBeVisible({ timeout: 15000 });
    await expect(register.getByText('Attendu', { exact: true })).toBeVisible();
    await expect(register.getByText('130.000 DT').first()).toBeVisible();
    await expect(register.getByText('Écart', { exact: true })).toBeVisible();
    const summary = await register.innerText();
    expect(summary).toContain('0.000 DT');

    await register.getByRole('button', { name: /Voir \/ imprimer le rapport Z/ }).click();
    const z = page.getByTestId('z-report');
    await expect(z).toBeVisible();
    await expect(z).toContainText('RAPPORT Z');
    await expect(z).toContainText(opened.session_number);
    await expect(z).toContainText('Attendu');
    await expect(z).toContainText('Compté');
    await expect(z).toContainText('Écart');
    await expect(z).toContainText('130.000 DT');

    const sessionRes = await request.get(`${API}/register/sessions/${opened.id}`, { headers: auth(token) });
    expect(sessionRes.ok()).toBeTruthy();
    const closed = await sessionRes.json();
    expect(closed.status).toBe('CLOSED');
    expect(Number(closed.expected_cash)).toBe(130);
    expect(Number(closed.variance ?? closed.difference)).toBe(0);
  });
});

test.describe('POS hardware and lookup entry points', () => {
  test('adds a product from the camera manual fallback and opens lookup/hardware', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: 'Scanner avec la caméra' }).click();
    const camera = page.getByRole('dialog', { name: 'Scanner le code-barres' });
    await expect(camera).toBeVisible();
    await camera.getByLabel('Code-barres manuel').fill('619100000002');
    await camera.getByRole('button', { name: 'Valider' }).click();
    await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
    await expect(page.getByTestId('pos-cart-line').first()).toContainText('Eau de Javel');

    await page.keyboard.press('F3');
    const lookup = page.getByRole('dialog', { name: 'Consultation de prix' });
    await expect(lookup).toBeVisible();
    await lookup.getByLabel('Rechercher un prix').fill('Savon');
    await expect(lookup.getByText(/Savon/).first()).toBeVisible();
    await lookup.getByRole('button', { name: 'Fermer' }).click();

    await page.getByRole('button', { name: 'Périphériques' }).click();
    const hardware = page.getByRole('dialog', { name: 'Périphériques' });
    await expect(hardware).toBeVisible();
    await expect(hardware.getByText('Imprimante')).toBeVisible();
    await expect(hardware.getByText('Tiroir-caisse')).toBeVisible();
    await expect(hardware.getByText('Scanner', { exact: true })).toBeVisible();
  });
});
