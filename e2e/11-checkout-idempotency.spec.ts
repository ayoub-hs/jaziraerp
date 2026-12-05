import { test, expect, type Page } from '@playwright/test';
import { API, auth, login, waitForEmptyOutbox, openCartOptions } from './helpers.js';

const PRODUCT = 'Eau de Javel Désinfectante Concentrée';

async function addProduct(page: Page) {
  await page.getByPlaceholder(/Rechercher/).fill(PRODUCT);
  const card = page.getByTestId('pos-product-card').filter({ hasText: PRODUCT }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
}

async function countSales(request: any, token: string, sessionId: string): Promise<number> {
  const res = await request.get(`${API}/sales?session_id=${sessionId}&limit=500`, { headers: auth(token) });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).length;
}

test.describe('Checkout idempotency under double submit, reload and flaky network', () => {
  test('an aborted FACTURE response is resolved by intent instead of creating a second sale', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Facture Idem ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 0 }
    });
    expect(openRes.ok()).toBeTruthy();
    const session = await openRes.json();

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: new RegExp(session.session_number) }).click();
    await page.getByRole('dialog', { name: /Caisse & clôture/ }).getByRole('button', { name: 'Fermer', exact: true }).last().click();

    await addProduct(page);
    await openCartOptions(page);
    await page.getByRole('button', { name: 'Facture', exact: true }).click();
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');

    // Send the request to the server, then lose the response.
    await page.route('**/api/sales', async route => {
      await route.fetch();
      await route.abort('failed');
    }, { times: 1 });

    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
    await expect(receipt).toBeVisible({ timeout: 20000 });
    await expect(receipt).not.toContainText('hors-ligne');
    const receiptNumber = (await receipt.innerText()).match(/REC-[A-Z0-9]+-\d{8}-\d{4,6}/)?.[0];
    await receipt.getByRole('button', { name: 'Vente suivante' }).click();

    expect(await countSales(request, token, session.id)).toBe(1);
    if (receiptNumber) {
      const rows = await request.get(`${API}/sales?search=${encodeURIComponent(receiptNumber)}`, {
        headers: auth(token)
      });
      const sale = (await rows.json()).find((row: any) => row.receipt_number === receiptNumber);
      expect(sale?.document_type).toBe('FACTURE');
    }
  });

  test('double click, double fast-cash, reload mid-checkout and an aborted POST create exactly one sale each', async ({ page, request, context }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Idem ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 0 }
    });
    expect(openRes.ok()).toBeTruthy();
    const session = await openRes.json();

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: new RegExp(session.session_number) }).click();
    await page.getByRole('dialog', { name: /Caisse & clôture/ }).getByRole('button', { name: 'Fermer', exact: true }).last().click();

    // 1. Double click the cash validation button.
    await addProduct(page);
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    const pay = page.getByRole('button', { name: 'Valider et ouvrir le tiroir' });
    await Promise.allSettled([pay.click({ force: true }), pay.click({ force: true })]);
    await expect(page.getByRole('dialog', { name: /Vente enregistrée/ })).toBeVisible({ timeout: 15000 });
    await page.getByRole('dialog', { name: /Vente enregistrée/ }).getByRole('button', { name: 'Vente suivante' }).click();
    expect(await countSales(request, token, session.id)).toBe(1);

    // 2. Double-click the fast-cash button (same fastCash path).
    await addProduct(page);
    const fast = page.getByRole('button', { name: /Encaissement rapide/ });
    await expect(fast).toBeEnabled();
    await Promise.allSettled([fast.click({ force: true }), fast.click({ force: true })]);
    await expect(page.getByRole('dialog', { name: /Vente enregistrée/ })).toBeVisible({ timeout: 15000 });
    await page.getByRole('dialog', { name: /Vente enregistrée/ }).getByRole('button', { name: 'Vente suivante' }).click();
    expect(await countSales(request, token, session.id)).toBe(2);

    // 3. Reload while the checkout is open: the draft survives, no sale is sent.
    await addProduct(page);
    await page.waitForFunction(() =>
      Object.keys(localStorage).some(key => key.startsWith('jazira_pos_draft_v2:'))
    );
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await expect(page.getByRole('dialog', { name: 'Encaisser la vente' })).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('pos-cart-line')).toHaveCount(1, { timeout: 15000 });
    expect(await countSales(request, token, session.id)).toBe(2);

    // 4. Abort the POST once: the POS queues the completed sale offline.
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    await page.route('**/api/sales', route => route.abort('failed'), { times: 1 });
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    const offlineReceipt = page.getByRole('dialog', { name: /Vente enregistrée hors-ligne/ });
    await expect(offlineReceipt).toBeVisible({ timeout: 15000 });
    await offlineReceipt.getByRole('button', { name: /Vente suivante|Fermer/ }).first().click();
    await waitForEmptyOutbox(page, 30000);
    // Offline receipts may land on the device session; wait for the server copy.
    await expect.poll(
      async () => {
        const res = await request.get(`${API}/sales?limit=500`, { headers: auth(token) });
        const rows = await res.json();
        return rows.filter((sale: any) => String(sale.receipt_number).includes('REC-')).length;
      },
      { timeout: 30000 }
    ).toBeGreaterThanOrEqual(3);
    expect(await countSales(request, token, session.id)).toBe(3);
  });

  test('a hung sale POST falls back to the offline outbox instead of blocking the receipt', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Hung ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 0 }
    });
    expect(openRes.ok()).toBeTruthy();
    const session = await openRes.json();

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: new RegExp(session.session_number) }).click();
    await page.getByRole('dialog', { name: /Caisse & clôture/ }).getByRole('button', { name: 'Fermer', exact: true }).last().click();

    await addProduct(page);
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');

    // navigator.onLine stays true, but the request never answers. Without the
    // POST timeout the receipt waits for the browser/network timeout.
    await page.route('**/api/sales', () => new Promise(() => {}));
    const started = Date.now();
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    const offlineReceipt = page.getByRole('dialog', { name: /Vente enregistrée hors-ligne/ });
    await expect(offlineReceipt).toBeVisible({ timeout: 15000 });
    expect(Date.now() - started).toBeLessThan(10000);

    await page.unroute('**/api/sales');
    await expect(offlineReceipt).toContainText('hors-ligne');
  });
});
