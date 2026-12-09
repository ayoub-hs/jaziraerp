# Duplicate-systems audit — Phase 0

**Date:** 2026-12-09  
**Branch:** `inventory-v2`  
**Scope:** find every place where the same POS/ERP concept is implemented twice,
and name the single owner before Phase 1+ starts.

Rule: a duplicate is not automatically deleted. It is either **retired**,
**migrated** or **wrapped by an adapter**, with a test proving the old surface
cannot diverge. Historical fiscal/stock data is never rewritten in place.

## 1. Ownership decisions

| Domain | Single owner | Duplicate / legacy | Decision |
|---|---|---|---|
| Product kits | v2 `bundle_items` + a `BUNDLE` SKU (`skus.bundle_mode`) | `product_bundles` / `product_bundle_items` + `/api/bundles` | **Retire** legacy after export; no client caller today. Keep v2 as the only kit model. |
| Recipes | `boms` / `bom_lines` for manufactured outputs | A SKU can also have `bundle_items` | **Invariant**: VIRTUAL bundle → `bundle_items`; ASSEMBLED/manufactured → `boms`. Add a cross-check in Phase 2. |
| Orders | `client_orders` + `client_order_items` + `client_order_deliveries`; `clientOrderService` | `sales` is the commercial truth; `delivery_notes` owns BL numbers | **Extend**, do not replace. Order header is a quote/order snapshot; delivery legs link to `sales`/`delivery_notes`. |
| Invoices | `fiscal_invoices` (deferred) + `sales.invoice_number` (immediate) share `FAC-YYYY` | Two print/cancel paths | **Projection**: if both stores remain, `sales.invoice_number` must be a projection of the fiscal invoice; one cancellation service. ADR-004. |
| Approvals | `approval_grants` + `approvalService` | None | **Keep**; manager is another approver, never a second flow. |
| Audit | `audit_log` + `writeAudit` | Device-local `pending_sync_queue.needs_review` | **Keep one log**; exception view is a read model. Server-side exception rows must also be created for sync review. |
| Stock ledger | `stock_moves` + `recordStockMove` + `stock_levels`/`stock_origin_levels` | `inventory_adjustments` journal, `/api/catalog-v2/stock/move` | **One writer**. Inventory adjustment keeps reason metadata; the raw stock-move route is admin-only today but bypasses the fiscal guard. |
| Locations | `stock_locations` | `register_sessions.counter_name` is a name, not a location | **Extend** `stock_locations`; counters are not stock locations. |
| Lots | `lots` + `stock_moves.lot_id` | Synthetic default lot per tracked SKU | **Keep schema**, no real lot flow yet. Do not add a second lot table. |
| Pricing | `shared/pricing.ts` | `product_bundles.price`; client-side service pricing; `src/services/taxCatalog.ts` duplicate `findSaleProfile` | **One resolver**; delete the dead tax resolver and pack price. Service prices need a server resolver. |
| Price history | `price_update_batches` + `sku_price_history` | Single-SKU `updateSku` and sync edits bypass history | **One price mutator** that always writes history. |
| Catalogue delta | `catalog_changes` / rev feed | `/api/sync/delta` timestamp feed; `stock_changes` | **One rev feed per data class**; wire the client to exactly one. |
| Search/scan | `posCatalog` resolver + `GET /api/catalog-v2/lookup/:barcode` | Price lookup inline filter; client only ships `barcodes`, server also resolves `product_identifiers` | **One code projection** covering barcode + ISBN/PLU; shared by POS, price check and server lookup. |
| Receipts | One ESC/POS builder + one HTML renderer | `src/services/hardware/escpos.ts` and `server/routes/hardware.ts` both build receipts | **One builder** (shared module) or a golden test proving byte equality. |
| Offline effects | `queueOfflineSale` + `applyCompletedSale` (+ `applied_sales`) | `recordCompletedSale`, `restoreQueuedSale` | **Delete dead `recordCompletedSale`**; extract one local stock/wallet patch helper for apply/restore. |
| Idempotency | `processed_requests` for online, `sync_processed` for replay | Two ledgers with different namespaces | **Keep two surfaces, one rule**: every sale path uses exactly one, documented. |
| Sale engine | `createSale` (`saleService`) for POS/convert/sync | `createCatalogV2Sale` writes the same tables | **Converge**. Until then, v2 must enforce the same register, tender, approval and idempotency guards. |

## 2. Top duplication risks (ranked)

1. **Two sale engines.** `/api/sales`, order conversion and `/api/sync/flush`
   use `createSale`; `/api/catalog-v2/sales` uses `createCatalogV2Sale`. The
   second engine historically trusted `actor_role` from the request body and
   skipped register/tender/idempotency policy. The role spoof is fixed
   (`7897e60`); the remaining policy gaps are still open. **Owner:** POS Core /
   Platform. **Gate:** no new caller until a parity test covers register,
   tender policy, approval grants and idempotency.
2. **Legacy bundle tables with a broken shape.** `server/db/index.ts` creates
   `product_bundle_items(product_id)`, while `schema.sql` and `/api/bundles` use
   `sku_id`. An upgraded database can keep the old table and break the route.
   **Owner:** Catalogue. **Gate:** export + drop legacy tables, or migrate the
   route to v2.
3. **A SKU can be both a virtual bundle and a BOM output.** Neither
   `addBundleItem` nor `createBom` rejects the other. A ticket sale deducts
   components while production also consumes them. **Owner:** Inventory.
   **Gate:** one recipe per SKU invariant before Phase 2 stock work.
4. **Stock writes outside the fiscal journal.** `/api/catalog-v2/stock/move`
   calls `recordStockMove` directly (admin-only, but no `ensurePeriodOpen` and
   no adjustment reason row). **Owner:** Inventory. **Gate:** route through the
   same adjustment service or remove the route.
5. **Price changes bypass history.** Only bulk price updates write
   `sku_price_history`; `updateSku` and sync `PRICE_STOCK_EDIT` do not.
   **Owner:** Pricing. **Gate:** one price mutator + golden history test.
6. **Catalogue delta is split three ways.** `catalog_changes` misses single-SKU
   edits; `/api/sync/delta` uses timestamps; `stock_changes` is separate.
   **Owner:** Platform/Catalogue. **Gate:** one rev feed, one client consumer.
7. **Dead offline mutation path.** `syncManager.recordCompletedSale` duplicates
   the stock/wallet patch without `applied_sales`; a future caller can
   double-decrement. **Owner:** Platform/Offline. **Gate:** delete or route
   through `applyCompletedSale`.
8. **Device-only exception queue.** Sync review lives only in IndexedDB; losing
   the device loses the exception. **Owner:** Platform. **Gate:** write a
   server exception row at sync-review time and expose it in
   `/api/security/exceptions`.
9. **Two invoice stores and two print/cancel paths.** `sales.invoice_number`
   and `fiscal_invoices` both issue `FAC`; reports must read both. **Owner:**
   Fiscal. **Gate:** ADR-004 + a reconciliation test before any report change.
10. **Two ESC/POS receipt builders.** Client and server can print different
    bytes for the same sale (timbre, retention, legal mentions). **Owner:**
    Hardware/Fiscal. **Gate:** shared builder or byte-equality golden test.

## 3. Dead / orphan surfaces (cleanup candidates)

These have no production caller today; do not build on them:

- `/api/bundles` + `product_bundles` / `product_bundle_items`.
- `POST /api/catalog-v2/bundles/:id/items` has no GET/DELETE or UI.
- `/api/catalog-v2/changes`, `/api/catalog-v2/stock/changes`, `/api/sync/delta`.
- `/api/sales/preview` (test-only; POS recomputes locally).
- `PRICE_STOCK_EDIT` queue action has a server handler and tests but no client
  producer.
- `syncManager.recordCompletedSale` (no caller).
- `src/services/taxCatalog.ts` `findSaleProfile` (dead duplicate of
  `posCart.ts`).
- `src/components/shared/TraitePrintModal.tsx` (never rendered).
- Legacy `products` columns (`type`, `is_service`, `size_volume`, `isbn`,
  `author`, `publisher`, `stock_policy`) are maintained by migrations but not
  read by the v2 flow.

## 4. Verification of this audit

- Role spoof regression: `server/services/catalogV2SaleService.test.ts`
  ("ignores a client-supplied actor_role").
- Bundle shape: `server/db/index.ts` vs `server/db/schema.sql` reviewed.
- Invoice split: `server/routes/sales.ts`, `server/services/fiscalInvoiceService.ts`.
- Offline: `src/services/syncManager.ts`, `src/components/pos-v2/posSale.ts`.
- Price history: `server/services/catalogV2Service.ts` (`applyBulkPrices`,
  `updateSku`), `server/routes/sync.ts` (`PRICE_STOCK_EDIT`).

## 5. What this audit does not decide

Deletion order, data export format, fiscal invoice merge mechanics, serial/lot
schema and order unification are ADR items. No table is dropped in Phase 0.
