import { test, expect, type Page } from '@playwright/test';
import { API, auth, login, readClientStore, waitForCachedPosData, waitForEmptyOutbox } from './helpers.js';

const PRODUCT = 'Eau de Javel Désinfectante Concentrée';

async function addProduct(page: Page) {
  await page.getByPlaceholder(/Rechercher/).fill(PRODUCT);
  const card = page.getByTestId('pos-product-card').filter({ hasText: PRODUCT }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
}

async function cachedSku(page: Page, productName: string): Promise<any> {
  const rows = await readClientStore(page, 'skus');
  return rows.find((row: any) => String(row.product_name || '').includes(productName));
}

async function localStock(page: Page, skuId: string): Promise<number> {
  const rows = await readClientStore(page, 'skus');
  const row = rows.find((item: any) => item.id === skuId);
  return Number(row?.stock_quantity) || 0;
}

async function serverStock(request: any, token: string, skuId: string): Promise<number> {
  const res = await request.get(`${API}/pos/bootstrap`, { headers: auth(token) });
  expect(res.ok(), await res.text()).toBeTruthy();
  const body = await res.json();
  for (const product of body.products || []) {
    for (const sku of product.skus || []) {
      if (sku.id === skuId) return Number(sku.stock_quantity) || 0;
    }
  }
  throw new Error(`SKU ${skuId} absent from the POS bootstrap`);
}

test.describe('POS cache and stock integrity', () => {
  test('an online sale patches local stock once and a reload never decrements twice', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Cache ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 0 }
    });
    expect(openRes.ok()).toBeTruthy();
    const session = await openRes.json();

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: new RegExp(session.session_number) }).click();
    await page.getByRole('dialog', { name: /Caisse & clôture/ }).getByRole('button', { name: 'Fermer', exact: true }).last().click();

    // Wait for the first guarded snapshot to mirror the server into IndexedDB.
    await expect.poll(async () => Boolean((await cachedSku(page, PRODUCT))?.id), { timeout: 20000 }).toBe(true);
    const sku = await cachedSku(page, PRODUCT);
    expect(sku?.id).toBeTruthy();
    const beforeServer = await serverStock(request, token, sku.id);
    await expect.poll(() => localStock(page, sku.id), { timeout: 20000 }).toBe(beforeServer);
    await expect(page.getByTestId('pos-offline-ready')).toBeVisible();

    await addProduct(page);
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    const receipt = page.getByRole('dialog', { name: /Vente enregistrée/ });
    await expect(receipt).toBeVisible({ timeout: 20000 });
    await expect(receipt).not.toContainText('hors-ligne');
    await receipt.getByRole('button', { name: /Vente suivante/ }).click();

    // The local patch and the server sale both move stock by exactly one unit.
    await expect.poll(() => localStock(page, sku.id), { timeout: 20000 }).toBe(beforeServer - 1);
    await expect.poll(() => serverStock(request, token, sku.id), { timeout: 20000 }).toBe(beforeServer - 1);

    // A reload paints the cache first; the background snapshot must not apply
    // the same sale a second time.
    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await expect.poll(() => localStock(page, sku.id), { timeout: 20000 }).toBe(beforeServer - 1);
    await expect.poll(() => localStock(page, sku.id), { timeout: 2000 }).toBe(beforeServer - 1);

    const applied = await readClientStore(page, 'applied_sales');
    expect(applied.length).toBe(1);
    const intents = await readClientStore(page, 'checkout_intent');
    expect(intents).toHaveLength(0);
    const meta = await readClientStore(page, 'sync_meta');
    const seq = meta.find((row: any) => row.key === 'local_sale_seq');
    expect(Number(seq?.value)).toBeGreaterThanOrEqual(2); // submit + local patch
    await waitForEmptyOutbox(page);
  });

  test('a tab reload after a committed-but-aborted sale flushes once and never double-decrements', async ({ page, request }) => {
    const token = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const counter = `E2E Crash ${Date.now()}`;
    const openRes = await request.post(`${API}/register/open`, {
      headers: auth(token),
      data: { counter_name: counter, opening_cash: 0 }
    });
    expect(openRes.ok()).toBeTruthy();
    const session = await openRes.json();

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: new RegExp(session.session_number) }).click();
    await page.getByRole('dialog', { name: /Caisse & clôture/ }).getByRole('button', { name: 'Fermer', exact: true }).last().click();

    await expect.poll(async () => Boolean((await cachedSku(page, PRODUCT))?.id), { timeout: 20000 }).toBe(true);
    const sku = await cachedSku(page, PRODUCT);
    const beforeServer = await serverStock(request, token, sku.id);

    // The server commits, then the response is lost: the POS queues the sale
    // locally. The first background flush is aborted so the queue survives
    // until the reload (simulating a tab that dies before reconciling).
    await addProduct(page);
    await page.route('**/api/sales', async route => {
      await route.fetch();
      await route.abort('failed');
    }, { times: 1 });
    await page.route('**/api/sync/flush', route => route.abort('failed'), { times: 1 });
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    const offlineReceipt = page.getByRole('dialog', { name: /Vente enregistrée hors-ligne/ });
    await expect(offlineReceipt).toBeVisible({ timeout: 20000 });
    await offlineReceipt.getByRole('button', { name: /Vente suivante|Fermer/ }).first().click();

    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await waitForEmptyOutbox(page, 30000);

    const salesRes = await request.get(`${API}/sales?session_id=${session.id}&limit=500`, {
      headers: auth(token)
    });
    expect(salesRes.ok()).toBeTruthy();
    expect(await salesRes.json()).toHaveLength(1);

    await expect.poll(() => serverStock(request, token, sku.id), { timeout: 20000 }).toBe(beforeServer - 1);
    await expect.poll(() => localStock(page, sku.id), { timeout: 20000 }).toBe(beforeServer - 1);
    const intents = await readClientStore(page, 'checkout_intent');
    expect(intents).toHaveLength(0);
  });

  test('a 304 warm refresh skips the catalogue cache write', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await waitForCachedPosData(page);
    await expect.poll(
      () => page.evaluate(() => localStorage.getItem('jazira_pos_catalog_etag')),
      { timeout: 10000 }
    ).toBeTruthy();

    const revBefore = await readClientStore(page, 'sync_meta');
    const before = Number(revBefore.find((row: any) => row.key === 'catalog_rev')?.value || 0);
    expect(before).toBeGreaterThan(0);

    const etagRequest = page.waitForRequest(request =>
      request.url().includes('/api/pos/bootstrap') && Boolean(request.headers()['if-none-match'])
    );
    const notModified = page.waitForResponse(response =>
      response.url().includes('/api/pos/bootstrap') && response.status() === 304,
      { timeout: 20000 }
    );

    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    expect((await etagRequest).headers()['if-none-match']).toBeTruthy();
    await notModified;
    await page.waitForTimeout(500);

    const revAfter = await readClientStore(page, 'sync_meta');
    const after = Number(revAfter.find((row: any) => row.key === 'catalog_rev')?.value || 0);
    expect(after).toBe(before);
  });

  test('loads the self-hosted fonts without an external font request', async ({ page }) => {
    const externalFontRequests: string[] = [];
    page.on('request', request => {
      const url = request.url();
      if (/fonts\.(googleapis|gstatic)\.com/.test(url)) externalFontRequests.push(url);
    });

    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px Inter'))).toBe(true);
    expect(await page.evaluate(() => document.fonts.check('16px "Plus Jakarta Sans"'))).toBe(true);
    expect(externalFontRequests).toEqual([]);
  });

  test('the cached catalogue paints while the snapshot request is still in flight', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await expect.poll(async () => (await readClientStore(page, 'skus')).length, { timeout: 20000 }).toBeGreaterThan(0);

    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/pos/bootstrap', async route => {
      await gate;
      await route.continue();
    });

    await page.reload();
    // The IndexedDB mirror is interactive before the gated snapshot resolves.
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 5000 });
    release();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
  });
});
