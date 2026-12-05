import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const API = '/api';

export async function login(
  request: APIRequestContext,
  body: Record<string, unknown>
): Promise<string> {
  const res = await request.post(`${API}/auth/session`, { data: body });
  expect(res.ok(), `login failed: ${res.status()} ${await res.text()}`).toBeTruthy();
  const data = await res.json();
  expect(data.token).toBeTruthy();
  return data.token as string;
}

export function auth(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/** Returns an open register session, opening a dedicated one if necessary. */
export async function ensureOpenSession(
  request: APIRequestContext,
  token: string
): Promise<{ id: string; created: boolean }> {
  const sessionsRes = await request.get(`${API}/register/sessions`, { headers: auth(token) });
  expect(sessionsRes.ok()).toBeTruthy();
  const sessions = await sessionsRes.json();
  const open = sessions.find((session: any) => session.status === 'OPEN');
  if (open?.id) return { id: open.id, created: false };

  const res = await request.post(`${API}/register/open`, {
    headers: auth(token),
    data: { counter_name: `E2E ${Date.now()}`, opening_cash: 0 }
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  return { id: (await res.json()).id, created: true };
}

/** Loads the POS and recovers once from a transient lazy-chunk fetch failure. */
export async function openCartOptions(page: Page): Promise<void> {
  const options = page.getByRole('button', { name: /^Options/ }).first();
  if (await options.isVisible().catch(() => false)) {
    await options.click();
  }
}

export async function gotoPos(page: Page): Promise<void> {
  await page.goto('/');
  const retry = page.getByRole('button', { name: 'Réessayer' });
  if (await retry.isVisible().catch(() => false)) {
    await retry.click();
  }
  await expect(page.getByTestId('pos-product-card').first()).toBeVisible({ timeout: 20000 });
}

/** Reads a Dexie/IndexedDB store used by the offline POS. */
export async function readClientStore(page: Page, storeName: string): Promise<any[]> {
  // Do not open a raw connection while Dexie may still be upgrading the DB.
  await page.waitForFunction(() => (window as any).__jaziraPosCacheReady === true, null, { timeout: 5000 }).catch(() => {});
  return page.evaluate(async name => {
    return await new Promise<any[]>((resolve, reject) => {
      const request = indexedDB.open('AlJaziraERP_ClientDB');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(name)) {
          db.close();
          resolve([]);
          return;
        }
        const tx = db.transaction(name, 'readonly');
        const getAll = tx.objectStore(name).getAll();
        getAll.onsuccess = () => { db.close(); resolve(getAll.result); };
        getAll.onerror = () => { db.close(); reject(getAll.error); };
      };
    });
  }, storeName);
}

/** Waits until the local outbox is empty (sync flush reconciled everything). */
export async function waitForEmptyOutbox(page: Page, timeout = 20000): Promise<void> {
  await page.waitForFunction(() => (window as any).__jaziraPosCacheReady === true, null, { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(async () => {
    return await new Promise<boolean>(resolve => {
      const request = indexedDB.open('AlJaziraERP_ClientDB');
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('pending_sync_queue')) {
          db.close();
          resolve(true);
          return;
        }
        const tx = db.transaction('pending_sync_queue', 'readonly');
        const count = tx.objectStore('pending_sync_queue').count();
        count.onsuccess = () => { db.close(); resolve(count.result === 0); };
        count.onerror = () => { db.close(); resolve(false); };
      };
    });
  }, null, { timeout });
}

export async function waitForCachedPosData(page: Page, timeout = 15000): Promise<void> {
  // The app signals this only after the guarded cache write. Opening the raw
  // DB before the v8 upgrade completes blocks the upgrade and the cache write.
  await page.waitForFunction(() => (window as any).__jaziraPosCacheReady === true, null, { timeout });
  await page.waitForFunction(async () => {
    return await new Promise<boolean>(resolve => {
      const request = indexedDB.open('AlJaziraERP_ClientDB');
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('tax_catalog') || !db.objectStoreNames.contains('skus')) {
          db.close();
          resolve(false);
          return;
        }
        const tx = db.transaction(['tax_catalog', 'skus'], 'readonly');
        const tax = tx.objectStore('tax_catalog').count();
        const skus = tx.objectStore('skus').count();
        let taxCount = 0;
        let skuCount = 0;
        const done = () => { db.close(); resolve(taxCount > 0 && skuCount > 0); };
        const fail = () => { db.close(); resolve(false); };
        tax.onsuccess = () => { taxCount = tax.result; if (skuCount) done(); };
        skus.onsuccess = () => { skuCount = skus.result; if (taxCount) done(); };
        tax.onerror = fail;
        skus.onerror = fail;
      };
    });
  }, null, { timeout });
}
