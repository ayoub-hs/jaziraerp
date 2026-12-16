# Performance budgets (pilot)

> Current one-page snapshot: [`docs/STATUS.md`](STATUS.md). This file is the
> detailed performance reference and measurement record.

Status: **measured, not a compliance claim.** All numbers come from throwaway
databases under `/tmp`; `data/erp.sqlite` was never opened, reset or migrated.
The legal register remains unsigned. Latest browser measurement:
**2026-11-30** (`test-results/pos-5k-measurement.json`), exit 0 with every
enforced budget green.

## Enforced client budgets

These are the budgets the verification scripts actually gate. The realistic
pilot budgets follow the owner review of 2026-11-29: 4× CPU is the tablet gate,
and the old 100 ms warm / 1.5 s cold desktop targets are replaced.

| Budget | Gate |
|---|---|
| Warm navigation start → first card (steady state) | **< 1,000 ms — PASS** (473 ms desktop, 868 ms 4× CPU; first warm 572/871) |
| Cold navigation start → first card | **< 2,500 ms — PASS** (628 ms desktop, 1,191 ms 4× CPU) |
| Warm paint after cache hydration (diagnostic only) | 30 ms desktop, 131 ms 4× CPU |
| Search after the 150 ms debounce | 53 ms — PASS (< 150 ms) |
| POS DOM cards | 100 — PASS (≤ 100) |
| Catalogue cache apply | one bulk Dexie transaction; a 304 warm refresh skips it entirely |
| Barcode lookup | `idx_barcodes_sku`, no `SCAN barcodes` (query-plan test) |

The cold-first cache write (450 ms desktop / 1,018 ms 4× CPU) is informational:
it is a once-per-device cost and is off the first-paint path. A warm 304 has no
catalogue write. Raw and gzip remain recorded but not enforced.

## UUID scale baseline (WP9E7)

`npm run test:scale` on a throwaway 5,000-UUID-SKU / 20,000-sale database,
`getDb()` with WAL + `synchronous=FULL` (WP9E6):

| Metric | Result |
|---|---:|
| Seed 5,000 UUID SKUs | 80,992 ms |
| 20,000 sales | 252,118 ms (12.61 ms/sale) |
| 500 refunds | 10,014 ms |
| 500 inventory adjustments | 4,802 ms |
| 200 purchases | 2,919 ms |
| Invariant checks | 602 ms |
| `stock_levels` / rebuild / sales checks | 0 failures |
| `GET /api/catalog-v2/bootstrap` | 3,186 ms |
| `GET /api/pos/bootstrap` | 327 ms |
| `GET /api/sync/pull` | 327 ms |
| `GET /api/sync/delta?since=` | 367 ms |
| VAT return / stock valuation | 14 ms / 83 ms |
| POS bootstrap raw | 4,185,548 bytes |
| POS bootstrap gzip (HTTP actual) | 259,005 bytes — **information only** |

The scale harness and the browser harness seed different 5,000-SKU databases.
The 259,005-byte HTTP-gzip figure above and the 360,365-byte local-zlib figure
in the browser run are therefore not the same measurement; neither is a budget.

The synchronous=FULL cost is visible in the 12.61 ms/sale harness number; the
sandbox check in the table above measured 2.24 ms/sale (NORMAL) vs 3.30 ms/sale
(FULL). An earlier isolated micro-benchmark measured 3.42 vs 4.66 ms/sale.
Neither is a throughput gate.

## WP9E4 — 5k UUID browser measurement (2026-11-30)

Measured with `npm run test:5k:measure` against a throwaway
5,000-UUID-SKU database served by the built app (`dist/`) on localhost.
Desktop is 1600×900; the tablet profile is 1024×768 with 4× CPU throttling.
The script never opens `data/erp.sqlite`. Values vary run to run; the latest
recorded run is below.

| Metric | Desktop | 4× CPU |
|---|---:|---:|
| Cold navigation → first card | 628 ms | 1,191 ms |
| Warm navigation → first card (first reload) | 572 ms | 871 ms |
| Warm steady state (second reload) | **473 ms** | **868 ms** |
| Warm paint after cache hydration | 30 ms | 131 ms |
| Search after 150 ms debounce | 53 ms | — |
| DOM cards | 100 | 100 |
| Cold cache write (one bulk transaction) | 450 ms | 1,018 ms |
| Warm cache write | **skipped by 304** | **skipped by 304** |
| Add to cart / checkout open / sale | 107 / 78 / 132 ms | — |
| Bootstrap raw / local zlib gzip | 4,213,386 / 360,365 bytes | — |

Boot/load breakdown (latest run, desktop):

| Phase | Cold | Warm |
|---|---:|---:|
| Navigation → React boot | 54 ms | 9 ms |
| React boot → PosV2 chunk loaded | 403 ms total | 342 ms total |
| — `/api/auth/status` | 60 ms | 26 ms |
| — chunk load (started at boot) | 98 ms | 22 ms |
| — chunk loaded → PosApp mount | 314 ms | 323 ms |
| IndexedDB eager open | 26 ms | 20 ms |
| Cached read / grouping | — | 81 / 12 ms |
| Watchdog + flush | — | 134 ms |

## 2026-12-09 re-measurement (Phase 1)

Re-run after the Phase 1 search/scan/discount work, and again at the Phase 0
commit `7a15b3d` in a separate worktree to separate a regression from host
variance. Both runs used the same 5k UUID seed and the built app.

| Metric | Phase 1 HEAD | Phase 0 `7a15b3d` | Gate |
|---|---:|---:|---|
| Cold navigation → first card, desktop | 1,106 ms | 1,343 ms | < 2,500 ms |
| Warm steady state, desktop | 745 ms | 621 ms | < 1,000 ms |
| Cold navigation → first card, 4× CPU | 2,122 ms | 2,091 ms | < 2,500 ms |
| Warm steady state, 4× CPU | 1,202–1,664 ms | 1,247–1,430 ms | < 1,000 ms — **miss on this host** |
| Search after 150 ms debounce | 117 ms | 86 ms | < 150 ms |
| Search total | 267 ms | 236 ms | diagnostic |
| Add to cart | 352 ms | 260 ms | diagnostic |
| DOM cards | 100 | 100 | ≤ 100 |

The 4× CPU warm-boot miss reproduces on the Phase 0 commit, so it is host
variance (CPU/thermal/load), not a Phase 1 code regression. The historical
868 ms pass above remains the recorded pass on a quieter host. Do not waive the
budget: re-run on the target counter hardware before calling the Phase 1
performance gate green. The search debounce gate passes in both runs.
| Bootstrap prefetch (after auth) | 222 ms | 146 ms (304) |
| Cache-ready → first card paint | — | 30 ms |

A header badge `Prêt hors-ligne` (`pos-offline-ready`) appears once the
catalogue and tax cache are available for an offline sale; it is not tied to a
successful network fetch. E2E asserts it after the first cache write.

The external Google Fonts stylesheet was removed; Inter and Plus Jakarta Sans
are self-hosted variable woff2 files with `font-display: swap`. That removes
the slow-to-fail external request on an offline/Tailscale-only shop (cold boot
is now 54 ms navigation → React boot on localhost).

The POS chunk is imported at boot, and the conditional bootstrap request starts
as soon as `/api/auth/status` says the install is ready. The prefetch captures
`flush_generation` and `local_sale_seq` **before** the request starts; the
snapshot cycle compares those to the mount-time capture and refetches if a
queued flush or a sale changed either counter. Unit tests cover both a flush
and a sale starting between prefetch and mount. Cold first card dropped
from 1,665 ms (pre-WP9E4) to 628 ms (4×: 2,027 → 1,191 ms). Warm steady state is
~470 ms because the cost is the React mount of the POS shell (~340 ms) and the
cached read (~81 ms), not the network or the chunk. The earlier ~478 ms warm
path was not materially improved by the overlap; that is reported rather than
claimed.

### Fonts and precompressed static assets

- The external Google Fonts stylesheet is gone. Inter and Plus Jakarta Sans are
  self-hosted variable woff2 files (`public/fonts/`, 48 KB + 27 KB) with
  `font-display: swap`; the two OFL license files are kept beside them. These
  are latin subsets only: French accents are covered, Arabic is not (relevant
  only if the Arabic/RTL decision is enabled later). The CSP no longer allows
  fonts.googleapis.com/fonts.gstatic.com, the service worker precaches the
  fonts (shell cache v3), and `index.html` preloads both.
- The build writes `.br`/`.gz` siblings for text assets
  (`scripts/precompress-dist.js`): 78 files, ~2,360 KB saved. Examples: the
  main bundle 278,208 bytes raw / 73,088 brotli, the POS chunk 178,341 / 36,313;
  the 52 JS files total 1,500,112 bytes raw / 324,973 brotli.
  `server/middleware/precompressedStatic.ts` serves them when the browser
  advertises the encoding and falls back to `express.static`; `/api` JSON still
  uses `compressJson`. Covered by `precompressedStatic.test.ts` (br/gzip/identity
  and the `sw.js` exception). No new dependency.
- This is not part of the localhost measurement; it removes the uncompressed
  asset cost on Wi-Fi/Tailscale.

Warm 304 skips the 5k write; a 200 writes only changed rows. The first cold
write stays ~450 ms (5k rows with nested UoMs/barcodes), informational.

The conditional WP9E5 stock/catalogue split would not address the React mount
or the first IndexedDB write; it remains not used. Background stock refresh is
still the full snapshot; no stock-only size budget is claimed.

The measurement marks are diagnostic only (`pos-react-boot`, `pos-auth-status-*`,
`pos-pos-chunk-*`, `pos-cache-*`, `pos-background-sync-*`, `pos-snapshot-*`,
`pos-first-card`). Run the measurement after a fresh `npm run build`; set
`MEASURE_KEEP_DB=1` to keep the throwaway DB.

## Query-plan evidence (WP9E0/WP9E1)

New indexes:

```sql
CREATE INDEX IF NOT EXISTS idx_barcodes_sku ON barcodes(sku_id);
CREATE INDEX IF NOT EXISTS idx_products_active_name ON products(active, name, id);
CREATE INDEX IF NOT EXISTS idx_skus_product_active_sellable ON skus(product_id, active, is_sellable);
```

Plans on the 5k DB (asserted by `server/services/posCatalogue.perf.test.ts`):

- `WHERE sku_id = ?` on `barcodes` → `SEARCH barcodes USING INDEX idx_barcodes_sku` (was `SCAN barcodes`).
- Active products page → `SEARCH products USING COVERING INDEX idx_products_active_name`, no temp B-tree (was `SCAN products` + `TEMP B-TREE`).
- Product SKUs → `SEARCH skus USING INDEX idx_skus_product_active_sellable`.
- Stock/origin → `idx_stock_levels_sku` / `idx_stock_origin_sku`.
- `listPosCatalogueSnapshot` is six bounded queries; measured 139–178 ms SQL
  warm on the 5k synthetic-ID copy and 327 ms HTTP (UUID scale, including
  JSON/compression). The reader test asserts exactly six `prepare` calls.

## SQLite durability and read tuning (WP9E6)

`getDb()` sets these pragmas explicitly on **every** connection (they are
per-connection in SQLite, not persisted in the file):

| Pragma | Value | Reason |
|---|---|---|
| `journal_mode` | `WAL` | Concurrent reads, crash-safe WAL |
| `synchronous` | `FULL` | Fiscal durability: a committed sale/stock/tax row survives power loss |
| `cache_size` | `-32000` (32 MB) | Catalogue/report reads |
| `mmap_size` | `268435456` (256 MB) | Read-only memory map |
| `foreign_keys` | `ON` | Existing invariant |
| `busy_timeout` | `10000` | Existing wait policy |

Decision: **FULL**, not NORMAL. Do not lower `synchronous` without written
owner acceptance; a NORMAL rollback trades fiscal durability for a small write
gain.

Benchmark on a throwaway 5k-SKU DB (copy of the scale DB; never the live DB):

| Metric | NORMAL / 16 MB / mmap 0 | FULL / 32 MB / 256 MB |
|---|---:|---:|
| `listPosCatalogueSnapshot` median | 159.1 ms | 174.9 ms (noisy: min 131.8, max 227.6) |
| 100 sales (`createSale`), sandbox | 224 ms (2.24 ms/sale) | 330 ms (3.30 ms/sale) |

The write delta is the expected WAL fsync for FULL and is acceptable for one
counter. **These are sandbox numbers.** `npm run test:sqlite:durability` is the
pilot check: run it once on the actual counter machine (SD card or old HDD)
before the pilot; a slow disk can widen the FULL/NORMAL gap substantially. FULL
remains the decision regardless.

The read figures are within run-to-run noise; the larger cache/mmap is retained
for cold catalogue/report reads. Raw `better-sqlite3` connections outside
`getDb()` (seed/backfill scripts) do not inherit these pragmas and must not be
used by the running app.

## Raw and gzip waiver status (WP9E7)

The Gate 1 raw waiver (3,248,906 bytes) is **superseded and withdrawn**. The
current UUID baseline is **4,185,548 bytes raw / 259,005 bytes gzip** (HTTP
actual). `scripts/verify-scale.ts` no longer fails on gzip or raw size; it
prints both as information only. Do not claim a raw or gzip budget until the
owner accepts a compact wire contract or a stock/catalogue split.

The authenticated bootstrap still carries the full offline catalogue; meeting
a 2 MB raw target requires that contract change, not a measurement tweak.

## Reproduce

```bash
npm run test:scale              # 5k UUID invariants + server endpoint timings
npm run build
npm run test:5k:measure         # cold/warm/search/cache, desktop + 4x CPU (exit 1 on a budget failure)
npm run test:sqlite:durability  # run on the counter machine before the pilot
```

`test:5k:measure` writes `test-results/pos-5k-measurement.json` and keeps the
throwaway DB when `MEASURE_KEEP_DB=1`.

## Phase 5 re-measurement (2026-12-16)

Environment: `jazicloud`, Linux x86_64, Intel Core i3-4170 @ 3.70 GHz (4 threads),
7.7 GiB RAM, Node v22.22.3. The machine was **under load during both runs**:
the live `jazira-erp` service and the Vite dev server were running
concurrently (≈6.1 GiB used, 1.6 GiB available), unlike the idle-machine
2026-11-30 run. Dataset: throwaway 5,000-UUID-SKU database
(`scripts/measure-pos-5k.ts`, `/tmp/opencode/pos-5k-measure`, deleted after
each run; `data/erp.sqlite` never opened). Two consecutive runs
(`npm run test:5k:measure`, exit 1 both times on the same single budget):

| Metric | Budget | 2026-11-30 (idle) | Run 1 | Run 2 |
|---|---|---:|---:|---:|
| Warm steady-state → first card (desktop) | < 1,000 ms | 473 ms PASS | 656 ms PASS | 698 ms PASS |
| Warm steady-state → first card (4× CPU) | < 1,000 ms | 868 ms PASS | **1,288 ms FAIL** | **1,390 ms FAIL** |
| Cold → first card (desktop) | < 2,500 ms | 628 ms PASS | 1,542 ms PASS | 1,436 ms PASS |
| Cold → first card (4× CPU) | < 2,500 ms | 1,191 ms PASS | 2,492 ms PASS (borderline) | 2,362 ms PASS |
| Search after debounce | < 150 ms | 53 ms PASS | 108 ms PASS | 96 ms PASS |
| POS DOM cards | ≤ 100 | 100 PASS | 100 PASS | 100 PASS |
| Cold cache write (informational) | — | 450 / 1,018 ms | 1,287 / 2,507 ms | 889 / 2,297 ms |
| Bootstrap raw / gzip (informational) | — | 4.19 MB / 259 KB (server) | 4.62 MB / 362 KB | 4.62 MB / 362 KB |

Verdict: the **throttled steady-state warm budget fails on this loaded
machine** (both runs, 1.29–1.39 s vs 1 s) while desktop warm, both cold
profiles, and search pass. No optimization was performed during this
measurement pass (Phase 5 closure rule); whether the regression is machine
load vs code should be settled by one idle-machine re-run before any
performance work is ticketed. Server-side scale timings the same day
(`verify-scale.ts`) all improved vs the 2026-11-30 baseline — see
`docs/audit-2026-12-16-phase5/00_SUMMARY.md` Area 7.
