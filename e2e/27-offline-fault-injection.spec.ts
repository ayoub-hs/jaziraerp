import { test, expect } from '@playwright/test';
import {
  API,
  auth,
  login,
  readClientStore,
  waitForCachedPosData,
  waitForEmptyOutbox
} from './helpers.js';

/**
 * Phase 5 closure P5.4 — controlled offline fault injection on disposable
 * browser profiles against the seeded E2E database (never data/erp.sqlite):
 *  1. two tabs queueing sales offline concurrently (shared IndexedDB outbox)
 *  2. storage-full (QuotaExceededError) injected at the pending_sync_queue
 *     store boundary during an offline checkout
 *  3. app update (reload + service-worker/cache wipe) with a sale pending
 */

const PRODUCT = 'Eau de Javel Désinfectante Concentrée';

async function queueOfflineSaleViaUi(page: any): Promise<string> {
  await page.getByPlaceholder(/Rechercher/).fill(PRODUCT);
  await page.getByTestId('pos-product-card').filter({ hasText: PRODUCT }).first().click();
  await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
  await page.getByRole('button', { name: /Encaisser/ }).click();
  await page.getByLabel('Montant espèces').fill('100');
  await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
  const receipt = page.getByRole('dialog', { name: /Vente enregistrée hors-ligne/ });
  await expect(receipt).toBeVisible({ timeout: 20000 });
  const receiptNumber = (await receipt.innerText()).match(/REC-[A-Z0-9]+-\d{8}-\d{4,6}/)?.[0];
  expect(receiptNumber).toBeTruthy();
  await receipt.getByRole('button', { name: 'Vente suivante' }).click();
  return receiptNumber!;
}

async function findSaleByReceipt(request: any, admin: string, receiptNumber: string): Promise<any> {
  const res = await request.get(`${API}/sales?search=${encodeURIComponent(receiptNumber)}`, { headers: auth(admin) });
  expect(res.ok()).toBeTruthy();
  const rows = await res.json();
  return rows.find((row: any) => row.receipt_number === receiptNumber) || null;
}

test.describe('offline fault injection (P5.4)', () => {
  test('two tabs queue offline sales independently and both sync exactly once', async ({ page, context, request }) => {
    test.setTimeout(180_000);
    const admin = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    await page.setViewportSize({ width: 1600, height: 780 });
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await waitForCachedPosData(page);

    const before = (await (await request.get(`${API}/catalog-v2/products?active=1&limit=10000`, { headers: auth(admin) })).json())
      .flatMap((p: any) => (p.skus || []).map((sku: any) => ({ product: p, sku })))
      .find((row: any) => row.product.name.includes(PRODUCT));
    expect(before).toBeTruthy();
    const stockBefore = Number(before.sku.stock_quantity);

    // Both tabs are opened while online (the realistic two-tab setup);
    // the network drops afterwards, with both shells already loaded.
    const tabB = await context.newPage();
    await tabB.setViewportSize({ width: 1600, height: 780 });
    await tabB.goto('/');
    await expect(tabB.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await waitForCachedPosData(tabB);

    await context.setOffline(true);
    const receiptA = await queueOfflineSaleViaUi(page);
    const receiptB = await queueOfflineSaleViaUi(tabB);
    expect(receiptB).not.toBe(receiptA);

    const queue = await readClientStore(page, 'pending_sync_queue');
    expect(queue.filter((item: any) => item.action_type === 'SALE')).toHaveLength(2);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitForEmptyOutbox(page);

    expect(await findSaleByReceipt(request, admin, receiptA)).toBeTruthy();
    expect(await findSaleByReceipt(request, admin, receiptB)).toBeTruthy();

    const after = (await (await request.get(`${API}/catalog-v2/products?active=1&limit=10000`, { headers: auth(admin) })).json())
      .flatMap((p: any) => (p.skus || []).map((sku: any) => ({ product: p, sku })))
      .find((row: any) => row.product.name.includes(PRODUCT));
    expect(Number(after.sku.stock_quantity)).toBe(stockBefore - 2);
  });

  test('storage-full during offline checkout queues nothing and leaves local stock untouched', async ({ page, context }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1600, height: 780 });
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await waitForCachedPosData(page);

    const slusBefore = await readClientStore(page, 'skus');
    const targetBefore = slusBefore.find((row: any) => String(row.name || row.product_name || '').includes(PRODUCT));
    expect(targetBefore).toBeTruthy();

    // Fault injection: the outbox store refuses writes with QuotaExceededError.
    await page.evaluate(() => {
      const proto: any = IDBObjectStore.prototype as any;
      (window as any).__p54origAdd = proto.add;
      proto.add = function (...args: any[]) {
        if ((this as any).name === 'pending_sync_queue') {
          const err: any = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        return (window as any).__p54origAdd.apply(this, args);
      };
    });

    await context.setOffline(true);
    await page.getByPlaceholder(/Rechercher/).fill(PRODUCT);
    await page.getByTestId('pos-product-card').filter({ hasText: PRODUCT }).first().click();
    await expect(page.getByTestId('pos-cart-line').first()).toBeVisible();
    await page.getByRole('button', { name: /Encaisser/ }).click();
    await page.getByLabel('Montant espèces').fill('100');
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();

    // The failure must be visible to the cashier (error dialog or notice).
    await expect.poll(async () => {
      const text = await page.evaluate(() => document.body.innerText);
      return /quota|erreur|impossible|échec/i.test(text);
    }, { timeout: 20000 }).toBe(true);

    const queue = await readClientStore(page, 'pending_sync_queue');
    expect(queue.filter((item: any) => item.action_type === 'SALE')).toHaveLength(0);

    const skusAfter = await readClientStore(page, 'skus');
    const targetAfter = skusAfter.find((row: any) => row.id === targetBefore.id);
    expect(Number(targetAfter.stock_quantity)).toBe(Number(targetBefore.stock_quantity));

    // Removing the fault restores normal offline queueing.
    await page.evaluate(() => {
      (IDBObjectStore.prototype as any).add = (window as any).__p54origAdd;
    });
    await context.setOffline(false);
  });

  test('pending offline sale survives an app update (reload + SW/cache wipe) and then syncs once', async ({ page, context, request }) => {
    test.setTimeout(180_000);
    const admin = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    await page.setViewportSize({ width: 1600, height: 780 });
    await page.goto('/');
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
    await waitForCachedPosData(page);

    await context.setOffline(true);
    const receiptNumber = await queueOfflineSaleViaUi(page);

    // Simulate an app update: hold the flush off with a route abort, then
    // unregister the service worker, wipe caches and reload the shell.
    // The IndexedDB outbox must survive untouched.
    await page.route('**/api/sync/flush', route => route.abort());
    await context.setOffline(false);
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    });
    await page.reload();
    await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });

    const queue = await readClientStore(page, 'pending_sync_queue');
    const survived = queue.find((item: any) => item.payload?.receipt_number === receiptNumber);
    expect(survived).toBeTruthy();

    await page.unroute('**/api/sync/flush');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitForEmptyOutbox(page);
    // The outbox drains in the same local transaction that records the
    // reconciliation; poll briefly for the server row to be visible.
    let found: any = null;
    await expect.poll(async () => {
      found = await findSaleByReceipt(request, admin, receiptNumber);
      return found;
    }, { timeout: 20000 }).toBeTruthy();
    expect(found).toBeTruthy();
  });
});
