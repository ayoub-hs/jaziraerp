# 50 — Phase 5: Stock integrity

**Date:** 2026-11-16
**Scope:** sale deduction, refund restore, purchase intake, production consumption/output, manual adjustments, product edit, offline `PRICE_STOCK_EDIT`.
**Method:** two probe scripts against isolated databases (`probe-stock.mts`, `probe-sync.mts`) plus code tracing; production path verified against `server/routes/production.test.ts`. Production data untouched.
**Baseline:** 119 files / 990 tests green before probing.

---

## 1. What holds

| # | Invariant | Evidence |
| --- | --- | --- |
| 1 | Manual adjustment applies the delta exactly and deleting it rolls the same delta back once | `+5` → stock 110 → 115; delete → 110; adjustment rows 0 (probe 02) |
| 2 | Product edit stores the exact delta | absolute 110 → 200 logged as `PRODUCT_EDIT +90` (probe 03) |
| 3 | Sale deducts pack multipliers, refund restores the same base quantity | Phase 1/2: 2 packs of 6 → −12, refund 1 pack → +6; service lines → 0 |
| 4 | Purchase intake increments stock immediately | resale +10 (100 → 110), material +20 (50 → 70); `purchase_items` and `material_price_history` written |
| 5 | Production consumes materials and adds finished units in one transaction | `production_batches` + `production_batch_materials_consumed`; existing test asserts LABSA 100 → 94 and finished stock increase |
| 6 | Offline price/stock edits apply delta and legacy-absolute semantics correctly, with an audit row | `stock_delta +7` → 107 row +7; absolute 300 → row +193; price fields updated (probe sync) |
| 7 | Sync replay is idempotent per `temp_client_id` | Replaying `edit-delta-1` left stock at 300, no second row |
| 8 | Product deletion is blocked while referenced | **409** `Cannot delete product referenced in sales, production batches, purchases, or inventory adjustments` |
| 9 | Negative stock is allowed by design | 500 units sold from 300 → **−301**, sale accepted (consistent with the bulk-liquid invariant; flagged as informational, not a bug) |

---

## 2. Findings

### K-01 `[Medium]`
`server/routes/suppliers.ts:546-570` + `server/services/costingService.ts` (`recordMaterialPriceHistory`, `materials.ts:28-81`) + `server/routes/production.ts:183-222` | The `inventory_adjustments` table is presented as the stock-movement audit log, but **purchases and production never write to it**, and raw-material opening stock is not logged while product opening stock is | Probe 01: after purchasing 10 resale units and 20 kg, stocks moved 100→110 and 50→70 while `inventory_adjustments` stayed **empty**; only `purchase_items` and `material_price_history` were written. Production records consumption in `production_batch_materials_consumed` and finished units only in `production_batches`, with no adjustment row. Probe 07: product creation logs `OPENING_STOCK +100`, material creation logs nothing | Either write a movement row for every stock change (purchase intake, production consumption/output, material opening stock) or add a read-only unified ledger that unions `inventory_adjustments`, `purchase_items`, `production_batch_materials_consumed` and sale/refund lines.

**Impact:** the backoffice "stock adjustments" history silently omits the two largest inbound/outbound flows. A stock discrepancy cannot be explained from that log alone; you must join four tables. Quantities themselves are correct.

### K-02 `[Low]`
`server/routes/inventory.ts:59` + `server/routes/sync.ts:898,930` + `server/routes/suppliers.ts:357` | Adjustment dates and the date carried by synced price/stock edits are taken from the client and stored unvalidated; purchase dates are likewise unvalidated | Manual adjustment dated `2099-01-01` → stored as-is and listable by that period; `PRICE_STOCK_EDIT` with `payload.date: 2099-03-03` → adjustment row dated 2099 | Apply the same timestamp rule used elsewhere (parseable, not in the future, 1 h skew).

### K-03 `[Medium]`
`server/routes/sync.ts:871-892` | Offline `PRICE_STOCK_EDIT` accepts any finite `stock_delta` with no magnitude ceiling, so a queued edit can erase or inflate stock in one action | `stock_delta: -1_000_000` → **200**, stock went from 300 to **−999 699**, adjustment row written | Add a sanity ceiling (the sale path uses 1 000 000 per line) and surface rejected deltas in the flush result. Whether offline clients should be allowed to move stock at all is Phase 6's question; the magnitude guard belongs here.

### K-04 `[Info]`
`server/routes/inventory.ts:74-78` | Negative stock can also be produced by a manual adjustment or a sale without a floor | By design (AGENTS.md: bulk liquids may go negative). No action proposed; recorded so the next reader does not treat −301 as a bug.

---

## 3. Decision taken (K-01)

**Option 1 — unified ledger**, chosen on 2026-11-16: a read-only `GET /api/inventory/movements` unions every source, and the backoffice shows it as "Mouvements de Stock — Toutes Sources". No schema change, historical data visible immediately.

### Options considered

1. **Unified ledger (recommended)** — add `GET /api/inventory/movements` that unions the four sources with a `source` column, and use it in the backoffice. No schema change, no duplicated rows, historical data becomes visible immediately.
2. **Write rows for new movements** — start logging `PURCHASE` and `PRODUCTION` rows in `inventory_adjustments`. Simpler query, but old periods stay incomplete and the table mixes manual corrections with automatic flows.
3. **Both** — unified view plus forward-looking rows.

K-02 and K-03 are safe to fix either way.

---

## 4. Remediation status (applied 2026-11-16)

| Finding | Status | Implementation |
| --- | --- | --- |
| K-01 incomplete movement ledger | **Fixed** | `GET /api/inventory/movements` unions `inventory_adjustments`, `purchase_items`, `production_batch_materials_consumed`, `production_batches` output, `sale_items` and `refund_items`, with `source`, signed `quantity_delta`, item name/unit and reference. Filters: `item_type`, `item_id`, `source`, `start_date`/`end_date` (Tunis days), `limit` (max 2000). Purchase `RESALE_PRODUCT` is normalised to `PRODUCT`. The backoffice renders the ledger next to the adjustment journal |
| K-02 unvalidated dates | **Fixed** | manual adjustments and purchases go through `requirePastTimestamp` (parseable, not future, 1 h skew); `PRICE_STOCK_EDIT` validates `payload.date` and reports a failed operation instead of writing a 2099 row |
| K-03 unbounded offline delta | **Fixed** | ±1 000 000 per movement for manual adjustments and synced edits (delta and legacy-absolute forms); rejected sync operations appear in `failed` with a reason |
| K-04 negative stock | **No change** | intended behaviour |

**Tests:** `server/routes/inventory.movements.test.ts` (5 cases: union with signed deltas, filters, adjustment/purchase date bounds, oversized manual adjustment, future-dated and oversized synced edits).

---

## 5. Limits

- Production was verified through its existing test and by code reading, not by a fresh probe (building a formulation + family fixture duplicates that suite).
- Multi-process concurrency not exercised; legacy absolute sync reads then writes stock, which could lose an update only with two server processes.
- No browser run; the adjustments UI claim is from source inspection.
- Container stock flows (loans/returns) belong to Phase 7.
