/**
 * WP9E4 — real-browser 5k POS measurement on a throwaway UUID-seeded DB.
 *
 *   npm run build
 *   npx tsx scripts/measure-pos-5k.ts
 *
 * Seeds 5,000 UUID SKUs into /tmp/opencode/pos-5k-measure, starts the built
 * server on a free port, drives the real POS with Playwright (no Vite), and
 * prints:
 *   - cold/warm first card, cache-write duration, DOM cards
 *   - search total + post-debounce, add-to-cart, checkout
 *   - raw/gzip bootstrap sizes (gzip is information only)
 *
 * It never opens data/erp.sqlite and removes the throwaway database on success.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { performance } from 'perf_hooks';

const ROOT = path.resolve(import.meta.dirname, '..');
const WORK_DIR = '/tmp/opencode/pos-5k-measure';
const DB_PATH = process.env.MEASURE_DB || path.join(WORK_DIR, `erp-5k-uuid-${Date.now()}.sqlite`);
const SKIP_SEED = process.env.MEASURE_SKIP_SEED === '1';
const PORT = Number(process.env.MEASURE_PORT || 3107);
const BASE = `http://127.0.0.1:${PORT}`;
const SKU_COUNT = 5000;

process.env.DATABASE_PATH = DB_PATH;
process.env.HARDWARE_DISABLED = '1';

const { seedDevDatabase } = await import('../scripts/seed_dev.js');
const { getDb } = await import('../server/db/index.js');
const { seedSku } = await import('../tests/fixtures/catalogV2.js');
const { chromium } = await import('@playwright/test');

function log(message: string) {
  console.log(`[5k] ${message}`);
}

async function waitForHealth(timeoutMs = 60_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // Server is still booting.
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Server did not become healthy.');
}

function readMark(page: any, name: string): Promise<Array<{ startTime: number; duration: number }>> {
  return page.evaluate((markName: string) =>
    performance.getEntriesByName(markName, 'mark').map(entry => ({
      startTime: entry.startTime,
      duration: entry.duration
    })), name);
}

function readMeasure(page: any, name: string): Promise<Array<{ startTime: number; duration: number }>> {
  return page.evaluate((measureName: string) =>
    performance.getEntriesByName(measureName, 'measure').map(entry => ({
      startTime: entry.startTime,
      duration: entry.duration
    })), name);
}

async function main() {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  if (!SKIP_SEED) {
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(DB_PATH + suffix); } catch {}
    }
    log(`seeding ${SKU_COUNT} UUID SKUs at ${DB_PATH}`);
    seedDevDatabase(DB_PATH);
    const seedStarted = performance.now();
    const db = getDb(DB_PATH);
    for (let index = 1; index <= SKU_COUNT; index += 1) {
      const productId = crypto.randomUUID();
      const skuId = crypto.randomUUID();
      seedSku(db, {
        productId,
        skuId,
        productName: `Produit UUID ${String(index).padStart(4, '0')}`,
        variantLabel: null,
        retailPrice: 10,
        wholesalePrice: 8,
        costReference: 4,
        stockQty: 100,
        stockCost: 4,
        barcodes: [{ barcode: `619${String(9_000_000_000 + index)}`, isPrimary: true }]
      });
    }
    db.close();
    log(`seed done in ${(performance.now() - seedStarted).toFixed(0)} ms`);
  } else {
    log(`reusing database ${DB_PATH}`);
  }

  const server = spawn('npx', ['tsx', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      DATABASE_PATH: DB_PATH,
      HOST: '127.0.0.1',
      PORT: String(PORT),
      NODE_ENV: 'production',
      HARDWARE_DISABLED: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout?.on('data', chunk => {
    const text = String(chunk).trim();
    if (text) console.log(`[server] ${text}`);
  });
  server.stderr?.on('data', chunk => {
    const text = String(chunk).trim();
    if (text) console.error(`[server] ${text}`);
  });

  let browser: any = null;
  try {
    await waitForHealth();

    const loginRes = await fetch(`${BASE}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '0000', cashier_id: 'cashier-admin' })
    });
    if (!loginRes.ok) throw new Error(`Login failed: ${loginRes.status} ${await loginRes.text()}`);
    const login = await loginRes.json() as any;
    const token = String(login.token || '');
    if (!token) throw new Error('Login did not return a token.');

    const sessionRes = await fetch(`${BASE}/api/register/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ counter_name: `5K Measurement ${Date.now()}`, opening_cash: 0 })
    });
    if (!sessionRes.ok && sessionRes.status !== 409) {
      throw new Error(`Register open failed: ${sessionRes.status} ${await sessionRes.text()}`);
    }

    // Bootstrap sizes (gzip is information only).
    const bootstrapRes = await fetch(`${BASE}/api/pos/bootstrap`, {
      headers: { Authorization: `Bearer ${token}`, 'Accept-Encoding': 'gzip' }
    });
    if (!bootstrapRes.ok) throw new Error(`Bootstrap failed: ${bootstrapRes.status}`);
    const bootstrapJson = await bootstrapRes.text();
    const rawBytes = Buffer.byteLength(bootstrapJson);
    const gzipBytes = zlib.gzipSync(bootstrapJson).length;

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    await context.addInitScript(({ authToken, cashierSession }) => {
      try {
        localStorage.setItem('aljazira_admin_token', authToken);
        localStorage.setItem('aljazira_admin_session', JSON.stringify(cashierSession));
      } catch {
        // about:blank and restricted origins ignore storage.
      }
      (window as any).__posBoot = performance.now();
    }, { authToken: token, cashierSession: login.session });
    const page = await context.newPage();
    page.on('console', (message: any) => {
      if (message.type() === 'error') console.error(`[browser] ${message.text()}`);
    });

    log('cold load');
    const coldStarted = Date.now();
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="pos-product-card"]').first().waitFor({ state: 'visible', timeout: 30_000 });
    const coldWallMs = Date.now() - coldStarted;
    await page.waitForFunction(() => performance.getEntriesByName('pos-cache-write').length > 0, null, { timeout: 30_000 });

    const coldMarks = {
      boot: await page.evaluate(() => (window as any).__posBoot || 0),
      first: await readMark(page, 'pos-first-card'),
      cacheReady: await readMark(page, 'pos-cache-ready'),
      cacheWrite: await readMeasure(page, 'pos-cache-write'),
      fetchStart: await readMark(page, 'pos-snapshot-fetch-start'),
      fetchEnd: await readMark(page, 'pos-snapshot-fetch-end'),
      validated: await readMark(page, 'pos-snapshot-validated')
    };
    const coldFirstCardMs = coldMarks.first[0]
      ? Math.max(0, coldMarks.first[0].startTime - coldMarks.boot)
      : coldWallMs;
    const coldCacheWriteMs = coldMarks.cacheWrite.at(-1)?.duration ?? null;
    const coldDomCards = await page.locator('[data-testid="pos-product-card"]').count();
    log(`cold first card ${Math.round(coldFirstCardMs)} ms (wall ${coldWallMs} ms), cache write ${coldCacheWriteMs?.toFixed?.(0) ?? '?'} ms, cards ${coldDomCards}`);

    log('warm load');
    const warmStarted = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="pos-product-card"]').first().waitFor({ state: 'visible', timeout: 30_000 });
    const warmWallMs = Date.now() - warmStarted;
    await page.waitForFunction(() => performance.getEntriesByName('pos-first-card').length > 0, null, { timeout: 30_000 });
    const warmMarks = {
      first: await readMark(page, 'pos-first-card'),
      cacheReady: await readMark(page, 'pos-cache-ready'),
      cacheReadStart: await readMark(page, 'pos-cache-read-start'),
      cacheRead: await readMark(page, 'pos-cache-read'),
      cacheGrouped: await readMark(page, 'pos-cache-grouped')
    };
    const warmFirstCardMs = warmMarks.first[0] && warmMarks.cacheReady[0]
      ? Math.max(0, warmMarks.first[0].startTime - warmMarks.cacheReady[0].startTime)
      : null;
    await page.waitForFunction(() => performance.getEntriesByName('pos-cache-write').length > 0, null, { timeout: 30_000 });
    const warmCacheWriteMs = (await readMeasure(page, 'pos-cache-write')).at(-1)?.duration ?? null;
    log(`warm first card ${warmFirstCardMs === null ? '?' : Math.round(warmFirstCardMs)} ms (wall ${warmWallMs} ms), cache write ${warmCacheWriteMs === null ? '?' : Math.round(warmCacheWriteMs)} ms`);

    log('search');
    const searchInput = page.getByPlaceholder(/Rechercher/);
    const searchStarted = Date.now();
    await searchInput.fill('Produit UUID 4999');
    await page.locator('[data-testid="pos-product-card"]').filter({ hasText: 'Produit UUID 4999' }).first()
      .waitFor({ state: 'visible', timeout: 10_000 });
    const searchTotalMs = Date.now() - searchStarted;
    const searchAfterDebounceMs = Math.max(0, searchTotalMs - 150);
    const searchDomCards = await page.locator('[data-testid="pos-product-card"]').count();
    log(`search ${searchTotalMs} ms total, ${searchAfterDebounceMs} ms after debounce, cards ${searchDomCards}`);

    await searchInput.fill('');
    await page.locator('[data-testid="pos-product-card"]').first().waitFor({ state: 'visible' });

    log('add to cart');
    const addStarted = Date.now();
    await page.locator('[data-testid="pos-product-card"]').first().click();
    await page.getByTestId('pos-cart-line').first().waitFor({ state: 'visible', timeout: 5_000 });
    const addToCartMs = Date.now() - addStarted;
    log(`add to cart ${addToCartMs} ms`);

    log('checkout');
    const checkoutStarted = Date.now();
    await page.getByTestId('pos-cart-checkout').click();
    await page.getByRole('dialog', { name: 'Encaisser la vente' }).waitFor({ state: 'visible', timeout: 5_000 });
    const checkoutOpenMs = Date.now() - checkoutStarted;
    await page.getByLabel('Montant espèces').fill('100');
    const saleStarted = Date.now();
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    await page.getByRole('dialog', { name: /Vente enregistrée/ }).waitFor({ state: 'visible', timeout: 20_000 });
    const checkoutCompleteMs = Date.now() - saleStarted;
    log(`checkout open ${checkoutOpenMs} ms, complete ${checkoutCompleteMs} ms`);

    const results = {
      measured_at: new Date().toISOString(),
      database: DB_PATH,
      skus: SKU_COUNT,
      cold_wall_ms: coldWallMs,
      cold_first_card_ms: Math.round(coldFirstCardMs),
      cold_cache_write_ms: coldCacheWriteMs === null ? null : Math.round(coldCacheWriteMs),
      cold_boot_to_fetch_ms: coldMarks.fetchStart[0]
        ? Math.round(coldMarks.fetchStart[0].startTime - coldMarks.boot)
        : null,
      cold_fetch_ms: coldMarks.fetchStart[0] && coldMarks.fetchEnd[0]
        ? Math.round(coldMarks.fetchEnd[0].startTime - coldMarks.fetchStart[0].startTime)
        : null,
      cold_fetch_to_validated_ms: coldMarks.fetchEnd[0] && coldMarks.validated[0]
        ? Math.round(coldMarks.validated[0].startTime - coldMarks.fetchEnd[0].startTime)
        : null,
      cold_validated_to_first_ms: coldMarks.validated[0] && coldMarks.first[0]
        ? Math.round(coldMarks.first[0].startTime - coldMarks.validated[0].startTime)
        : null,
      cold_cache_write_start_after_validated_ms: coldMarks.validated[0] && coldMarks.cacheWrite[0]
        ? Math.round(coldMarks.cacheWrite[0].startTime - coldMarks.validated[0].startTime)
        : null,
      cold_dom_cards: coldDomCards,
      warm_wall_ms: warmWallMs,
      warm_first_card_ms: warmFirstCardMs === null ? null : Math.round(warmFirstCardMs),
      warm_cache_read_ms: warmMarks.cacheReadStart[0] && warmMarks.cacheRead[0]
        ? Math.round(warmMarks.cacheRead[0].startTime - warmMarks.cacheReadStart[0].startTime)
        : null,
      warm_cache_group_ms: warmMarks.cacheRead[0] && warmMarks.cacheGrouped[0]
        ? Math.round(warmMarks.cacheGrouped[0].startTime - warmMarks.cacheRead[0].startTime)
        : null,
      warm_render_ms: warmMarks.cacheReady[0] && warmMarks.first[0]
        ? Math.round(warmMarks.first[0].startTime - warmMarks.cacheReady[0].startTime)
        : null,
      warm_cache_write_ms: warmCacheWriteMs === null ? null : Math.round(warmCacheWriteMs),
      search_total_ms: searchTotalMs,
      search_after_debounce_ms: searchAfterDebounceMs,
      search_dom_cards: searchDomCards,
      add_to_cart_ms: addToCartMs,
      checkout_open_ms: checkoutOpenMs,
      checkout_complete_ms: checkoutCompleteMs,
      bootstrap_raw_bytes: rawBytes,
      bootstrap_gzip_bytes: gzipBytes
    };
    console.log('\nWP9E4 5k browser measurement');
    console.log(JSON.stringify(results, null, 2));

    const outPath = path.join(ROOT, 'test-results', 'pos-5k-measurement.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2));

    const failures: string[] = [];
    if (results.warm_first_card_ms === null || results.warm_first_card_ms >= 100) failures.push('warm first card >= 100 ms');
    if (results.search_after_debounce_ms >= 150) failures.push('search after debounce >= 150 ms');
    if (results.cold_dom_cards > 100 || results.search_dom_cards > 100) failures.push('DOM cards > 100');
    if (results.cold_cache_write_ms === null) failures.push('cache write was not measured');
    if (failures.length > 0) {
      console.error(`\nBudget failures (reported, not waived): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nBrowser budgets passed.');
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill('SIGTERM');
    await new Promise(resolve => setTimeout(resolve, 500));
    try { server.kill('SIGKILL'); } catch {}
    if (!process.exitCode && !SKIP_SEED) {
      try { fs.unlinkSync(DB_PATH); } catch {}
      try { fs.unlinkSync(`${DB_PATH}-wal`); } catch {}
      try { fs.unlinkSync(`${DB_PATH}-shm`); } catch {}
    } else {
      log(`measurement failed; throwaway DB kept at ${DB_PATH}`);
    }
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
