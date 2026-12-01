/**
 * Offline-shell smoke test (requires a built dist served by the ERP server).
 *
 *   OFFLINE_BASE_URL=http://127.0.0.1:3013 npm run ops:verify-offline-shell
 *
 * It installs the service worker on a fresh browser profile, checks that the
 * versioned cache contains the entry, the POS chunk and the shell, then
 * reloads with the network disabled. A failure here means an offline reload
 * would ask the network for a module the cached index.html references.
 */
import { chromium } from 'playwright';

const BASE_URL = (process.env.OFFLINE_BASE_URL || 'http://127.0.0.1:3013').replace(/\/$/, '');
const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();
const errors = [];
page.on('console', message => {
  if (message.type() === 'error') errors.push(message.text());
});
page.on('pageerror', error => errors.push(String(error)));

let failed = false;
const fail = message => {
  failed = true;
  console.error(`[offline-shell] FAIL: ${message}`);
};

try {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.ready), null, { timeout: 20000 });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20000 });

  const cache = await page.evaluate(async () => {
    const names = await caches.keys();
    const assets = [];
    for (const name of names) {
      const store = await caches.open(name);
      const keys = await store.keys();
      assets.push(...keys.map(request => new URL(request.url).pathname));
    }
    return {
      names,
      count: assets.length,
      hasRoot: assets.includes('/'),
      hasEntry: assets.some(path => /^\/assets\/index-.*\.js$/.test(path)),
      hasPos: assets.some(path => /^\/assets\/PosV2-.*\.js$/.test(path))
    };
  });
  console.log('[offline-shell] cache', JSON.stringify(cache));
  if (!cache.hasRoot || !cache.hasEntry || !cache.hasPos) {
    fail('the versioned cache does not contain the shell and both entry chunks');
  }

  await context.setOffline(true);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1500);

  const bodyText = await page.evaluate(() => document.body.innerText.trim());
  const moduleError = errors.find(text => /dynamically imported module|Failed to fetch/i.test(text));
  const boundary = /L’application a rencontré une erreur/.test(bodyText);

  if (moduleError) fail(`module import failed offline: ${moduleError}`);
  if (boundary) fail('the app hit its error boundary after the offline reload');
  if (!bodyText) fail('the offline reload rendered an empty page');

  if (!failed) console.log('[offline-shell] PASS: the shell and the POS chunk load offline');
} catch (err) {
  fail(err?.message || String(err));
} finally {
  await context.setOffline(false).catch(() => {});
  await browser.close();
}

process.exit(failed ? 1 : 0);
