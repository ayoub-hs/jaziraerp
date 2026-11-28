# Performance budgets (pilot)

Baseline measured on a throwaway 5,000-SKU / 20,000-sale database with
`npm run test:scale` (never touches `data/erp.sqlite`):

| Metric | Result | Budget |
|---|---|---|
| `GET /api/pos/bootstrap` raw | 3,248,906 bytes | target 2 MB (owner adjustment pending) |
| `GET /api/pos/bootstrap` gzip | 90,296 bytes | **< 300 KB: PASS** |
| `GET /api/sync/delta?since=` | ~3.4 s in the synthetic harness | record only |
| POS grid DOM cards | ≤ 100 per page (“Voir plus”) | **< 5,000: PASS** |
| POS search | 150 ms debounce + server-side exact barcode index | target < 150 ms after debounce |
| Back-office catalogue page | 50 products per request | **PASS** |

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
| Bootstrap raw / gzip (UUID ids) | 4,210,996 / 359,765 bytes | raw recorded; gzip **information only** |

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

The measurement marks are diagnostic only (`pos-cache-ready`,
`pos-cache-grouped`, `pos-first-card`, `pos-cache-write`,
`pos-snapshot-fetch-*`). Run the measurement after a fresh `npm run build`.

`scripts/verify-scale.ts` now fails the run when the POS bootstrap gzip exceeds
300 KB. The raw 2 MB target is recorded but not enforced: the authenticated
bootstrap still carries the full offline catalogue, and a compact wire format
would change the client contract. Do not claim the raw budget until the owner
accepts it or a compact/delta-first client lands.

Run:

```bash
npm run test:scale
```

The script seeds a temporary database, verifies stock/sales invariants, prints
the timings/bytes above and deletes the temporary database.
