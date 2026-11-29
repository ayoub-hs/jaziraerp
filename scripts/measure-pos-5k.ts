/**
 * WP9E4 — real-browser 5k POS measurement on a throwaway UUID-seeded DB.
 *
 *   npm run build
 *   npx tsx scripts/measure-pos-5k.ts
 *
 * Seeds 5,000 UUID SKUs into /tmp/opencode/pos-5k-measure, starts the built
 * server on a free port, and drives the real POS with Playwright (no Vite).
 *
 * Primary metrics are navigation-start → first card (desktop and a 4× CPU
 * throttled tablet profile). Secondary marks break the boot path into bundle/
 * React, IndexedDB open/read/grouping, watchdog+flush, bootstrap fetch and
 * paint. A warm 304 skips the catalogue cache write entirely.
 *
 * It never opens data/erp.sqlite. The throwaway database is deleted unless
 * MEASURE_KEEP_DB=1.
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
const KEEP_DB = process.env.MEASURE_KEEP_DB === '1';
const PORT = Number(process.env.MEASURE_PORT || 3107);
const BASE = `http://127.0.0.1:${PORT}`;
const SKU_COUNT = 5000;
const THROTTLE_RATE = Number(process.env.MEASURE_CPU_THROTTLE || 4);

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

function initAuth({ authToken, cashierSession }: { authToken: string; cashierSession: any }) {
  try {
    localStorage.setItem('aljazira_admin_token', authToken);
    localStorage.setItem('aljazira_admin_session', JSON.stringify(cashierSession));
  } catch {
    // about:blank and restricted origins ignore storage.
  }
  (window as any).__posBoot = performance.now();
}

async function readMark(page: any, name: string): Promise<number | null> {
  return page.evaluate((markName: string) => {
    const entry = performance.getEntriesByName(markName, 'mark').at(-1);
    return entry ? entry.startTime : null;
  }, name);
}

async function readMeasure(page: any, name: string): Promise<number | null> {
  return page.evaluate((measureName: string) => {
    const entry = performance.getEntriesByName(measureName, 'measure').at(-1);
    return entry ? entry.duration : null;
  }, name);
}

async function readMarks(page: any) {
  const boot = await page.evaluate(() => (window as any).__posBoot || 0);
  const names = [
    'pos-first-card',
    'pos-react-boot',
    'pos-react-mounted',
    'pos-db-open-start',
    'pos-db-open-end',
    'pos-cache-read-start',
    'pos-cache-read',
    'pos-cache-grouped',
    'pos-cache-ready',
    'pos-auth-status-start',
    'pos-auth-status-end',
    'pos-pos-chunk-start',
    'pos-pos-chunk-loaded',
    'pos-pos-chunk-evaluated',
    'pos-bootstrap-prefetch-start',
    'pos-bootstrap-prefetch-end',
    'pos-background-sync-start',
    'pos-background-sync-end',
    'pos-bootstrap-fetch-start',
    'pos-bootstrap-fetch-end',
    'pos-aux-fetch-start',
    'pos-aux-fetch-end',
    'pos-snapshot-fetch-start',
    'pos-snapshot-fetch-end',
    'pos-snapshot-validated',
    'pos-snapshot-not-modified'
  ];
  const marks: Record<string, number | null> = { boot };
  for (const name of names) marks[name] = await readMark(page, name);
  return {
    marks,
    cacheWrite: await readMeasure(page, 'pos-cache-write')
  };
}

function span(marks: Record<string, number | null>, from: string, to: string): number | null {
  const start = marks[from];
  const end = marks[to];
  if (start === null || end === null) return null;
  return Math.max(0, Math.round(end - start));
}

function until(marks: Record<string, number | null>, name: string): number | null {
  const end = marks[name];
  if (end === null) return null;
  return Math.max(0, Math.round(end - marks.boot));
}

async function waitForFirstCard(page: any, timeout = 45_000) {
  await page.locator('[data-testid="pos-product-card"]').first().waitFor({ state: 'visible', timeout });
}

async function waitForSnapshotSettled(page: any) {
  await page.waitForFunction(() => {
    const writes = performance.getEntriesByName('pos-cache-write', 'measure');
    const notModified = performance.getEntriesByName('pos-snapshot-not-modified', 'mark');
    return writes.length > 0 || notModified.length > 0;
  }, null, { timeout: 45_000 });
}

function desktopProfile(label: string, data: {
  boot: Record<string, number | null>;
  cacheWrite: number | null;
  wall: number;
  firstCard: number | null;
}) {
  const m = data.boot;
  return {
    [`${label}_wall_ms`]: data.wall,
    [`${label}_navigation_to_first_card_ms`]: data.firstCard ?? data.wall,
    [`${label}_boot_to_react_ms`]: until(m, 'pos-react-boot'),
    [`${label}_react_to_mount_ms`]: span(m, 'pos-react-boot', 'pos-react-mounted'),
    [`${label}_react_to_auth_status_ms`]: span(m, 'pos-react-boot', 'pos-auth-status-start'),
    [`${label}_boot_to_chunk_start_ms`]: until(m, 'pos-pos-chunk-start'),
    [`${label}_chunk_load_ms`]: span(m, 'pos-pos-chunk-start', 'pos-pos-chunk-loaded'),
    [`${label}_chunk_loaded_to_mount_ms`]: span(m, 'pos-pos-chunk-loaded', 'pos-react-mounted'),
    [`${label}_auth_status_ms`]: span(m, 'pos-auth-status-start', 'pos-auth-status-end'),
    [`${label}_auth_status_to_chunk_ms`]: span(m, 'pos-auth-status-end', 'pos-pos-chunk-evaluated'),
    [`${label}_chunk_evaluated_to_mount_ms`]: span(m, 'pos-pos-chunk-evaluated', 'pos-react-mounted'),
    [`${label}_bootstrap_prefetch_ms`]: span(m, 'pos-bootstrap-prefetch-start', 'pos-bootstrap-prefetch-end'),
    [`${label}_db_open_ms`]: span(m, 'pos-db-open-start', 'pos-db-open-end'),
    [`${label}_cache_read_ms`]: span(m, 'pos-cache-read-start', 'pos-cache-read'),
    [`${label}_cache_group_ms`]: span(m, 'pos-cache-read', 'pos-cache-grouped'),
    [`${label}_background_sync_ms`]: span(m, 'pos-background-sync-start', 'pos-background-sync-end'),
    [`${label}_bootstrap_fetch_ms`]: span(m, 'pos-bootstrap-fetch-start', 'pos-bootstrap-fetch-end'),
    [`${label}_aux_fetch_ms`]: span(m, 'pos-aux-fetch-start', 'pos-aux-fetch-end'),
    [`${label}_snapshot_fetch_ms`]: span(m, 'pos-snapshot-fetch-start', 'pos-snapshot-fetch-end'),
    [`${label}_fetch_to_validated_ms`]: span(m, 'pos-snapshot-fetch-end', 'pos-snapshot-validated'),
    [`${label}_validated_to_first_ms`]: span(m, 'pos-snapshot-validated', 'pos-first-card'),
    [`${label}_cache_ready_to_first_ms`]: span(m, 'pos-cache-ready', 'pos-first-card'),
    [`${label}_cache_write_ms`]: data.cacheWrite,
    [`${label}_not_modified`]: m['pos-snapshot-not-modified'] !== null
  };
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
      seedSku(db, {
        productId: crypto.randomUUID(),
        skuId: crypto.randomUUID(),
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
    detached: process.platform !== 'win32',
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

    const bootstrapRes = await fetch(`${BASE}/api/pos/bootstrap`, {
      headers: { Authorization: `Bearer ${token}`, 'Accept-Encoding': 'gzip' }
    });
    if (!bootstrapRes.ok) throw new Error(`Bootstrap failed: ${bootstrapRes.status}`);
    const bootstrapJson = await bootstrapRes.text();
    const rawBytes = Buffer.byteLength(bootstrapJson);
    const gzipBytes = zlib.gzipSync(bootstrapJson).length;

    browser = await chromium.launch({ headless: true });
    const credentials = { authToken: token, cashierSession: login.session };
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    await context.addInitScript(initAuth, credentials);
    const page = await context.newPage();
    page.on('console', (message: any) => {
      if (message.type() === 'error') console.error(`[browser] ${message.text()}`);
    });

    log('desktop cold load');
    const coldStarted = Date.now();
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await waitForFirstCard(page);
    const coldWallMs = Date.now() - coldStarted;
    await page.waitForFunction(() => performance.getEntriesByName('pos-cache-write').length > 0, null, { timeout: 45_000 });
    const cold = await readMarks(page);
    const coldDomCards = await page.locator('[data-testid="pos-product-card"]').count();
    log(`desktop cold first card ${until(cold.marks, 'pos-first-card')} ms (wall ${coldWallMs} ms), cache write ${cold.cacheWrite} ms, cards ${coldDomCards}`);

    log('desktop warm load');
    const warmStarted = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForFirstCard(page);
    const warmWallMs = Date.now() - warmStarted;
    await waitForSnapshotSettled(page);
    const warm = await readMarks(page);
    log(`desktop warm nav→first ${until(warm.marks, 'pos-first-card')} ms (wall ${warmWallMs} ms), cache write ${warm.cacheWrite ?? 'skipped (304)'}`);

    log('desktop steady-state warm load');
    const warm2Started = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForFirstCard(page);
    const warm2WallMs = Date.now() - warm2Started;
    await waitForSnapshotSettled(page);
    const warm2 = await readMarks(page);
    log(`desktop warm2 nav→first ${until(warm2.marks, 'pos-first-card')} ms (wall ${warm2WallMs} ms)`);

    log('desktop search');
    const searchInput = page.getByPlaceholder(/Rechercher/);
    const searchStarted = Date.now();
    await searchInput.fill('Produit UUID 4999');
    await page.locator('[data-testid="pos-product-card"]').filter({ hasText: 'Produit UUID 4999' }).first()
      .waitFor({ state: 'visible', timeout: 10_000 });
    const searchTotalMs = Date.now() - searchStarted;
    const searchAfterDebounceMs = Math.max(0, searchTotalMs - 150);
    const searchDomCards = await page.locator('[data-testid="pos-product-card"]').count();
    log(`desktop search ${searchTotalMs} ms total, ${searchAfterDebounceMs} ms after debounce, cards ${searchDomCards}`);

    await searchInput.fill('');
    await page.locator('[data-testid="pos-product-card"]').first().waitFor({ state: 'visible' });

    log('desktop add to cart / checkout');
    const addStarted = Date.now();
    await page.locator('[data-testid="pos-product-card"]').first().click();
    await page.getByTestId('pos-cart-line').first().waitFor({ state: 'visible', timeout: 5_000 });
    const addToCartMs = Date.now() - addStarted;
    const checkoutStarted = Date.now();
    await page.getByTestId('pos-cart-checkout').click();
    await page.getByRole('dialog', { name: 'Encaisser la vente' }).waitFor({ state: 'visible', timeout: 5_000 });
    const checkoutOpenMs = Date.now() - checkoutStarted;
    await page.getByLabel('Montant espèces').fill('100');
    const saleStarted = Date.now();
    await page.getByRole('button', { name: 'Valider et ouvrir le tiroir' }).click();
    await page.getByRole('dialog', { name: /Vente enregistrée/ }).waitFor({ state: 'visible', timeout: 20_000 });
    const checkoutCompleteMs = Date.now() - saleStarted;

    log(`throttled ${THROTTLE_RATE}x cold/warm load`);
    const throttledContext = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    await throttledContext.addInitScript(initAuth, credentials);
    const throttledPage = await throttledContext.newPage();
    const cdp = await throttledContext.newCDPSession(throttledPage);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE_RATE });

    const throttledColdStarted = Date.now();
    await throttledPage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await waitForFirstCard(throttledPage);
    const throttledColdWallMs = Date.now() - throttledColdStarted;
    await throttledPage.waitForFunction(() => performance.getEntriesByName('pos-cache-write').length > 0, null, { timeout: 60_000 });
    const throttledCold = await readMarks(throttledPage);

    const throttledWarmStarted = Date.now();
    await throttledPage.reload({ waitUntil: 'domcontentloaded' });
    await waitForFirstCard(throttledPage);
    const throttledWarmWallMs = Date.now() - throttledWarmStarted;
    await waitForSnapshotSettled(throttledPage);
    const throttledWarm = await readMarks(throttledPage);
    const throttledWarm2Started = Date.now();
    await throttledPage.reload({ waitUntil: 'domcontentloaded' });
    await waitForFirstCard(throttledPage);
    const throttledWarm2WallMs = Date.now() - throttledWarm2Started;
    await waitForSnapshotSettled(throttledPage);
    const throttledWarm2 = await readMarks(throttledPage);
    log(`throttled cold nav→first ${until(throttledCold.marks, 'pos-first-card')} ms`);
    log(`throttled warm nav→first ${until(throttledWarm.marks, 'pos-first-card')} ms`);
    log(`throttled warm2 nav→first ${until(throttledWarm2.marks, 'pos-first-card')} ms`);
    await throttledContext.close();

    const results = {
      measured_at: new Date().toISOString(),
      database: DB_PATH,
      skus: SKU_COUNT,
      cpu_throttle: THROTTLE_RATE,
      ...desktopProfile('cold', {
        boot: cold.marks,
        cacheWrite: cold.cacheWrite,
        wall: coldWallMs,
        firstCard: until(cold.marks, 'pos-first-card')
      }),
      ...desktopProfile('warm', {
        boot: warm.marks,
        cacheWrite: warm.cacheWrite,
        wall: warmWallMs,
        firstCard: until(warm.marks, 'pos-first-card')
      }),
      ...desktopProfile('warm2', {
        boot: warm2.marks,
        cacheWrite: warm2.cacheWrite,
        wall: warm2WallMs,
        firstCard: until(warm2.marks, 'pos-first-card')
      }),
      ...desktopProfile('throttled_cold', {
        boot: throttledCold.marks,
        cacheWrite: throttledCold.cacheWrite,
        wall: throttledColdWallMs,
        firstCard: until(throttledCold.marks, 'pos-first-card')
      }),
      ...desktopProfile('throttled_warm', {
        boot: throttledWarm.marks,
        cacheWrite: throttledWarm.cacheWrite,
        wall: throttledWarmWallMs,
        firstCard: until(throttledWarm.marks, 'pos-first-card')
      }),
      ...desktopProfile('throttled_warm2', {
        boot: throttledWarm2.marks,
        cacheWrite: throttledWarm2.cacheWrite,
        wall: throttledWarm2WallMs,
        firstCard: until(throttledWarm2.marks, 'pos-first-card')
      }),
      cold_dom_cards: coldDomCards,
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
    // Realistic pilot budgets: the 4× CPU profile is the tablet gate.
    if (results.throttled_warm2_navigation_to_first_card_ms > 1000) {
      failures.push('throttled steady-state warm navigation→first > 1000 ms');
    }
    if (results.throttled_cold_navigation_to_first_card_ms > 2500) {
      failures.push('throttled cold navigation→first > 2500 ms');
    }
    if (results.warm2_navigation_to_first_card_ms > 1000) {
      failures.push('steady-state warm navigation→first > 1000 ms');
    }
    if (results.cold_navigation_to_first_card_ms > 2500) {
      failures.push('cold navigation→first > 2500 ms');
    }
    if (results.search_after_debounce_ms >= 150) failures.push('search after debounce >= 150 ms');
    if (results.cold_dom_cards > 100 || results.search_dom_cards > 100) failures.push('DOM cards > 100');
    if (results.cold_cache_write_ms === null) failures.push('cold cache write was not measured');
    // Cache write is informational; a warm 304 intentionally has no write.
    if (failures.length > 0) {
      console.error(`\nBudget failures (reported, not waived): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nBrowser budgets passed.');
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    const killServer = (signal: NodeJS.Signals) => {
      try {
        if (process.platform !== 'win32' && server.pid) process.kill(-server.pid, signal);
        else server.kill(signal);
      } catch {
        try { server.kill(signal); } catch {}
      }
    };
    killServer('SIGTERM');
    await new Promise(resolve => setTimeout(resolve, 500));
    killServer('SIGKILL');
    if (!SKIP_SEED && !KEEP_DB) {
      try { fs.unlinkSync(DB_PATH); } catch {}
      try { fs.unlinkSync(`${DB_PATH}-wal`); } catch {}
      try { fs.unlinkSync(`${DB_PATH}-shm`); } catch {}
    } else {
      log(`throwaway DB kept at ${DB_PATH}`);
    }
  }
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
