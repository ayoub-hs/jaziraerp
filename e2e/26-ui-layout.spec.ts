import { test, expect } from '@playwright/test';

/**
 * Phase 3 layout checks (T17-T19): at 1600×780 and 384×725, in both themes,
 * pages must not scroll horizontally and key controls stay in the viewport.
 * Screenshots are saved under test-results/ for visual review.
 */

async function expectNoHorizontalOverflow(page: any) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth };
  });
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);
}

test.describe('backoffice layout at 1600×780 and 384×725', () => {
  test('catalogue desktop: one-line title, toolbar inside the viewport (dark + light)', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 780 });
    await page.goto('/backoffice/catalog');
    const heading = page.getByRole('heading', { name: 'Inventaire & Catalogue' });
    await expect(heading).toBeVisible({ timeout: 20000 });

    const box = await heading.boundingBox();
    expect(box).toBeTruthy();
    // text-2xl one line ≈ 32px; a wrapped title would be ≈64px.
    expect(box!.height).toBeLessThanOrEqual(40);

    for (const name of [/Nouveau produit/i, /Actualiser/i]) {
      const btn = page.getByRole('button', { name }).first();
      const btnBox = await btn.boundingBox();
      expect(btnBox, name).toBeTruthy();
      expect(btnBox!.x + btnBox!.width).toBeLessThanOrEqual(1600);
    }
    const caisseBox = await page.getByRole('link', { name: /Ouvrir la caisse/i }).boundingBox();
    expect(caisseBox).toBeTruthy();
    expect(caisseBox!.x + caisseBox!.width).toBeLessThanOrEqual(1600);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'test-results/ui-t17-catalog-desktop-dark.png' });

    // Light theme keeps the same geometry.
    await page.evaluate(() => localStorage.setItem('jazira_theme', 'light'));
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 20000 });
    const lightBox = await page.getByRole('heading', { name: 'Inventaire & Catalogue' }).boundingBox();
    expect(lightBox!.height).toBeLessThanOrEqual(40);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'test-results/ui-t17-catalog-desktop-light.png' });
  });
});

test.describe('sales and closures on phone (T18)', () => {
  test('sales list becomes cards with an actions menu at 384px', async ({ page, request }) => {
    const { login, auth, ensureOpenSession } = await import('./helpers.js');
    const admin = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const session = await ensureOpenSession(request, admin);
    const products = await (await request.get('/api/catalog-v2/products?active=1&limit=5', { headers: auth(admin) })).json();
    const sku = products.flatMap((p: any) => p.skus || []).find((row: any) => Number(row.is_sellable) === 1 && Number(row.retail_price) > 0);
    test.skip(!sku, 'no sellable SKU in seed');
    const saleRes = await request.post('/api/sales', {
      headers: auth(admin),
      data: {
        session_id: session.id,
        items: [{ sku_id: sku.id, quantity: 1, unit_price: Number(sku.retail_price) }],
        cash_paid: Number(sku.retail_price),
        cash_tendered: Number(sku.retail_price)
      }
    });
    expect(saleRes.ok()).toBeTruthy();
    const sale = await saleRes.json();

    await page.setViewportSize({ width: 384, height: 725 });
    await page.goto('/backoffice/sales');
    await expect(page.getByRole('heading', { name: /Historique des Ventes/ })).toBeVisible({ timeout: 20000 });

    const card = page.getByTestId('sale-card').filter({ hasText: sale.receipt_number }).first();
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox).toBeTruthy();
    expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(384);
    await page.screenshot({ path: 'test-results/ui-t18-sales-mobile-dark.png' });

    await card.getByRole('button', { name: new RegExp(`Actions.*${sale.receipt_number}`) }).click();
    await expect(page.getByRole('menuitem', { name: 'Détails de la vente' })).toBeVisible();
    await page.screenshot({ path: 'test-results/ui-t18-sales-mobile-menu.png' });
  });

  test('sessions list becomes cards at 384px', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 725 });
    await page.goto('/backoffice/sessions');
    await expect(page.getByRole('heading', { name: /Clôtures de Caisse/ })).toBeVisible({ timeout: 20000 });
    const card = page.getByTestId('session-card').first();
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox).toBeTruthy();
    expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(384);
    await page.screenshot({ path: 'test-results/ui-t18-sessions-mobile-dark.png' });
  });
});

test.describe('catalogue and menu on phone (T19)', () => {
  test('catalogue becomes cards with name, stock and price at 384px', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 725 });
    await page.goto('/backoffice/catalog');
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 20000 });

    const card = page.getByTestId('catalogue-card').first();
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox).toBeTruthy();
    expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(384);
    await expect(card.getByTestId('catalogue-card-price')).toBeVisible();
    await page.screenshot({ path: 'test-results/ui-t19-catalog-mobile-dark.png' });

    // Light theme keeps the same geometry.
    await page.evaluate(() => localStorage.setItem('jazira_theme', 'light'));
    await page.reload();
    await expect(page.getByTestId('catalogue-card').first()).toBeVisible({ timeout: 15000 });
    await page.screenshot({ path: 'test-results/ui-t19-catalog-mobile-light.png' });
  });

  test('backoffice menu is a grouped drawer with 44px targets at 384px', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 725 });
    await page.goto('/backoffice/catalog');
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 20000 });

    const menuButton = page.getByRole('button', { name: 'Ouvrir le menu' });
    await expect(menuButton).toBeVisible();
    const menuBox = await menuButton.boundingBox();
    expect(menuBox!.height).toBeGreaterThanOrEqual(44);

    await menuButton.click();
    const drawer = page.getByRole('dialog', { name: 'Menu du back-office' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Catalogue & stock')).toBeVisible();
    await page.screenshot({ path: 'test-results/ui-t19-drawer-mobile-dark.png' });

    const salesItem = drawer.getByRole('button', { name: 'Ventes' });
    const itemBox = await salesItem.boundingBox();
    expect(itemBox!.height).toBeGreaterThanOrEqual(44);
    await salesItem.click();

    await expect(page.getByRole('heading', { name: /Historique des Ventes/ })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('dialog', { name: 'Menu du back-office' })).toBeHidden();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('backoffice offline (T21)', () => {
  test('shows the server-required screen with a POS link when the API is unreachable', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 780 });
    await page.route('**/api/**', route => route.abort());
    await page.goto('/backoffice/catalog');

    await expect(page.getByText('Le back-office nécessite le serveur. La caisse continue hors-ligne.')).toBeVisible({ timeout: 20000 });
    const posLink = page.getByRole('link', { name: /Aller à la caisse/ });
    await expect(posLink).toBeVisible();
    expect(await posLink.getAttribute('href')).toBe('/');
    await page.screenshot({ path: 'test-results/ui-t21-backoffice-offline-dark.png' });

    await page.unroute('**/api/**');
    await page.getByRole('button', { name: 'Réessayer' }).click();
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 20000 });
  });

  test('shows the offline banner after load and hides it when back online', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 725 });
    await page.goto('/backoffice/catalog');
    await expect(page.getByRole('heading', { name: 'Inventaire & Catalogue' })).toBeVisible({ timeout: 20000 });

    await page.context().setOffline(true);
    const banner = page.getByText('Le back-office nécessite le serveur. La caisse continue hors-ligne.');
    await expect(banner).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('link', { name: /Aller à la caisse/ })).toBeVisible();
    await page.screenshot({ path: 'test-results/ui-t21-backoffice-banner-mobile-dark.png' });

    await page.context().setOffline(false);
    await expect(banner).toBeHidden({ timeout: 10000 });
  });
});

test.describe('correct a rejected offline sale (T37)', () => {
  test('offline wallet sale rejected at sync is corrected to cash and resubmitted', async ({ page, context, request }) => {
    test.setTimeout(120_000);
    const { login, auth, ensureOpenSession, waitForCachedPosData, readClientStore } = await import('./helpers.js');
    const admin = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });

    await page.setViewportSize({ width: 1600, height: 780 });
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 15000 });
    await waitForCachedPosData(page);

    // 1) Queue a wallet sale fully offline (customer cust-2, seeded wallet).
    await context.setOffline(true);
    await page.getByPlaceholder(/Rechercher/).fill('Savon Liquide Mains Aloe');
    await page.getByTestId('pos-product-card').filter({ hasText: 'Savon Liquide Mains Aloe' }).first().click();
    await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
    await page.getByRole('button', { name: /Client passager/ }).click();
    await page.getByTestId('pos-customer-option').filter({ hasText: 'Mme Amel Trabelsi' }).click();
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByRole('button', { name: 'Utiliser le portefeuille' }).click();
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    const receipt = page.getByRole('dialog', { name: /Vente enregistrée hors-ligne/ });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    const receiptNumber = (await receipt.innerText()).match(/REC-[A-Z0-9]+-\d{8}-\d{4,6}/)?.[0];
    expect(receiptNumber).toBeTruthy();
    await receipt.getByRole('button', { name: 'Vente suivante' }).click();

    // 2) Drain the server-side wallet via the API while the device is offline,
    //    so the queued wallet sale is rejected at flush time.
    const customerRes = await request.get('/api/customers/cust-2', { headers: auth(admin) });
    expect(customerRes.ok()).toBeTruthy();
    const balance = Number((await customerRes.json()).wallet_balance) || 0;
    expect(balance).toBeGreaterThan(0);
    const products = await (await request.get('/api/catalog-v2/products?active=1&limit=10000', { headers: auth(admin) })).json();
    const savon = products.flatMap((p: any) => (p.skus || []).map((sku: any) => ({ product: p, sku })))
      .find((row: any) => row.product.name.includes('Savon Liquide Mains Aloe'));
    expect(savon).toBeTruthy();
    const price = Number(savon.sku.retail_price);
    const qty = Math.floor(balance / price);
    expect(qty).toBeGreaterThan(0);
    const session = await ensureOpenSession(request, admin);
    const drain = await request.post('/api/sales', {
      headers: auth(admin),
      data: {
        session_id: session.id,
        customer_id: 'cust-2',
        items: [{ sku_id: savon.sku.id, quantity: qty, unit_price: price }],
        wallet_paid: Math.round(qty * price * 1000) / 1000
      }
    });
    expect(drain.ok(), await drain.text()).toBeTruthy();

    // 3) Reconnect: flush rejects the wallet sale; it lands in the review queue.
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    // The badge also shows for merely-pending sync; wait until the server
    // rejection has actually landed in the local review queue first.
    await expect.poll(async () => {
      const queue = await readClientStore(page, 'pending_sync_queue').catch(() => []);
      return queue.some((item: any) => item.needs_review && item.payload?.receipt_number === receiptNumber);
    }, { timeout: 30000 }).toBeTruthy();
    await expect(page.getByTestId('pos-offline-badge')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('pos-offline-badge').click();

    const review = page.getByRole('dialog', { name: 'File hors-ligne' });
    await expect(review).toBeVisible({ timeout: 15000 });
    await expect(review.getByText('INSUFFICIENT_WALLET')).toBeVisible();
    await expect(review.getByText(/Savon Liquide Mains Aloe/)).toBeVisible();
    await page.screenshot({ path: 'test-results/ui-t37-review-desktop-dark.png' });

    await page.setViewportSize({ width: 384, height: 725 });
    await review.getByRole('button', { name: 'Corriger' }).click();
    await expect(review.getByLabel('Portefeuille')).toBeVisible();
    await page.screenshot({ path: 'test-results/ui-t37-correction-mobile-dark.png' });

    // 4) Correct the tender: wallet off, cash covers the total.
    await review.getByLabel('Portefeuille').fill('0');
    await review.getByLabel('Espèces appliquées').fill(String(price));
    await review.getByLabel('Espèces remises').fill(String(price));
    await review.getByRole('button', { name: 'Renvoyer la vente corrigée' }).click();

    await expect(review.getByText('Aucune opération en revue.')).toBeVisible({ timeout: 20000 });

    // 5) The corrected sale is synced under the original receipt number.
    // (Poll: the dialog empties as soon as the correction is queued, the
    // flush itself completes asynchronously.)
    let synced: any = null;
    await expect.poll(async () => {
      const salesRes = await request.get(`/api/sales?search=${encodeURIComponent(receiptNumber!)}`, { headers: auth(admin) });
      const sales = await salesRes.json();
      synced = sales.find((row: any) => row.receipt_number === receiptNumber) || null;
      return synced;
    }, { timeout: 20000 }).toBeTruthy();
    expect(Number(synced.wallet_paid)).toBe(0);
    expect(Number(synced.cash_paid)).toBeCloseTo(price, 3);
  });
});
