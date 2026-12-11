# Capability matrix — Phase 0

**Date:** 2026-12-09  
**Branch:** `inventory-v2`  
**Scope:** one installation = one business, one legal entity. No multi-tenancy.  
**Source plan:** [`pos-platform-handover-2026-12-08.md`](pos-platform-handover-2026-12-08.md)

This is the Phase 0 ticket 1 evidence table: every requested capability marked
**EXISTS / PARTIAL / MISSING**, with the current owner, phase and risk. It is a
snapshot, not a promise. A capability is **EXISTS** only when the flow is
end-to-end (data + API + UI + tests); schema-only foundations are **PARTIAL**.

## Reading the states

| State | Meaning |
|---|---|
| **EXISTS** | Data, server enforcement and a usable UI flow are shipped and tested. |
| **PARTIAL** | Some layers exist (often schema/service), but the end-to-end flow, UI, enforcement or tests are incomplete. |
| **MISSING** | No implementation beyond a placeholder, setting or plan. |

## Matrix

| # | Capability | State | Current owner (tables / routes / services / UI) | Phase | Risk | Main gap |
|---|---|---|---|---|---|---|
| 1 | MANAGER role | **PARTIAL** | `cashiers`, `auth_sessions`; `shared/roles.ts`, `server/db/migrations.ts`, `sessionService`, `requireManager`/`requireCapability`; `CashiersView`, `PosCashierModal` | P0 | High | Role, session, migration and capability map exist. Most operational routes still call `requireAdmin`; no manager back-office tab or lane supervision. |
| 2 | Manager approval (PIN, single-use grant) | **PARTIAL** | `approval_grants`, `approvalService`, `POST /api/auth/approve`, sale/refund consumers; `requestApprovalGrant` | P0 | High | ADMIN/MANAGER PINs issue scoped grants; manager direct capability works for price/refund. Seven declared scopes have no consumer yet. |
| 3 | Immutable exception log | **PARTIAL** | `audit_log` + `writeAudit`; `GET /api/security/exceptions`; SecurityTab exception log/CSV; sale/approval context | P0 | High | Columns, context, hash chain, manager API and admin UI exist. No manager-only tab, date/action/actor filters, retention/PII policy or DB-level append-only trigger. |
| 4 | Employee purchase / employee discount | **MISSING** | Only `EMPLOYEE_PURCHASE` approval scope; `EmployeePreview` is a capability preview, not a sale flow | P0 | Medium | No employee flag, discount rule, limit, excluded products, sale marker, report, self-approval block or return path. |
| 5 | Business profile, flags, progressive disclosure | **PARTIAL** | `settings`, `business_preset`, `enabled_modules`, `shared/capabilities.ts`, `shared/posProfile.ts`, `GET /api/capabilities` | P0/P1 | Medium | Server-resolved profile + 14 default-off flags with dependencies/conflicts. No settings UI, pack manifest, vertical disclosure matrix wiring or kill switch. |
| 6 | Server search / pagination (5k–50k SKUs) | **PARTIAL** | `posCatalogueService.listPosCataloguePage` (keyset), `GET /api/pos/catalogue`; POS online search; `listProductModels` in the back office | P1 | Medium | Back office is server-paginated; POS search now uses the server for 2+ chars but bootstrap is still a full snapshot, so 50k start-up and virtualized list are not done. |
| 7 | Variant matrix | **PARTIAL** | `product_options`, `option_values`, `sku_option_values`; POS projection now exposes options + per-SKU values; picker filters by option values; `CatalogV2Tab` parser; per-SKU `image_url` edited in the SKU dialog and rendered in the catalogue/POS (https/same-origin only); bulk edit of tracking flags/policy/availability (≤500 SKUs); variant editor for any option count (2-D grid for two options, flat table for 1/3+) covering prices, primary barcode and image with price-batch history; option-value rename with recomputed variant labels | P2 | High | Flat 3+-option editor does not edit stock levels; no per-variant supplier/cost fields. |
| 8 | Serials / IMEI | **PARTIAL** | `serials`, `serial_movements`, `serial_repairs`, `skus.track_serials`, `skus.warranty_months`; ADMIN registry + catalogue dialog (list/add/status); SKU editor toggle + warranty months; purchase receipt creates one serial per unit (`purchase_item_id` + RECEIVED); POS serial picker; `sale_items.serial_id`; sale marks SOLD + activates warranty, full refund RETURNED, supplier return SCRAPPED (`RETURNED_TO_SUPPLIER`) with per-unit selection, void returns all in-stock serials; SAV lookup by IMEI with open work queue, SAV-YYYYMMDD tickets (`RECEIVED→IN_REPAIR→READY→RETURNED/CANCELLED`) and a printable bon de dépôt; recall campaigns for a sold serial (customer snapshot, contact status, ADMIN CSV) | P2 | High | No trade-in or automatic recall notification; serialized return without a receipt; one serial per line at sale; capture is online-only. |
| 9 | Lots / expiry | **PARTIAL** | `lots`, `skus.track_lots`, `stock_moves.lot_id`; lot create/list/update API; FEFO POS picker (expired lots hidden); expired-lot sale refusal against the sale date (`LOT_EXPIRED`); `sale_items.lot_id`; purchase lot entry (`purchase_items.lot_id`) and supplier-return lot reversal; sale/refund lot restore (expired lots included); ADMIN expiry watch + recall trace (report tab 7); lot recall campaigns with customer contact status/CSV; location/lot stocktakes with variance posting and an optional zero-stock SKU/real-lot sweep (catalogue **Inventaire**) | P2 | High | No automatic FEFO substitution or purchase-return lot picker. |
| 10 | Kits / bundles | **PARTIAL** | v2 `bundle_items` + `BUNDLE` SKU; ADMIN list/add/remove component APIs and catalogue **Composants** dialog for VIRTUAL bundles; priority substitutes for a short component (online sales only); ASSEMBLED keeps stock on the bundle; legacy `product_bundles`; `boms` | P2 | High | Legacy bundle system is still a duplicate; a SKU can have both a bundle recipe and a BOM; no substitution on offline/SYNC replays. |
| 11 | Stock locations / ATP / reservations | **PARTIAL** | `stock_locations` with `VAN/POP_UP/MARKET`, ADMIN location API, atomic transfers, catalogue **Emplacements** panel with per-location/per-lot stock; `stock_moves.location_id`; `stock_reservations` + `/api/inventory/availability` ATP and the **Réservations** panel (create/cancel/fulfill/expire, no overbooking); online `BLOCK` sales subtract active reservations at the sale location; per-device POS sale location (`sales.location_id`, picker, location-aware bootstrap/search/sync pull, offline payload freeze, refunds restore there); `stock_reservation_policy=ALL` optionally protects `ALLOW_NEGATIVE` sales too | P2/P4 | High | No per-location cost policy or per-location reporting drill-down. SYNC replays and already-completed offline sales are never blocked by reservations. |
| 12 | Price lists | **MISSING** | `shared/pricing.ts` tiers; `price_update_batches`/`sku_price_history`; catalogue bulk-price preview/apply dialog (old→new per SKU, one batch + reason) | P2 | High | No named customer/channel/location/date price list or scheduled pricing. Single-SKU edits still bypass price history. |
| 13 | Promotions / coupons | **PARTIAL** | `promotions`, `promotion_redemptions`, `promotionService`; ADMIN CRUD + audit; session-gated `POST /api/promotions/validate`; sale `promotion_code` with frozen `promotion_snapshot_json` and in-transaction redemption; Settings → Promotions; POS coupon dialog + dock chip (online-only, cleared when the cart subtotal changes) | P2 | High | Code/percent/fixed, minimum, date window and usage cap with one redemption per sale. No stacking/exclusion groups, product/category/channel scoping, automatic application or redemption reversal on refund. Price lists remain parked. |
| 14 | Returns / exchanges / gift receipts | **PARTIAL** | `refunds`, `refund_items`, `credit_notes`; `RefundModal`; refund API/tests; non-restock returns (`refund_items.restock/restock_reason`, mandatory reason, stock not restored, serialized lines excluded); recorded **bon cadeau** (`gift_receipts`, `POST /api/sales/:id/gift-receipt`, code + sale-anchored expiry, refund-aware remaining qty, `GET /api/sales/gift-receipts/:code` verification, audited, 58/80mm print); exchange is an avoir linked to its replacement sale (`sales.exchange_refund_id`/`refunds.exchange_sale_id`, online-only, RefundModal wizard) | P2 | High | Strong partial-return/avoir flow. No return-without-receipt; non-restock returns are not counted in the shrinkage report. |
| 15 | Quotes / deposits / layaway | **MISSING** | `client_orders` is a delivery order; held carts are local drafts | P3 | High | No quote, deposit, layaway balance, expiry or proforma; no unified order state machine. |
| 16 | Loyalty / gift cards | **PARTIAL** | `customer_wallet_transactions` (store credit); `loyalty_accounts`/`loyalty_transactions` with settings, ADMIN adjust, liability report, server-priced checkout redemption (VAT-recomputed discount), earn on net TTC, refund reversal, POS points dialog | P3 | Medium | Points only. No gift-card issuance/redemption, tiers, expiry, automatic campaigns or customer-360 loyalty panel. |
| 17 | B2B portal | **PARTIAL** | `client_orders`, `delivery_zones`, `portal_ingest_token_*`, `POST /api/portal/orders` | P3 | Medium | ERP ingest, pricing, token rotation and conversion exist. Customer-facing portal is a separate node; no account/quote portal here. |
| 18 | Mobile field flows | **PARTIAL** | Capacitor/PWA, responsive POS, offline queue, camera | P3 | High | No route/visit, van stock, POD, BOPIS pick, field payments or device management. |
| 19 | Multi-lane / supervisor / cash pickup | **PARTIAL** | `counters`, `register_sessions`, `register_cash_movements` | P4 | High | Multi-counter sessions exist. No supervisor station, lane dashboard, safe drop/dual control or pickup reconciliation. |
| 20 | Hardware abstraction | **PARTIAL** | ESC/POS USB/serial/BT/native SPP, drawer, scanner; `/api/hardware` | P4 | Medium | No TPE/card terminal, scale/PLU, customer display, label printer or device registry. Two ESC/POS builders. |
| 21 | Forecasting / replenishment | **PARTIAL** | `skus.min_stock`, low-stock filter, negative-stock report; velocity/days-of-cover replenishment with supplier grouping and supplier CSV | P4 | Medium | No lead-time/forecast confidence, approval workflow, purchase-order creation or scheduled reports. |
| 22 | Installer / CI / release seal | **PARTIAL** | systemd/logrotate templates, GitHub Actions, Capacitor Android | P4 | High | No installer/appliance, Windows decision, signed APK/AAB, compiled server artifact, EULA/LICENSE or confirmed first CI run. |

**Summary:** 0 **EXISTS**, 15 **PARTIAL**, 7 **MISSING**. Phase 0 deliberately
ships foundations (role, approvals, audit/exception, profile registry) without
claiming the vertical features are complete.

## Phase 0 exit criteria vs current state

| Exit criterion | State | Evidence |
|---|---|---|
| Capability matrix + ADRs approved | **In review** | This file + ADR-002…005 |
| Manager role migration tested on a DB copy | **Done** | `server/db/migrations.test.ts` (legacy CHECK rebuild, row counts, indexes, foreign keys, idempotency) |
| Approval/audit tests pass | **Done** | `approvalGrants.test.ts`, `security.test.ts`, `authSession.test.ts` |
| Baseline tests recorded; known failures triaged | **In progress** | [`docs/testing/baseline-2026-12-09.md`](../testing/baseline-2026-12-09.md) |
| No schema change without rollback/restore evidence | **Open** | Role migration is additive/widening; serials/lots/locations still need preflight + restore drill |

## Deliberate non-goals in this pass

No Phase 1 feature code, no serial/lot/location schema change, no order
unification, no promotion engine, no pack installer. Those are gated behind the
ADRs and their migration evidence.

## Evidence index

- Roles/session: `shared/roles.ts`, `server/services/sessionService.ts`,
  `server/middleware/adminGuard.ts`, `server/db/migrations.ts`.
- Approvals: `server/services/approvalService.ts`, `server/routes/auth.ts`,
  `server/services/saleService.ts`, `server/routes/sales.ts`.
- Audit: `server/services/auditLog.ts`, `server/services/auditContext.ts`,
  `server/routes/security.ts`, `server/db/schema.sql` (`audit_log`).
- Profile: `shared/posProfile.ts`, `server/services/capabilityService.ts`,
  `server/routes/settings.ts`, `GET /api/capabilities`.
- Catalogue/stock: `server/services/catalogV2Service.ts`,
  `server/services/posCatalogueService.ts`, `server/services/stockLedgerService.ts`,
  `server/db/schema.sql`.
- Orders: `server/routes/clientOrders.ts`, `server/services/clientOrderService.ts`,
  `server/db/schema.sql` (`client_orders`).
- Duplication: [`duplicate-audit-2026-12-09.md`](duplicate-audit-2026-12-09.md).
