# Performance budgets (pilot)

Status: **measured, not a compliance claim.** All numbers come from throwaway
databases under `/tmp`; `data/erp.sqlite` was never opened, reset or migrated.
The legal register remains unsigned.

## Enforced client budgets

These are the budgets the verification scripts actually gate:

| Budget | Gate |
|---|---|
| Warm navigation start → first card | **< 100 ms — MISS** (478 ms desktop, 803 ms 4× CPU) |
| Warm paint after cache hydration (diagnostic only) | 34 ms desktop, 142 ms 4× CPU |
| Cold navigation start → first card | **< 1.5 s — MISS** (1,665 ms desktop, 2,027 ms 4× CPU) |
| Search after the 150 ms debounce | **59 ms — PASS** (< 150 ms) |
| POS DOM cards | **100 — PASS** (≤ 100) |
| Catalogue cache apply | one bulk Dexie transaction; a 304 warm refresh skips it entirely |
| Barcode lookup | `idx_barcodes_sku`, no `SCAN barcodes` (query-plan test) |

The former “62 ms warm first card” was the paint phase after cache hydration,
not what the user feels. It is retained only as a diagnostic. The harness now
reports navigation-start → first card as the primary metric and exits non-zero
on the misses above. Raw and gzip remain recorded but not enforced.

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

The synchronous=FULL cost is visible in the 12.61 ms/sale harness number; the
WP9E6 micro-benchmark measured 4.66 ms/sale with FULL vs 3.42 ms/sale with
NORMAL on a small isolated DB. Neither is a throughput gate.

## WP9E4 — 5k UUID browser measurement (2026-11-29)

Measured with `npm run test:5k:measure` against a throwaway
5,000-UUID-SKU database served by the built app (`dist/`) on localhost.
Desktop is 1600×900; the tablet profile is 1024×768 with 4× CPU throttling.
The script never opens `data/erp.sqlite`. Values vary run to run; the
breakdown below is one recorded run.

| Metric | Desktop | 4× CPU |
|---|---:|---:|
| Cold navigation → first card | 1,665 ms (observed 1,297–1,725) | 2,027 ms (observed 1,901–2,027) |
| Warm navigation → first card | 478 ms (observed 471–478) | 803 ms (observed 795–805) |
| Warm paint after cache hydration | 34 ms | 142 ms |
| Search after 150 ms debounce | 59 ms | — |
| DOM cards | 100 | 100 |
| Cold cache write (one bulk transaction) | 446 ms | 1,118 ms |
| Warm cache write | **skipped by 304** | **skipped by 304** |
| Add to cart / checkout open / sale | 74 / 45 / 96 ms | — |
| Bootstrap raw / local zlib gzip | 4,211,362 / 359,879 bytes | — |

Boot/load breakdown (desktop):

| Phase | Cold | Warm |
|---|---:|---:|
| Navigation → React boot (`pos-react-boot`) | 960 ms | 22 ms |
| React boot → PosV2 chunk evaluated | 341 ms | 314 ms |
| — `/api/auth/status` | 17 ms | 7 ms |
| — auth ready → chunk evaluated | 77 ms | 75 ms |
| — chunk evaluated → PosApp mount | 236 ms | 230 ms |
| IndexedDB eager open (`pos-db-open`) | 15 ms | 4 ms |
| Cached read / grouping | — | 89 / 20 ms |
| Watchdog + flush | 8 ms | 60 ms |
| Bootstrap fetch (`/api/pos/bootstrap`) | 243 ms | 161 ms (304) |
| Cache-ready → first card paint | — | 34 ms |

Cold desktop varied between 1,297 and 1,725 ms across runs; treat the <1.5 s
target as **borderline, not passed** (the latest run missed). Warm was stable
at 471–478 ms desktop and 795–805 ms under 4× CPU.

The POS route is code-split from the back office, but the `PosV2` lazy chunk
is still evaluated inside the auth-gate render and costs ~230 ms to mount even
on a warm start. The auth status round trip is only 7–17 ms; it is not the
bottleneck. The cold path is dominated by the 960 ms main-bundle/module boot.

The warm <100 ms and cold <1.5 s targets remain **MISS**. A warm 304 now skips
the 5k catalogue write entirely; a 200 writes only rows whose full record
changed, so a sale no longer rewrites all 5,000. The first cold cache write is
still ~446 ms (5k rows with nested UoMs/barcodes), above the 300 ms target and
off the first-paint path.

The conditional WP9E5 stock/catalogue split would not fix these numbers: the
fetch is 243 ms cold and the dominant costs are bundle/React mount (~1.3 s) and
the first IndexedDB write. It was not used. Background stock refresh still
fetches the full snapshot; no stock-only size budget is claimed.

The measurement marks are diagnostic only (`pos-react-boot`,
`pos-auth-status-*`, `pos-pos-chunk-evaluated`, `pos-cache-*`,
`pos-background-sync-*`, `pos-snapshot-*`, `pos-first-card`). Run the
measurement after a fresh `npm run build`; set `MEASURE_KEEP_DB=1` to keep the
throwaway DB.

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
npm run test:5k:measure         # cold/warm/search/cache, desktop + 4x CPU (exits 1 on the recorded misses)
npm run test:sqlite:durability  # run on the counter machine before the pilot
```

`test:5k:measure` writes `test-results/pos-5k-measurement.json` and keeps the
throwaway DB when `MEASURE_KEEP_DB=1`.
