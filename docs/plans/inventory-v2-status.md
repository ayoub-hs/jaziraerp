# Inventory v2 — gate status

Branch: `inventory-v2`  
Baseline: `pre-inventory-v2`  
Strategy: true B (big-bang schema replacement; no legacy facades)

> **Current state — 2026-12-03:** code HEAD `51b6c46` (stock libre-first policy
> and business-date test fixes), followed by the status documentation commit.
> The full suite is **257 files / 1,642 tests**, E2E **69/69**, invariants
> 20×300, and the build writes 82 precompressed siblings. The live database was
> reset to a fresh v2 schema and seeded with the demo dataset on 2026-12-03;
> auth is configured and `fiscal_origin_mode=ENABLED`. The “Still missing vs v1”
> list in the 2026-11-26 audit section below is that audit snapshot and is
> superseded:
> tenders, pack/UoM sales, refunds, register close/blind count, cash
> movements, opening cash, cashier attribution, held carts, discounts/price
> override and hardware code paths are implemented and covered by E2E
> 03/05/06/08/09. Physical hardware remains unverified.
> The older full-suite and E2E counts later in this file are historical gate
> records, not the current totals.

## PosV2 audit (2026-11-26)

Full audit: `docs/audit-2026-11-26-pos/00_SUMMARY.md`.

Fixed during the audit: desktop viewport layout, mobile cart drawer/header,
44px mobile touch targets, reseller/wholesale pricing, local stock/wallet
mirror after online sales, session-required checkout, exact barcode Enter and
receipt printing.

Still missing vs v1: cheque/traite/transfer/split tenders, pack/UoM sales,
refunds, session close/blind count/cash movements, opening cash, cashier
attribution, held carts, discounts/price override, scanner/camera/hardware.

## Live deployment note (2026-11-26)

The v2 branch now serves a **fresh v2 database** at `data/erp.sqlite`
(`/api/auth/status` reports `configured: false`). The pre-v2 database was not
deleted:

- Preserved live copy: `data/erp-pre-v2-20261126.sqlite` (+ its WAL/SHM).
- Verified backup: `backups/pre-v2-live-final-20261126.sqlite`
  (47 products, 36 sales, 8 customers, 8 purchases).
- The `pre-inventory-v2` worktree remains at
  `/home/admin/VibeCoding/JaziraERP-legacy` for rollback, but the systemd
  service no longer runs it and `package.json` is back to `tsx server/index.ts`.

`SecuritySetupGate` blocks PosV2 and BackofficeApp until the first-run
ADMIN PIN + master password are configured. No default credentials are seeded.

## Confirmed decisions

- Absolute-balance stock sync; pruned change tables.
- Weighted-average costing.
- Negative stock allowed and flagged; never silently blocked.
- `is_sellable` for raw materials.
- `PRAGMA foreign_keys = ON` in app, test app and seed scripts.
- `variant_key = 'default'` for simple products.
- `barcodes.sku_id NOT NULL`.
- Lazy-load new screens.
- One status file per gate; red-test counts reported per phase.

## Gate 0 — golden baseline (complete)

Captured from the legacy app before destructive migration:

- 19% sale.
- 13% sale.
- Mixed 19%/13% sale.
- Line discount.
- Global discount.
- Partial refund + avoir.
- Full refund.
- Service sale.
- VAT return.
- Sales by customer.
- Sales by register.
- Z report.
- Cheque receivable sale.
- Purchase + supplier debt.
- Purchase return.
- Offline sync replay.

Normalized fixture: `tests/golden/inventory-v2-golden.json`  
The legacy capture script was retired with the legacy tables; the fixture remains the historical comparison input.

Not capturable from the legacy app: virtual bundle sale. The legacy sales path has no virtual-bundle support; this will be a v2-only golden scenario.

No test deletions or skips.

## Gate 1 — schema replacement (complete)

- `product_models` renamed to `products`.
- `product_families`, old `products`-as-SKU and `product_pack_sizes` dropped.
- `skus.product_id` now references `products`; `variant_key` defaults to `default`.
- `is_sellable` and `stock_policy` added to `skus`.
- Legacy `/api/products`, `routes/materials.ts`, `/pos-v2` and the separate catalogue route are still present and intentionally red; they are removed in the UI/legacy cleanup gate.

## Gate 2 — sales, stock and reports (complete for v2)

Green v2 gates:

- 19%, 13%, mixed-rate sales.
- Line and global discounts.
- Service sale: zero stock moves.
- Negative stock allowed and flagged.
- Non-sellable SKU rejected.
- Weighted-average outbound costing.
- VAT return, sales-by-customer, sales-by-register and Z include v2 sales.
- Receipt number format `REC-YYYYMMDD-NNNN`.
- Fiscal lock rejects a v2 sale in a locked month.
- `SALE_CREATED` audit entry.
- Ledger rebuild has no diff.

Full suite at this gate: **60 failed files / 484 failed tests; 157 passed files / 990 passed tests**. Expected while legacy fixtures/routes still target the removed family/products schema. No tests skipped or deleted.

## Gate 3 — purchases and suppliers (complete for v2)

Green:
- SKU purchase receipt with base quantity and landed cost.
- Supplier debt ticket.
- Purchase return with SKU stock reversal and supplier debt reduction.
- Purchase detail joins SKU names without legacy `products.size_label`.

Red: legacy purchase tests still target `raw_materials`/family fixtures; included in the final red count below.

## Gate 4 — refunds and avoirs (complete for v2)

Green:
- Partial v2 refund, tax reversal and avoir.
- Full v2 refund and `FULLY_REFUNDED`.
- SKU stock restoration through the ledger.
- Sale detail for v2 SKU lines.

## Gate 5 — production and BOM (complete for v2)

Green:
- Versioned BOM per output SKU.
- Production order consumes components and creates output stock.
- Weighted-average input cost flows into output cost.

## Gate 6 — UI cleanup (in progress)

Changed:
- Root `/` now renders the v2 POS; `/pos-v2` is no longer a separate screen.
- Backoffice `CATALOG` now renders the v2 catalogue; separate `CATALOG_V2` tab removed.
- Legacy `/api/products` and `/api/materials` mounts removed.
- New screens remain lazy-loaded.
- v2 POS can open a register session and links to the v2 catalogue.

Still legacy:
- Other backoffice tabs (materials, production, suppliers, accounting, orders, reports UI) still consume legacy product/family props/routes.
- Their tests are part of the red count below.

## Gate 7 — absolute stock sync and pruned change tables (complete)

- Added `stock_changes` absolute-balance rows (`sku_id`, location, lot, qty, value).
- Every ledger move appends the resulting absolute balance.
- Stock change feed prunes old rows and returns `full_resync: true` when a client is behind the retained floor.
- Catalogue change feed now has the same pruned-floor/full-resync behaviour.
- Tests cover absolute balance rows and catalogue full-resync.
- Weighted-average costing and negative-stock flag remain green.

## Full-suite gate

**GREEN.** Latest full run after the SKU-native offline queue:
**1267 passed / 1267 tests; 432 passed / 432 suites, 0 failed files**.
Tag: `inventory-v2-green`.

No test is skipped or disabled. The total dropped from 1478 because tests were
deleted together with the features they covered (legacy POS shell, cart and
held-cart helpers, local catalogue mirror, dead print/label modals). Every
surviving feature keeps its coverage.

What moved to v2 for this gate:
- Sales, refunds, purchase receipts/returns, supplier debt and stock movement journal all write `skus` + `stock_moves`.
- Client orders and portal ingest price/convert `sku_id`/`uom_id` lines.
- Offline sync replay accepts SKU sales and price/stock edits, and `PosV2`
  queues SKU sales locally when the network drops (see below).
- Production uses versioned BOMs; packaging is a BOM component; cost preview is server-side.
- Inventory adjustments append ledger moves and reversal rows with `sku_id`.
- Tax profiles attach to SKUs; bulk price updates keep SKU price history.
- Raw-material products, seed scripts, stock valuation, accounting and reports read the v2 stock ledger.
- Legacy product/family/pack-size tests were rewritten against the the v2 API; none were skipped.

## Playwright E2E gate

**GREEN.** `npm run test:e2e` after rewriting the specs against PosV2 and
BackofficeApp: **15 passed / 15 tests, 0 failed** in 29.5s (desktop Chrome plus
two mobile projects), including reseller pricing.

- The suite uses the dedicated seeded DB on port 3002 and Vite on 5176.
- Coverage: auth roles and wrong PIN, blind open-session payload, PosV2 cart
  quantity/customer/cash checkout and reload, reseller price resolution, all
  back-office tabs and deep links, settings section URL, 384px responsive/touch
  targets, offline sale queue with frozen tax snapshot and reconnect sync,
  customer wallet payment, sale/invoice/BL/avoir lifecycle, SKU purchase
  return/AVF, TEJ filing and cashier read restrictions.
- No test is skipped; all fixtures are asserted to exist.

## Post-green cleanup completed

- `CATALOG` and `MATERIALS` both render `CatalogV2Tab`; `MATERIALS` filters `stock_role = 'RAW_MATERIAL'`.
- `PRODUCTION` renders `ProductionV2Tab` (BOM create/list, production launch, history).
- Back-office data loading uses `/api/catalog-v2/products`, and maps raw-material SKUs into the legacy-shaped material pickers still used by suppliers/orders.
- Orders UI now submits `sku_id` order lines.
- Dead route files `server/routes/products.ts`, `materials.ts`, `production.ts` were deleted; `recordMaterialPriceHistory` moved to a service.
- Legacy product/family/pack-size migration code was removed from `server/db/index.ts`; hardware receipt loading reads SKU/UoM snapshots.

## Final UI and materials purge

- Dropped `raw_materials`, `formulations`, `formulation_items`, `material_price_history`, `production_batches`, `production_batch_materials_consumed` and `product_packaging_items`.
- Purchases, purchase returns, inventory adjustments, stock valuation, negative-stock report, category counts and tax profile usage now use SKUs only.
- Raw materials are products with `stock_role = 'RAW_MATERIAL'` and `is_sellable = 0`; stock lives in the same `stock_moves` / `stock_levels` ledger.
- Recipes are versioned `boms` / `bom_lines`; packaging is a normal BOM component and `skus.packaging_role` is optional metadata.
- Seeders create 44 finished/resale products plus 9 raw-material SKUs and BOMs; both are idempotent.
- Deleted unmounted legacy screens and their obsolete tests: `CatalogTab`, `MaterialsTab`, `ProductionTab`, `CreateProductModal`, `BatchCostBackfillModal`, `CreateFormulationModal`, `CreateMaterialModal`, `MaterialPriceHistoryModal`.
- `CreatePurchaseModal`, `OrdersTab`, `InventoryAdjustmentModal` now receive native `SkuCatalogItem[]` and submit/read `sku_id`; the back-office loads v2 catalogue data through `BackofficeApp`.
- Removed the legacy POS entry tree: `App.tsx`, `DesktopPos`, `MobileRegister`, `src/components/pos/*`, `src/components/shared/checkout/*`, `CheckoutModal`, `src/hooks/pos/*`, `posCatalog`, and the old POS-only shared modals. Root `/` is `PosV2`; `/backoffice` is `BackofficeApp`.
- Renamed accounting response keys to `materials_valuation` / `materials_count` (no `raw_materials_*` compatibility keys).
- `tests/invariants.ts` is now a v2 ledger/BOM randomized harness; `npm run test:invariants` passes 5 seeds × 120 steps.
- Test count dropped from 1478 to the current 1267 because tests for deleted legacy screens/entry points were removed with those features and twenty-one regression tests were added for the SKU-native offline queue; no remaining test is skipped or disabled.

## Final offline and legacy-model cleanup

- `src/db/clientDb.ts` v3 deletes the old local `products`, `pack_sizes`,
  `customers`, `container_types`, `active_session` and `product_families`
  stores. v4 adds the SKU-native `skus` and `customers` mirrors; v5 adds the
  frozen `tax_catalog`, alongside `pending_sync_queue` and `receipt_counter`.
- `src/services/syncManager.ts` caches the server catalogue/customers as SKUs,
  preserves optimistic stock/wallet while sales are pending, and
  `queueOfflineSale` writes stock, wallet, debt and the outbox row in one
  Dexie transaction. A failed outbox write restores the optimistic rows in the
  test/SSR fallback; the browser transaction rolls back automatically.
- `PosV2` falls back to the cached SKU catalogue when `/api/sync/pull` or the
  bootstrap is unreachable, reserves a device receipt before checkout, queues
  the sale on network/5xx failure, and shows the pending/review counters.
- `/api/tax/catalog` is cached in IndexedDB. `buildOfflineTaxSnapshot()` uses
  the SKU profile (or the default sale profile) to freeze per-line HT/TVA and
  the component breakdown; PosV2 puts it in `tax_snapshot`, `subtotal_ht`,
  `tva_amount`, `tva_rate` and `tax_breakdown` in the queued payload.
  `createSale` SYNC mode validates the snapshot and uses it instead of the
  current tax profile, so a later rate change cannot alter the synced sale or
  receipt. `ReceiptPrintModal` reads the frozen totals for offline reprints.
- PosV2 normalizes every product model from `/api/sync/pull` and
  `/api/catalog-v2/bootstrap`; a stale server returning the pre-v2 flat product
  payload now shows a “serveur ERP n’est pas à jour” message instead of
  crashing, and `cacheCatalog()` refuses to wipe the local SKU mirror from that
  payload.
- Headless-Chromium verification against the e2e server: 44 SKUs and one tax
  profile cached, an offline sale queued with a 19% `tax_snapshot`, the receipt
  showed HT `1.849` / TVA `0.351`, and reconnect flushed it to
  `REC-326I1D-20261126-0001` with zero pending items and no console errors.
  The same run caught and fixed the overpaid-cash case: the queue stores the
  applied `cash_paid` (sale total) and the tendered `cash_tendered` separately.
- The offline payload carries `sku_id`, UoM, price, quantity, product/size/
  barcode snapshots, customer/shop snapshots, customer_id, wallet/credit
  amounts, device_id and receipt_number; `/api/sync/flush` replays it through
  `createSale` and keeps the device receipt when it is valid and unique.
- `voidReviewItem` restores the optimistic stock/wallet/debt before deleting a
  reviewed sale; retry keeps the local effects until the server reconciles it.
- Deleted the dead legacy cart stack: `utils/cart.ts`, `utils/posCart.ts`,
  `utils/saleRequest.ts`, `services/receiptPrinting.ts`,
  `services/heldCartsService.ts`, `services/cartDraftService.ts` and
  `hooks/usePersistentCart.ts`.
- `PosV2` is SKU-native: its variant picker consumes `V2Product.skus` directly
  and `FamilySizesModal` is deleted.
- Deleted dead `BarcodeLabelPrinter` (legacy `Product` props) and
  `BatchDetailModal` (no caller).
- `purchase_items`, `purchase_return_items`, `sale_items` and
  `inventory_adjustments` no longer carry `item_type`/`product_id`/
  `material_id`; every line references `sku_id`. `POST /api/inventory/adjust`
  accepts `sku_id` only.
- Purchase/return/sale queries join `skus` first and reach the product model
  through `skus.product_id`; report aliases use `product_name`, not
  `family_name`.
- The OpenAPI document no longer advertises the deleted `/products` routes and
  documents `/catalog-v2/products` plus SKU-based bundle/sale inputs.

## Remaining non-product work

- The suite is green and the product/catalogue/stock/POS/back-office entries are SKU-native. Remaining items are release work rather than model migration: installer/appliance, Windows decision, release-signed Android build, compiled server artifact, manual, import, LICENSE/EULA and first CI run.
- No release installer/manual; this is an application migration gate, not a production-readiness or legal-compliance claim.




## Red-test policy

The full suite is expected to be red until fixtures are migrated. Each gate records the number of red tests. No test for surviving functionality is skipped or deleted to make the suite green; tests for a deleted legacy feature are removed with that feature.
