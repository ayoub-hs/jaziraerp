# Performance budgets (pilot)

Status: **measured, not a compliance claim.** All numbers come from throwaway
databases under `/tmp`; `data/erp.sqlite` was never opened, reset or migrated.
The legal register remains unsigned.

## Enforced client budgets

These are the budgets the verification scripts actually gate:

| Budget | Gate |
|---|---|
| Warm first card (cached SKUs hydrated → first card paint) | **< 100 ms** (WP9E4 harness) |
| Search after the 150 ms debounce | **< 150 ms** (WP9E4 harness) |
| POS DOM cards | **≤ 100** (WP9E4 harness and E2E) |
| Catalogue cache apply | **one bulk Dexie transaction**, no per-row writes (unit test) |
| Barcode lookup | `idx_barcodes_sku`, no `SCAN barcodes` (query-plan test) |

Cold (< 1.5 s LAN), cache-write (< 300 ms), raw payload and gzip are
**recorded but not enforced**. They are reported, not waived.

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

## WP9E4 — 5k UUID browser measurement (2026-11-28)

Measured with `npm run test:5k:measure` against a throwaway
5,000-UUID-SKU database served by the built app (`dist/`) on localhost,
headless Chromium 1600×900. The script never opens `data/erp.sqlite`.

| Metric | Result | Budget |
|---|---:|---|
| Cold first card (document start → first card) | 2,259 ms | target < 1.5 s LAN — **MISS** |
| — boot/bundle/IndexedDB open before fetch | 1,473 ms | recorded |
| — POS snapshot fetch | 609 ms | recorded |
| — validated snapshot → first card paint | 174 ms | recorded |
| Warm first card (cached SKUs hydrated → first card paint) | **62 ms** | **< 100 ms: PASS** |
| — cached IndexedDB read | 130 ms | recorded separately |
| — cached grouping (`groupCachedSkus`) | 30 ms | recorded |
| Warm full reload wall time | 941 ms | recorded |
| Search total (keystroke → result card) | 242 ms | recorded |
| Search after the 150 ms debounce | **92 ms** | **< 150 ms: PASS** |
| POS DOM cards | **100** | **≤ 100: PASS** |
| Cache write (one Dexie bulk transaction) | 893 ms cold / 987 ms warm | target < 300 ms — **MISS** |
| Add to cart | 125 ms | recorded |
| Checkout modal open / completed sale | 150 ms / 238 ms | recorded |
| Bootstrap raw / local zlib gzip | 4,210,996 / 359,765 bytes | gzip information only |

The 359,765-byte figure is `zlib.gzipSync` in the measurement harness; the
`test:scale` HTTP response measured 259,005 bytes for the same UUID catalogue
shape. Both are informational; no gzip gate remains.

The warm-first-card budget is the paint phase after the cached mirror is
hydrated (62 ms). Including the IndexedDB read and grouping, the cache-to-paint
path is ~222 ms; the read is reported separately rather than hidden.

The cold and cache-write targets remain open. Boot/bundle/IndexedDB creation
(1.47 s) dominates the cold path, not the 609 ms snapshot fetch or the 174 ms
paint. The conditional WP9E5 stock/catalogue split would trim roughly the stock
fields from that fetch (about 10% of the payload) and would not address the
boot or bulk-write costs; it was therefore not used. A future cold-start and
IndexedDB-schema optimisation is required to claim the 1.5 s / 300 ms targets.
This is reported, not waived.

Background stock refresh currently fetches the same full POS snapshot: there
is no stock-only feed. The measured background refresh is the 609 ms fetch /
987 ms warm cache write above. This is an open risk; a stock-only refresh is
the WP9E5 follow-up if the owner wants that separate size budget enforced.

The measurement marks are diagnostic only (`pos-cache-ready`,
`pos-cache-grouped`, `pos-first-card`, `pos-cache-write`,
`pos-snapshot-fetch-*`). Run the measurement after a fresh `npm run build`.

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
| 100 sales (`createSale`) | 342 ms (3.42 ms/sale) | 466 ms (4.66 ms/sale) |

The ~36% write cost is the expected WAL fsync for FULL and is acceptable for
counter throughput. The read figures are within run-to-run noise; the larger
cache/mmap is retained for cold catalogue/report reads. Raw `better-sqlite3`
connections outside `getDb()` (seed/backfill scripts) do not inherit these
pragmas and must not be used by the running app.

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
npm run test:scale          # 5k UUID invariants + server endpoint timings
npm run build
npm run test:5k:measure     # real-browser cold/warm/search/cache (throwaway DB)
```
