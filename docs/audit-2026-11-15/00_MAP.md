# 00 — Codebase Inventory & Audit Map

**Project:** Al Jazira SHSP ERP & POS
**Audit date:** 2026-11-15
**Baseline commit:** `5aa6308` (`feat(erp): traite & virement payments, standalone SKUs, ERP modules registry`)
**Mode:** Read-only inventory. **No audit findings are recorded in this document.**
**Purpose:** Establish a complete, evidence-backed map before any finding is written.

---

## 0. Snapshot

| Item | Value | Evidence |
|---|---|---|
| Runtime | Node.js + Express 4.21, better-sqlite3 11.8, React 19 + Vite | `package.json`, `server/index.ts` |
| Server entry | `server/index.ts` | `server/index.ts:38-157` |
| Database | SQLite, default `data/erp.sqlite`, WAL, FK enforcement ON | `server/db/index.ts:12-31` |
| Schema | 46 tables, 63 foreign keys, 102 indexes, 0 triggers, 0 views | live `PRAGMA` on `data/erp.sqlite` |
| Schema source | `server/db/schema.sql` + runtime migrations in `server/db/index.ts` | `schema.sql:1-672`, `db/index.ts:33-325` |
| API surface | 26 route files, 28 routers, **189 mounted router endpoints** + health + 404 fallback | route scan, see §2 |
| Mutating surface | 103 non-GET router endpoints: 94 durable write routes, 5 read-only previews, 3 physical/FS probes, 1 PIN verification | route scan, see §2.1 |
| Client surface | 51 files under `src/` call `/api/…`, plus Dexie offline DB and sync manager | `grep -rl '/api/' src` |
| Offline model | IndexedDB outbox (`pending_sync_queue`) + `POST /api/sync/flush` | `src/db/clientDb.ts`, `src/services/syncManager.ts`, `server/routes/sync.ts` |
| Test baseline | **115 test files / 935 tests passed**; `tsc -b` exit 0 (run 2026-11-15) | `npm test`, `npx tsc -b` |
| Live DB state | Non-empty: 27 sales, 49 sale items, 5 sessions, 47 products, 8 customers, 1 purchase, 2 refunds | `SELECT COUNT(*)` per table |
| Deployment | Bind `127.0.0.1` by default; Tailscale serve for remote; Android Capacitor client | `README.md:5-14`, `server/index.ts:150-156` |

**Important:** the live database was inspected read-only for schema/columns/indexes. No business row was modified. The test run uses a temp DB (`vite.config.ts` sets `DATABASE_PATH` to `os.tmpdir()/erp-test.sqlite`).

### 0.1 Read this first

- **API:** 191 paths total (189 router endpoints + health + 404). 94 are durable writes, concentrated in products (16 non-GET), register (6), customers (8), sales/refunds (6), suppliers/purchases (7), containers (7), and orders (5).
- **DB:** 46 tables, 63 FKs across 32 tables. 14 tables have no FKs, including `settings`, `customers`, `suppliers`, `register_sessions`, `cashiers`, and `withholding_certificates`.
- **Boundary:** there is no HTTP auth middleware; `is_locked` is a written flag, not an enforced gate. Phase 0 is therefore blocking.
- **Money:** `createSale` and `processRefund` are the two highest-value paths; debt allocation and register cash are next.
- **Stock:** five independent write paths touch stock (sale, refund, purchase, production, adjustment) plus product edits and offline `PRICE_STOCK_EDIT`. No DB triggers exist.
- **Offline:** `POST /api/sync/flush` reimplements sale logic instead of calling `createSale`; parity is a dedicated phase.

---

## 1. Runtime topology

### 1.1 Server middleware order

`server/index.ts`:

1. CORS allowlist (`ALLOWED_ORIGINS` + `https://localhost`) — `server/index.ts:41-56`
2. Security headers (`nosniff`, `SAMEORIGIN`, referrer policy) — `:58-64`
3. `express.json({ limit: '10mb' })` — `:66`
4. `getDb()` schema init + daily backup schedule — `:68-72`
5. Swagger UI/spec at `/api-docs` — `:75`
6. 28 API routers — `:77-104`
7. `GET /api/health` — `:107-109`
8. `ALL /api/*` JSON 404 fallback — `:111-114`
9. Static `dist/` SPA with no-cache for `index.html`/`sw.js` — `:116-135`
10. Global error handler that hides SQLite internals — `:137-148`

**Auth boundary:** there is **no authentication or authorization middleware** in the request chain. `POST /api/auth/lock` writes `settings.is_locked='true'` (`server/routes/auth.ts:255-265`), but no route reads that flag to reject requests. Authentication is therefore a client/UI lock, not an HTTP access control. This is mapped as a structural property of the current code; whether it is exploitable depends on deployment exposure (loopback/Tailscale/firewall). It is the first area to audit.

### 1.2 Route mount map

| Mount | Router file | Endpoints |
|---|---|---:|
| `/api/auth` | `auth.ts` | 5 |
| `/api/backups` | `backup.ts` | 6 |
| `/api/materials` | `materials.ts` | 7 |
| `/api/formulations` | `formulations.ts` | 6 |
| `/api/products` | `products.ts` | 24 |
| `/api/production` | `production.ts` | 3 |
| `/api/customers` | `customers.ts` | 12 |
| `/api/suppliers` + `/api/purchases` | `suppliers.ts` (2 routers) | 9 + 3 |
| `/api/containers` | `containers.ts` | 11 |
| `/api/register` | `register.ts` | 14 |
| `/api/sales` + `/api/refunds` | `sales.ts` (2 routers) | 9 + 3 |
| `/api/inventory` | `inventory.ts` | 5 |
| `/api/accounting` | `accounting.ts` | 5 |
| `/api/sync` | `sync.ts` | 2 |
| `/api/hardware` | `hardware.ts` | 5 |
| `/api/categories` | `categories.ts` | 4 |
| `/api/reports` | `reports.ts` | 4 |
| `/api/settings` | `settings.ts` | 10 |
| `/api/version` | `version.ts` | 1 |
| `/api/delivery-zones` | `deliveryZones.ts` | 5 |
| `/api/orders` | `clientOrders.ts` | 8 |
| `/api/bundles` | `bundles.ts` | 5 |
| `/api/withholding` | `withholding.ts` | 6 |
| `/api/commercial-paper` | `commercialPaper.ts` | 6 |
| `/api/cashiers` | `cashiers.ts` | 9 |
| `/api-docs` | `swagger.ts` | 2 |
| app-level | `index.ts` | `/api/health`, `/api/*` 404 |

### 1.3 Client runtime

- `src/App.tsx` owns bootstrapping, active register session, cashier selection, the single online `POST /api/sales`, and the online→offline fallback.
- `src/db/clientDb.ts` is Dexie/IndexedDB: `products`, `pack_sizes`, `customers`, `container_types`, `active_session`, `pending_sync_queue`, `product_families`.
- `src/services/syncManager.ts` pulls `GET /api/sync/pull`, queues sales/actions, and flushes `POST /api/sync/flush`.
- Desktop POS (`src/components/desktop/DesktopPos.tsx`) and Mobile Register (`src/components/mobile/MobileRegister.tsx`) build the sale payload and call `onProcessSale`; they do not POST sales directly.
- Android/Capacitor shell talks to the same server over LAN/Tailscale. Native Bluetooth printing is a separate local path.

---

## 2. Server route inventory

**Legend**

| Mark | Meaning |
|---|---|
| **R** | Read-only HTTP endpoint |
| **W** | Durable write (DB and/or durable file) |
| **P** | Preview/calculation endpoint (POST but no durable write) |
| **X** | Physical or filesystem side effect without a business DB row |
| **A** | Authentication/verification endpoint (no durable write) |

Paths below are fully mounted paths. Alias routes are listed separately. Effects name primary tables, not every read table.

### 2.1 Counts

| Router group | Endpoints | non-GET | GET |
|---|---:|---:|---:|
| Products | 24 | 16 | 8 |
| Register | 14 | 6 | 8 |
| Customers | 12 | 8 | 4 |
| Sales + Refunds | 12 | 6 | 6 |
| Suppliers + Purchases | 12 | 7 | 5 |
| Containers | 11 | 7 | 4 |
| Settings | 10 | 6 | 4 |
| Cashiers | 9 | 4 | 5 |
| Orders | 8 | 5 | 3 |
| Materials | 7 | 3 | 4 |
| Backups | 6 | 4 | 2 |
| Commercial paper | 6 | 2 | 4 |
| Formulations | 6 | 3 | 3 |
| Withholding | 6 | 3 | 3 |
| Accounting | 5 | 2 | 3 |
| Auth | 5 | 4 | 1 |
| Bundles | 5 | 3 | 2 |
| Delivery zones | 5 | 3 | 2 |
| Hardware | 5 | 2 | 3 |
| Inventory | 5 | 4 | 1 |
| Categories | 4 | 3 | 1 |
| Reports | 4 | 0 | 4 |
| Production | 3 | 1 | 2 |
| Docs | 2 | 0 | 2 |
| Sync | 2 | 1 | 1 |
| Version | 1 | 0 | 1 |
| **Router total** | **189** | **103** | **86** |

The `non-GET` column includes previews, physical probes and PIN verification; it is not the count of durable writes. Durable writes total 94 across all routes (see marker table above).

App-level: `GET /api/health` (R), `ALL /api/*` 404 (R). Grand total **191 paths**.

Of the 103 non-GET routes: 5 are read-only previews (`POST`), 3 are physical/FS probes, 1 is PIN verification, leaving **94 durable write routes**.

### 2.2 Auth, backups, docs, hardware, cashiers, settings

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/auth/status` | Reads `settings` (`pin_hash`, `is_locked`, `shop_name`); returns configured/locked |
| W | `POST /api/auth/setup` | Writes `settings` (`pin_hash`, `master_password_hash`, `is_locked`, `is_auth_configured`, shop fields); one-time guarded |
| W | `POST /api/auth/unlock` | Verifies PIN/master password, writes `settings` failure counters, `is_locked=false`; no server session/token |
| W | `POST /api/auth/lock` | Writes `settings.is_locked=true`; no middleware consumes it |
| W | `POST /api/auth/change` | Writes `settings.pin_hash` and/or `master_password_hash` after verifying current secret |
| W | `POST /api/backups` | Creates a SQLite snapshot in `backups/`; prunes >30 days |
| R | `GET /api/backups` | Lists `.sqlite` files in `backups/` |
| R | `GET /api/backups/download/:filename` | Streams a backup file (basename + `.sqlite` guard) |
| W | `POST /api/backups/restore` | Validates then **swaps the live DB** with a filename or base64 upload; snapshots current DB first |
| X | `POST /api/backups/test-path` | Creates/writes/deletes a probe file in a caller-supplied path; `statfs` |
| W | `POST /api/backups/external` | Writes a SQLite snapshot to a configured/caller-supplied external path |
| R | `GET /api-docs` | Static HTML API browser |
| R | `GET /api-docs/openapi.json` | Serves `server/docs/openapi.ts`; only 19 documented paths (stale vs 189) |
| R | `GET /api/version` | Reads `package.json`, `dist/build-id.txt`, `BUILD_ID` |
| R | `GET /api/health` | `{status, time}` |
| R | `ALL /api/*` | JSON 404 fallback |
| R | `GET /api/hardware/drawer/status` | Detects `/dev/ttyUSB*`, `/dev/ttyACM*`, udev model |
| X | `POST /api/hardware/drawer/kick` | Writes ESC/POS pulse to serial port (physical drawer) |
| R | `GET /api/hardware/scanner/status` | Reads `/dev/input/by-id`, USB devices |
| R | `GET /api/hardware/printer/status` | Detects USB printer/device |
| X | `POST /api/hardware/printer/print` | Writes ESC/POS bytes to printer; accepts `rawBytes` or builds from `sale`/`sale_id` |
| R | `GET /api/cashiers` | Reads active/all `cashiers`; PIN omitted, `has_pin` exposed |
| R | `GET /api/cashiers/active-scheduled` | Reads `cashiers` + Africa/Tunis clock |
| W | `POST /api/cashiers` | Inserts `cashiers` with **plaintext 4-digit `pin`** |
| W | `PUT /api/cashiers/:id` | Updates `cashiers` incl. optional PIN reset/role/active |
| W | `POST /api/cashiers/set-pin` | Writes `cashiers.pin` |
| A | `POST /api/cashiers/verify-pin` | Compares plaintext PIN by id or any active cashier; no lockout/rate limit |
| R | `GET /api/cashiers/audit-sales` | Aggregates `sales` by cashier/date/session |
| R | `GET /api/cashiers/audit/sales-breakdown` | Alias of audit-sales |
| R | `GET /api/cashiers/:id/history` | Intended cashier history; queries columns absent from schema (see §7) |
| R | `GET /api/settings` | Reads all `settings` KV, with service-price defaults |
| W | `POST /api/settings` | Upserts **arbitrary** `settings` keys from request body (no whitelist) |
| W | `PUT /api/settings` | Alias of POST /api/settings |
| R | `GET /api/settings/shop` | Reads shop settings |
| W | `PUT /api/settings/shop` | Whitelisted shop keys, length/type checks |
| W | `POST /api/settings/shop` | Alias of PUT /api/settings/shop |
| R | `GET /api/settings/storage` | Reads external backup path/auto flag |
| W | `PUT /api/settings/storage` | Writes `external_backup_path`, `auto_backup_on_z_report` |
| R | `GET /api/settings/commercial-paper-layout` | Reads print calibration keys |
| W | `PUT /api/settings/commercial-paper-layout` | Writes print calibration keys |

### 2.3 Catalog: products, categories, bundles, materials

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/products/families` | Families + products + pack sizes; N+1 reads |
| W | `POST /api/products/families` | Inserts `product_families` |
| R | `GET /api/products/families/:id` | Family + products + pack sizes |
| W | `PUT /api/products/families/:id` | Updates `product_families` (name/category/type/formulation/image/active) |
| R | `GET /api/products` | SKU list with family, pack sizes, low-stock flag |
| R | `GET /api/products/isbn/:isbn` | Lookup by ISBN/barcode (normalized) |
| R | `GET /api/products/lookup/:barcode` | POS lookup: SKU barcode, pack-size barcode, ISBN, family fallback |
| R | `GET /api/products/cost-preview` | Computes current vs calculated unit cost for manufactured SKUs |
| P | `POST /api/products/backfill-size-preview` | Scans manufactured products with `size_volume IS NULL`; no write |
| W | `POST /api/products/backfill-size-confirm` | Writes `products.size_volume` for selected NULL-size SKUs; reports valuation |
| P | `POST /api/products/batch-cost-preview` | Recomputes unit cost/valuation delta; no write |
| W | `POST /api/products/batch-cost-confirm` | Recomputes server-side and writes `products.cost_reference`; rejects client/server cost mismatch 409 |
| P | `POST /api/products/preview-cost` | Live unit-cost preview for a family/size/packaging; no write |
| R | `GET /api/products/:id` | SKU + pack sizes + packaging BOM |
| W | `POST /api/products` | Creates family (optional) + SKU + packaging + opening stock + `inventory_adjustments`; computes cost |
| W | `PUT /api/products/:id` | Updates prices/stock/cost/flags; writes `inventory_adjustments` delta on stock change |
| W | `POST /api/products/:id/pack-sizes` | Inserts `product_pack_sizes` (multiplier ≥ 2, optional price override/barcode) |
| W | `DELETE /api/products/pack-sizes/:packId` | Deletes pack size if not referenced in `sale_items` |
| R | `GET /api/products/:id/packaging` | Reads `product_packaging_items` + material |
| W | `POST /api/products/:id/packaging` | Inserts packaging BOM line (MANUFACTURED only; category allowlist) |
| W | `PUT /api/products/:id/packaging/:itemId` | Updates `quantity_per_unit` |
| W | `DELETE /api/products/:id/packaging/:itemId` | Deletes packaging BOM line |
| W | `DELETE /api/products/families/:id` | Deletes family only if no SKUs |
| W | `DELETE /api/products/:id` | Deletes SKU only if unreferenced by sales/batches/purchases/adjustments/refunds |
| R | `GET /api/categories` | Merges `categories` + distinct family/material categories with counts |
| W | `POST /api/categories` | Inserts `categories` (unique name) |
| W | `PUT /api/categories/rename` | Updates `categories`, cascades string `category` in `product_families`/`raw_materials` |
| W | `DELETE /api/categories/:name` | Deletes unused category |
| R | `GET /api/bundles` | Bundles + items + computed retail sum |
| R | `GET /api/bundles/:id` | Single bundle + items |
| W | `POST /api/bundles` | Inserts `product_bundles` + `product_bundle_items` |
| W | `PUT /api/bundles/:id` | Updates bundle and optionally replaces all items |
| W | `DELETE /api/bundles/:id` | Soft-deactivate by default; `?hard=true` deletes bundle + items |
| R | `GET /api/materials` | Raw materials + supplier + current weighted cost + low-stock flag |
| R | `GET /api/materials/:id` | Material + price history + current cost |
| W | `POST /api/materials` | Inserts `raw_materials` and optional initial `material_price_history` |
| W | `PUT /api/materials/:id` | Updates metadata; optional price-history row if cost supplied |
| R | `GET /api/materials/:id/history` | Price history ascending |
| R | `GET /api/materials/:id/price-history` | Alias of history |
| W | `DELETE /api/materials/:id` | Deletes only if not referenced by formulations/batches/purchases/adjustments |

### 2.4 Manufacturing: formulations and production

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/formulations` | Formulations + computed cost per unit |
| R | `GET /api/formulations/:id` | Formulation + itemized cost |
| R | `GET /api/formulations/:id/preview-batch` | Batch requirements/cost preview; no write |
| W | `POST /api/formulations` | Inserts `formulations` + `formulation_items` in one transaction |
| W | `PUT /api/formulations/:id` | Updates header and replaces items if supplied |
| W | `DELETE /api/formulations/:id` | Deletes only if no linked family/batches |
| R | `GET /api/production/batches` | Batch history + formulation/product |
| R | `GET /api/production/batches/:id` | Batch + consumed materials |
| W | `POST /api/production/batches` | **Consumes `raw_materials.stock_quantity`, adds `products.stock_quantity`, writes `production_batches` + `production_batch_materials_consumed`, sets `products.cost_reference`**; allows negative stock with warnings |

### 2.5 Suppliers and purchases

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/suppliers` | Suppliers + open debt summary |
| R | `GET /api/suppliers/:id` | Supplier + debt tickets |
| W | `POST /api/suppliers` | Inserts `suppliers` |
| W | `PUT /api/suppliers/:id` | Updates `suppliers` |
| W | `DELETE /api/suppliers/:id` | Soft-deactivate if referenced; else delete |
| R | `GET /api/suppliers/:id/tickets` | Debt tickets by status |
| W | `POST /api/suppliers/:id/payments` | **Money out:** client-key idempotent (optional `client_request_id`); inserts `supplier_payments`, FIFO `supplier_payment_allocations`, updates `supplier_debt_tickets`; optional `commercial_paper` (ISSUED) after payment commit |
| W | `POST /api/suppliers/:id/debt/repay` | Alias of payments |
| W | `POST /api/suppliers/:id/pay-debt` | Alias of payments |
| R | `GET /api/purchases` | Purchases + supplier + debt/cash split |
| R | `GET /api/purchases/:id` | Purchase + items |
| W | `POST /api/purchases` | **Stock in:** inserts `purchases` + `purchase_items`; increases `raw_materials.stock_quantity`/`products.stock_quantity`; updates `latest_purchase_cost`/`cost_reference`; writes `material_price_history`; optional `commercial_paper`; creates `supplier_debt_tickets` and initial `supplier_payments`/allocations when CREDIT |

### 2.6 Sales and refunds

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/sales` | Sales list with customer/session/item count; filters, limit ≤ 500 |
| R | `GET /api/sales/:id` | Sale + items + payments + customer; accepts id or receipt number |
| W | `POST /api/sales/:id/delivery-note` | Creates or returns 1:1 `delivery_notes` row for a completed sale |
| R | `GET /api/sales/:id/delivery-note` | Reads delivery note |
| W | `POST /api/sales` | **Core money/stock path:** client-key idempotent (optional `client_request_id`); validates tender; deducts `products.stock_quantity`; inserts `sales` + `sale_items`; inserts `commercial_paper` for check/traite; debits wallet + `customer_wallet_transactions`; creates `customer_debt_tickets`; creates container loans/transactions; completes idempotency row |
| R | `GET /api/sales/:id/refunds` | Refunds + items for a sale |
| W | `POST /api/sales/:id/refund` | **Core money/stock path:** client-key idempotent (optional `client_request_id`); computes item refunds with pro-rata global discount; inserts `refunds` + `refund_items`; restores `products.stock_quantity`; credits wallet; reduces the sale-specific debt ticket; updates sale status |
| R | `GET /api/sales/:id/refund/preview` | Read-only refund calculation/capacities |
| P | `POST /api/sales/:id/refund/preview` | Read-only refund calculation/capacities |
| W | `POST /api/refunds` | Process refund by `sale_id` in body (delegates to same handler) |
| P | `POST /api/refunds/preview` | Read-only refund preview by `sale_id` |
| R | `GET /api/refunds/:id` | Reads a refund row |

### 2.7 Register and cash

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/register/counters` | Counter list |
| W | `POST /api/register/counters` | Inserts or reactivates `counters` |
| W | `DELETE /api/register/counters/:id` | Deletes if no sessions; else deactivates |
| R | `GET /api/register/current` | Open session for counter + **live cash breakdown including `expected_cash`** |
| R | `GET /api/register/open-sessions` | All open sessions + live cash breakdown/expected cash |
| R | `GET /api/register/active` | Latest open session + live cash breakdown/expected cash |
| W | `POST /api/register/open` | Inserts `register_sessions` OPEN (opening cash); DB partial unique index prevents two OPEN per counter |
| W | `POST /api/register/movement` | Client-key idempotent (optional `client_request_id`); `register_cash_movements` CASH_IN/CASH_OUT; requires OPEN session |
| W | `POST /api/register/cash-movement` | Alias of movement |
| W | `POST /api/register/close` | Computes expected cash, then writes `closed_at`, `counted_cash`, `expected_cash`, `difference`, `status=CLOSED`; optional external backup |
| R | `GET /api/register/sessions` | Session history with movement/sale counts and totals |
| R | `GET /api/register/sessions/:id` | Session + live breakdown + movements + sales |
| R | `GET /api/register/session/:id` | Alias of sessions/:id |
| R | `GET /api/register/sessions/:id/report-x` | Interim X-report (expected cash, payments, cashiers, movements) |

### 2.8 Customers, debt, wallet

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/customers` | Customers + debt summary/overdue flag |
| R | `GET /api/customers/:id` | Customer + debt tickets |
| W | `POST /api/customers` | Inserts `customers`; optional opening wallet + `customer_wallet_transactions` TOP_UP "Solde initial" |
| W | `PUT /api/customers/:id` | Updates customer metadata/type/discount/credit limit |
| R | `GET /api/customers/:id/tickets` | Debt tickets with age/overdue |
| W | `POST /api/customers/:id/payments` | **Money in:** client-key idempotent (optional `client_request_id`); `customer_payments`, FIFO `customer_payment_allocations`, updates tickets; overpayment credited to wallet |
| W | `POST /api/customers/:id/debt/repay` | Alias of payments |
| W | `POST /api/customers/:id/pay-debt` | Alias of payments |
| W | `POST /api/customers/:id/wallet/top-up` | Inserts `customer_wallet_transactions` TOP_UP and increases `customers.wallet_balance` |
| W | `POST /api/customers/:id/wallet-topup` | Alias of wallet top-up |
| R | `GET /api/customers/:id/statement` | Debt ledger (tickets, allocations, credit-reduction refunds) + wallet ledger with running balances |
| W | `DELETE /api/customers/:id` | Soft-deactivate if referenced; else delete |

### 2.9 Containers

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/containers/types` | Container types + total loaned out |
| R | `GET /api/containers` | Alias of types |
| W | `POST /api/containers/types` | Inserts `container_types` (capacity, stock) |
| W | `POST /api/containers` | Alias of create type |
| W | `PUT /api/containers/types/:id` | Updates container type |
| W | `PUT /api/containers/:id` | Alias of update type |
| W | `DELETE /api/containers/types/:id` | Deletes if unreferenced; else deactivates |
| W | `DELETE /api/containers/:id` | Alias of delete type |
| R | `GET /api/containers/loans` | Customer container loans with `quantity_owed > 0` |
| W | `POST /api/containers/transactions` | GIVE/RETURN: inserts `container_transactions`, adjusts `container_types.stock_quantity`, upserts `customer_container_loans`; RETURN > owed rejected unless `correction=true` |
| R | `GET /api/containers/transactions` | Container transaction history |

### 2.10 Client orders and delivery zones

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/orders/pending-count` | Count NEW/CONFIRMED |
| R | `GET /api/orders` | Order list with zone/customer/item count |
| R | `GET /api/orders/:id` | Order + items by id or order number |
| W | `POST /api/orders` | **Requires** an idempotency key (`client_request_id`/`idempotency_key`); inserts `client_orders` + `client_order_items`; server-computes catalog prices, zone minimum, delivery fee; credit-limit **warning only** |
| W | `PATCH /api/orders/:id/status` | State machine; CANCELLED requires reason; DELIVERED rejected (must convert) |
| W | `POST /api/orders/:id/cancel` | Cancels with reason; rejects DELIVERED/CANCELLED |
| W | `PUT /api/orders/:id` | Edits only NEW/CONFIRMED; replaces items; recomputes totals/fee |
| W | `POST /api/orders/:id/convert` | **Requires** an idempotency key; requires OPEN `Livraison` session; reconciles delivered quantities; writes delivered quantities; calls `createSale`; creates 1:1 delivery note; records container returns/loans; sets order DELIVERED + `sale_id`; credit-limit warning |
| R | `GET /api/delivery-zones` | Zones list |
| R | `GET /api/delivery-zones/:id` | Single zone |
| W | `POST /api/delivery-zones` | Inserts `delivery_zones` |
| W | `PUT /api/delivery-zones/:id` | Updates zone |
| W | `DELETE /api/delivery-zones/:id` | Deletes only if no orders; else 400 |

### 2.11 Inventory and accounting

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/inventory/adjustments` | Adjustment audit log + item names |
| W | `POST /api/inventory/adjust` | Adjusts `raw_materials` or `products` stock by delta; inserts `inventory_adjustments` |
| W | `POST /api/inventory/adjustment` | Alias of adjust |
| W | `POST /api/inventory/adjustments` | Alias of adjust |
| W | `DELETE /api/inventory/adjustments/:id` | Reverses delta on stock then deletes adjustment row |
| W | `POST /api/accounting/expenses` | Inserts `general_expenses`; for `REGISTER_CASH` requires OPEN session and inserts `register_cash_movements` CASH_OUT linked by `expense_id` |
| R | `GET /api/accounting/expenses` | Expense list |
| W | `DELETE /api/accounting/expenses/:id` | Deletes linked `register_cash_movements` then expense |
| R | `GET /api/accounting/cash-flow` | Sums cash in/out from sales/customer payments/wallet top-ups/purchases/supplier payments/expenses/refunds |
| R | `GET /api/accounting/stock-valuation` | Raw material weighted cost + product `cost_reference` valuation |

### 2.12 Offline sync

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/sync/pull` | Master catalog: products+pack sizes, customers+debt, container types, open sessions, families |
| W | `POST /api/sync/flush` | Executes queued `SALE`, `CASH_MOVEMENT`, `CONTAINER_TRANSACTION`, `PRICE_STOCK_EDIT`; inline duplicate of sale logic (not `createSale`); dedupes via `sync_processed` + cross-path `processed_requests`; returns `reconciled`/`failed` |

### 2.13 Commercial paper and withholding

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/commercial-paper` | List cheques/traites with filters |
| R | `GET /api/commercial-paper/summary` | Portfolio/deposited/cleared/bounced aggregates |
| R | `GET /api/commercial-paper/:id` | Single paper |
| W | `POST /api/commercial-paper` | Inserts `commercial_paper`; validates type/direction/amount/bank/drawer; derives payee; amount in words; accepts caller status |
| W | `PUT /api/commercial-paper/:id/status` | Lifecycle transition; sets deposit/clearance dates; no cash-ledger posting |
| R | `GET /api/commercial-paper/:id/print-layout` | Printable field coordinates + offsets |
| R | `GET /api/withholding` | Certificate list |
| R | `GET /api/withholding/:id` | Single certificate |
| W | `POST /api/withholding` | Computes withheld/net, inserts `withholding_certificates` (status VALIDATED) |
| W | `PUT /api/withholding/:id` | Updates status/notes |
| R | `GET /api/withholding/:id/tej-xml` | Generates TEJ XML download |
| W | `POST /api/withholding/:id/send-email` | Validates recipient; logs dispatch; no actual mail transport |

### 2.14 Reports

| M | Endpoint | Effect / primary tables |
|---|---|---|
| R | `GET /api/reports/sales-by-customer` | Sales net of refunds, HT/TVA/TTC and tenders, by customer |
| R | `GET /api/reports/sales-by-register` | Same, by counter/register |
| R | `GET /api/reports/customer-debt-payments` | Payment log + grouped by customer |
| R | `GET /api/reports/inventory-valuation` | Product cost/retail valuation + material cost valuation |

---

## 3. Database inventory

### 3.1 Summary

- **46 tables**, **63 foreign keys**, **102 indexes**, **0 triggers**, **0 views** (live DB).
- **32 tables have at least one FK.**
- **14 tables have no FK:** `settings`, `formulations`, `categories`, `customers`, `suppliers`, `container_types`, `counters`, `register_sessions`, `sync_processed`, `processed_requests`, `delivery_zones`, `product_bundles`, `cashiers`, `withholding_certificates`.
- Foreign-key actions: `NO ACTION` 28, `CASCADE` 21, `SET NULL` 9, `RESTRICT` 5.
- Schema init runs on every `getDb()`: `schema.sql` plus `ensureColumn()` migrations, a one-time `products` rebuild, duplicate OPEN-session cleanup, stale idempotency cleanup, and seed counters/cashiers (`server/db/index.ts:33-325`). The live DB is the authoritative shape; `schema.sql` alone is not a complete history.

### 3.2 Tables and foreign keys

| # | Table | PK / unique constraints | Foreign keys (column → target, ON DELETE) |
|---:|---|---|---|
| 1 | `settings` | `key` PK | — |
| 2 | `raw_materials` | `id` PK | `latest_supplier_id` → `suppliers.id` (NO ACTION) |
| 3 | `material_price_history` | `id` PK | `material_id` → `raw_materials.id` (CASCADE); `supplier_id` → `suppliers.id` (NO ACTION); `purchase_id` → `purchases.id` (NO ACTION) |
| 4 | `formulations` | `id` PK | — |
| 5 | `formulation_items` | `id` PK | `formulation_id` → `formulations.id` (CASCADE); `material_id` → `raw_materials.id` (NO ACTION) |
| 6 | `categories` | `id` PK; `name` UNIQUE | — |
| 7 | `product_families` | `id` PK | `formulation_id` → `formulations.id` (NO ACTION) |
| 8 | `products` | `id` PK; `barcode` UNIQUE | `family_id` → `product_families.id` (SET NULL); `container_type_id` → `container_types.id` (NO ACTION) |
| 9 | `product_pack_sizes` | `id` PK; `barcode` UNIQUE | `product_id` → `products.id` (CASCADE) |
| 10 | `product_packaging_items` | `id` PK; UNIQUE(`product_id`,`material_id`) | `product_id` → `products.id` (CASCADE); `material_id` → `raw_materials.id` (RESTRICT) |
| 11 | `production_batches` | `id` PK; `batch_number` UNIQUE | `formulation_id` → `formulations.id` (NO ACTION); `target_product_id` → `products.id` (NO ACTION) |
| 12 | `production_batch_materials_consumed` | `id` PK | `batch_id` → `production_batches.id` (CASCADE); `material_id` → `raw_materials.id` (NO ACTION) |
| 13 | `customers` | `id` PK | — |
| 14 | `customer_debt_tickets` | `id` PK; `ticket_number` UNIQUE | `customer_id` → `customers.id` (RESTRICT); `sale_id` → `sales.id` (SET NULL) |
| 15 | `customer_payments` | `id` PK | `customer_id` → `customers.id` (NO ACTION) |
| 16 | `customer_payment_allocations` | `id` PK | `payment_id` → `customer_payments.id` (CASCADE); `ticket_id` → `customer_debt_tickets.id` (CASCADE) |
| 17 | `customer_wallet_transactions` | `id` PK | `customer_id` → `customers.id` (CASCADE) |
| 18 | `suppliers` | `id` PK | — |
| 19 | `purchases` | `id` PK; `purchase_number` UNIQUE | `supplier_id` → `suppliers.id` (NO ACTION) |
| 20 | `purchase_items` | `id` PK | `purchase_id` → `purchases.id` (CASCADE); `material_id` → `raw_materials.id` (NO ACTION); `product_id` → `products.id` (NO ACTION) |
| 21 | `supplier_debt_tickets` | `id` PK; `ticket_number` UNIQUE | `supplier_id` → `suppliers.id` (RESTRICT); `purchase_id` → `purchases.id` (SET NULL) |
| 22 | `supplier_payments` | `id` PK | `supplier_id` → `suppliers.id` (NO ACTION) |
| 23 | `supplier_payment_allocations` | `id` PK | `payment_id` → `supplier_payments.id` (CASCADE); `ticket_id` → `supplier_debt_tickets.id` (CASCADE) |
| 24 | `container_types` | `id` PK | — |
| 25 | `customer_container_loans` | `id` PK; UNIQUE(`customer_id`,`container_type_id`) | `customer_id` → `customers.id` (CASCADE); `container_type_id` → `container_types.id` (CASCADE) |
| 26 | `container_transactions` | `id` PK | `customer_id` → `customers.id` (NO ACTION); `container_type_id` → `container_types.id` (NO ACTION) |
| 27 | `counters` | `id` PK; `name` UNIQUE | — |
| 28 | `register_sessions` | `id` PK; `session_number` UNIQUE; partial UNIQUE `counter_name` WHERE `status='OPEN'` | — |
| 29 | `register_cash_movements` | `id` PK | `session_id` → `register_sessions.id` (CASCADE); `expense_id` → `general_expenses.id` (SET NULL) |
| 30 | `sales` | `id` PK; `receipt_number` UNIQUE; partial UNIQUE `synced_from_client_id` | `session_id` → `register_sessions.id` (NO ACTION); `customer_id` → `customers.id` (NO ACTION) |
| 31 | `sale_items` | `id` PK | `sale_id` → `sales.id` (CASCADE); `product_id` → `products.id` (NO ACTION); `pack_size_id` → `product_pack_sizes.id` (NO ACTION) |
| 32 | `refunds` | `id` PK; `refund_number` UNIQUE | `sale_id` → `sales.id` (CASCADE); `session_id` → `register_sessions.id` (NO ACTION) |
| 33 | `refund_items` | `id` PK | `refund_id` → `refunds.id` (CASCADE); `sale_item_id` → `sale_items.id` (CASCADE) |
| 34 | `delivery_notes` | `id` PK; `sale_id` UNIQUE; `number` UNIQUE | `sale_id` → `sales.id` (CASCADE) |
| 35 | `inventory_adjustments` | `id` PK | `material_id` → `raw_materials.id` (NO ACTION); `product_id` → `products.id` (NO ACTION) |
| 36 | `general_expenses` | `id` PK | `session_id` → `register_sessions.id` (NO ACTION) |
| 37 | `sync_processed` | `client_id` PK | — |
| 38 | `processed_requests` | `request_id` PK | — |
| 39 | `delivery_zones` | `id` PK | — |
| 40 | `client_orders` | `id` PK; `order_number` UNIQUE; `idempotency_key` UNIQUE; `access_token` UNIQUE | `customer_id` → `customers.id` (RESTRICT); `delivery_zone_id` → `delivery_zones.id` (NO ACTION); `sale_id` → `sales.id` (SET NULL) |
| 41 | `client_order_items` | `id` PK | `order_id` → `client_orders.id` (CASCADE); `product_id` → `products.id` (NO ACTION); `pack_size_id` → `product_pack_sizes.id` (NO ACTION); `container_type_id` → `container_types.id` (NO ACTION) |
| 42 | `product_bundles` | `id` PK | — |
| 43 | `product_bundle_items` | `id` PK | `bundle_id` → `product_bundles.id` (CASCADE); `product_id` → `products.id` (RESTRICT) |
| 44 | `cashiers` | `id` PK | — |
| 45 | `commercial_paper` | `id` PK | `sale_id` → `sales.id` (SET NULL); `purchase_id` → `purchases.id` (SET NULL); `customer_id` → `customers.id` (SET NULL); `supplier_id` → `suppliers.id` (SET NULL) |
| 46 | `withholding_certificates` | `id` PK; `certificate_number` UNIQUE | — (polymorphic `party_id`, no FK) |

### 3.3 Important non-FK links and snapshot columns

These are relational links the code relies on but the DB does not enforce. They are prime audit targets.

| Link | Where | Why it matters |
|---|---|---|
| `register_sessions.counter_name` → `counters.name` | `register.ts`, `registerService.ts` | String join; renaming/deleting a counter is not cascaded |
| `sales.cashier_id` / `sales.cashier_name` | `sales` table (not in `cashiers`) | Cashier attribution is a caller-supplied snapshot, not an FK |
| `products.category` / `product_families.category` / `raw_materials.category` → `categories.name` | `categories.ts` | Category is a string; rename cascades manually, delete only checks active rows |
| `inventory_adjustments.item_type` + `material_id`/`product_id` | `inventory.ts` | Polymorphic item reference enforced only by CHECK |
| `purchase_items.item_type` + `material_id`/`product_id` | `purchases` | Polymorphic line type enforced only by CHECK |
| `withholding_certificates.party_id` / `party_type` | `withholding.ts` | Polymorphic party; no referential integrity |
| `commercial_paper.sale_id`/`purchase_id` | `sales.ts`, `suppliers.ts` | Optional links; no guarantee one instrument maps to one tender |
| `client_orders.access_token` | `clientOrders.ts` | Generated but not used by any route; no public portal endpoints exist |
| `sales.synced_from_client_id` | `sales`, `sync.ts` | Offline dedupe key; partial unique index is the safeguard |
| `processed_requests.request_id` | `idempotencyService.ts` | Idempotency claim; no user/tenant scope |

---

## 4. Services and handlers that move money or stock

### 4.1 Core service modules

| Unit | File | Money | Stock | What it writes / computes | Called from |
|---|---|---:|---:|---|---|
| `createSale()` | `server/services/saleService.ts:164-751` | **Yes** | **Yes** | Deducts product stock; inserts `sales`, `sale_items`; inserts `commercial_paper` for cheque/traite; debits `customers.wallet_balance` + `customer_wallet_transactions`; creates `customer_debt_tickets`; creates `container_transactions`/`customer_container_loans`; completes `processed_requests` | `POST /api/sales`, `POST /api/orders/:id/convert` |
| `computeExpectedCatalogPrice()` | `saleService.ts:47-83` | No | No | Computes retail/wholesale/reseller/pack price for comparison only | `POST /api/sales`, sync, orders |
| `generateReceiptNumber()` / `generateTicketNumber()` | `saleService.ts:23-45` | No | No | Sequential daily numbers; callers retry on UNIQUE collision | Sales, sync |
| `allocateCustomerPayment()` | `server/services/debtService.ts:34-168` | **Yes** | No | Inserts `customer_payments`; FIFO `customer_payment_allocations`; updates `customer_debt_tickets`; credits overpayment to wallet + `customer_wallet_transactions` | Customer payment routes |
| `allocateSupplierPayment()` | `debtService.ts:206-332` | **Yes** | No | Inserts `supplier_payments`; FIFO `supplier_payment_allocations`; updates `supplier_debt_tickets`; rejects overpayment > total debt | Supplier payment routes |
| `recordContainerTransaction()` | `server/services/containerService.ts:38-150` | No | **Yes** | Inserts `container_transactions`; adjusts `container_types.stock_quantity`; upserts `customer_container_loans`; RETURN > owed guarded unless `correction=true` | Container route, order conversion |
| `calculateSessionExpectedCash()` | `server/services/registerService.ts:20-75` | Computes cash | No | Opening + cash sales − cash refunds + cash in − cash out | Register reads, close, report-X |
| `calculateSessionReportX()` | `registerService.ts:105-173` | Computes cash | No | Payments, cashiers, movements, printed_at | `GET /api/register/sessions/:id/report-x` |
| `getMaterialUnitCosts()` | `server/services/costingService.ts:31-71` | No | No | Quantity-weighted purchase cost per material per year, fallback `latest_purchase_cost` | Materials, costing, valuation, reports |
| `calculateFormulationCost()` | `costingService.ts:92-147` | No | No | Recipe item cost + cost/base unit | Formulations, products, production |
| `calculateProductUnitCost()` | `costingService.ts:182-265` | No | No | Bulk + packaging cost per finished unit; double-count guard | Product create/update, cost preview, batch |
| `calculateBatchRequirements()` | `costingService.ts:276-452` | No | No | Scales recipe to units/volume; computes material quantities and remaining stock | Production, formulation preview |
| `claimRequest()` / `resolveDuplicate()` / `completeRequest()` / `releaseRequest()` / `findCompletedRequest()` | `server/services/idempotencyService.ts:111-236` | Guard | Guard | `processed_requests` lifecycle; payload hash/action conflict; safe replay | Sales, refunds, payments, cash movement, order create/convert, sync cross-path |
| `createBackup()` / `restoreBackup()` / `createExternalBackup()` | `server/services/backupService.ts:30-357` | No | No | SQLite snapshots; validate + atomic live DB swap | Backup routes, daily schedule, Z-report hook |

### 4.2 Route-embedded movers (no service module)

| Handler | File | Money | Stock | What it writes |
|---|---|---:|---:|---|
| `recordMaterialPriceHistory()` | `server/routes/materials.ts:28-81` | **Yes** (cost) | **Yes** | `material_price_history`; updates `raw_materials.stock_quantity`, `latest_purchase_cost`, `latest_supplier_id` |
| `processRefund()` | `server/routes/sales.ts:702-1090` | **Yes** | **Yes** | `refunds`, `refund_items`; `sale_items.quantity_refunded`; restores product stock; wallet credit; debt ticket reduction; sale status |
| `previewRefund()` | `sales.ts:652-699` | No | No | Refund capacities + allocation suggestion |
| `computeRefundCapacities()` / `suggestRefundAllocation()` / `calculateRefundItems()` | `sales.ts:471-650` | Computes | Computes | Prior refunds, open debt, cash capacity, pro-rata discount, stock restore quantity |
| `POST /api/purchases` | `server/routes/suppliers.ts:396-785` | **Yes** | **Yes** | Purchase + items; raw material/product stock in; costs; price history; commercial paper; supplier debt/payment |
| `POST /api/suppliers/:id/payments` | `suppliers.ts:220-320` | **Yes** | No | Delegates allocation; inserts issued `commercial_paper` after commit (best effort) |
| `POST /api/production/batches` | `server/routes/production.ts:62-264` | **Yes** (cost) | **Yes** | Batch + consumed materials; deducts raw materials; adds finished product; sets `cost_reference` |
| `POST /api/inventory/adjust` | `server/routes/inventory.ts:51-147` | No | **Yes** | Stock delta + `inventory_adjustments` |
| `DELETE /api/inventory/adjustments/:id` | `inventory.ts:154-189` | No | **Yes** | Reverses delta + deletes adjustment |
| `POST /api/products` | `server/routes/products.ts:841-1138` | **Yes** (cost) | **Yes** | Family optional; SKU; opening stock + `inventory_adjustments`; packaging BOM; computed cost |
| `PUT /api/products/:id` | `products.ts:1141-1296` | **Yes** (cost) | **Yes** | Price/cost/stock edits; stock delta logged |
| `POST /api/accounting/expenses` | `server/routes/accounting.ts:11-89` | **Yes** | No | `general_expenses`; linked `register_cash_movements` CASH_OUT for register cash |
| `DELETE /api/accounting/expenses/:id` | `accounting.ts:121-136` | **Yes** | No | Removes linked cash movement + expense |
| `POST /api/register/open` | `server/routes/register.ts:168-225` | **Yes** (float) | No | `register_sessions` opening cash |
| `POST /api/register/movement` | `register.ts:228-285` | **Yes** | No | `register_cash_movements` |
| `POST /api/register/close` | `register.ts:292-392` | **Yes** | No | Counted/expected/difference + close |
| `POST /api/customers` | `server/routes/customers.ts:98-170` | **Yes** (wallet) | No | `customers`; opening wallet + ledger |
| `POST /api/customers/:id/wallet/top-up` | `customers.ts:298-342` | **Yes** | No | Wallet ledger + balance |
| `POST /api/orders` / `PUT /api/orders/:id` | `server/routes/clientOrders.ts:247-681` | **Yes** (prices) | No | `client_orders`, `client_order_items`; server-computed catalog price/fee |
| `POST /api/orders/:id/convert` | `clientOrders.ts:734-1098` | **Yes** | **Yes** | Delegates `createSale`; delivery note; container return/loan; order DELIVERED |
| `POST /api/sync/flush` | `server/routes/sync.ts:104-982` | **Yes** | **Yes** | Inline sale/cash/container/price-stock writes; dedupe tables |
| `POST /api/commercial-paper` / `PUT /:id/status` | `server/routes/commercialPaper.ts:103-278` | Instrument | No | `commercial_paper` |
| `POST /api/withholding` / `PUT /:id` | `server/routes/withholding.ts:79-200` | Certificate | No | `withholding_certificates` |
| `POST /api/hardware/drawer/kick` / `printer/print` | `server/routes/hardware.ts:104-120, 516-578` | Physical cash | No | Serial/USB bytes; optional sale lookup for receipt |

### 4.3 Money / stock invariants and where they are enforced

| Invariant | Enforcement point | Notes for audit |
|---|---|---|
| TND amounts are 3 decimals | `round3`/`toMillimes` in `server/utils/money.ts:6-33` | All money services import these; check raw SQL `ROUND(...,3)` and client inputs |
| VAT 19% TTC breakdown | `calculateTaxBreakdown()` `money.ts:50-61` | HT + TVA = TTC rounded |
| Tender sum equals sale total | `validateSalePayment()` `server/utils/payments.ts:50-156` | Shared online + sync; change computed server-side |
| Cash change requires `cash_tendered >= cash_paid` | `payments.ts:135-142` | `cash_paid` is net applied cash; `change_given` stored separately |
| No change when credit is issued | `payments.ts:139-142` | Prevents cash-out + debt on same sale |
| Wallet cannot go negative on sale | Atomic `UPDATE ... WHERE wallet_balance >= ?` inside `createSale` `saleService.ts:604-616` | Throws `INSUFFICIENT_WALLET`; sync repeats this check |
| Credit sale requires customer | `saleService.ts:361-369`; `sync.ts:381-389` | Both online and offline |
| Credit ticket per credit sale | `saleService.ts:631-662`; sync `:554-572` | Ticket linked by `sale_id` |
| Refund payout equals item refund total | `sales.ts:821-828` | Cash/wallet/credit split must sum exactly |
| Refund caps (cash/wallet/debt) | `sales.ts:471-525, 785-924` | Prior refunds, actual paid, open debt, open session |
| Refund restores stock exactly once | `sales.ts:991-1005`; `quantity_refunded` guard | Fractional/integer checks in `calculateRefundItems` |
| Fully refunded sale has no open debt | `sales.ts:860-885` | Rejects `FULLY_REFUNDED` + remaining debt |
| One OPEN session per counter | Partial unique index `idx_one_open_session_per_counter` `db/index.ts:275-304` | Plus pre-check; race only at check-then-insert, index is authority |
| Register expected cash formula | `registerService.ts:20-75` | Opening + cash sales − cash refunds + cash in − cash out |
| Blind cash count | UI/HTTP behavior; expected cash computed before counted in `register.ts:316-343` | **Server exposes `expected_cash` on multiple GETs** (see §7) |
| Delivery note is 1:1 with sale | `delivery_notes.sale_id UNIQUE` `schema.sql:441-446`; `sales.ts:227-275` | Create-or-return semantics |
| Stock intake on purchase | `suppliers.ts:562-606` | Raw material + resale product + cost update |
| Stock consumption on production | `production.ts:183-222` | Materials deducted; finished goods added; negative allowed |
| Manual adjustment audit trail | `inventory.ts:99-126`; delete reverses | Adjustment row is mutable/deletable |
| Idempotency for financial POSTs | `processed_requests` + `beginIdempotentRequest` | Covered when a `client_request_id` is supplied: sale, refund, customer/supplier payment, cash movement. Orders require the key for create/convert. Not covered at all: purchase, expense, production, inventory adjust, container transaction, commercial paper, withholding |
| Offline sale dedupe | `sales.synced_from_client_id` partial unique + `sync_processed` | Cross-path via `processed_requests.client_request_id` |
| Container RETURN cannot exceed owed | `containerService.ts:80-92`; sync `:774-784` | `correction=true` bypass exists |
| Inventory valuation uses weighted material cost / product `cost_reference` | `costingService.ts`, `accounting.ts:262-318`, `reports.ts:381-466` | Cost basis is derived, not a ledger |

---

## 5. Client modules that talk to the API

51 files under `src/` reference `/api/`. This table groups them by responsibility; endpoint strings are the families called by each module.

| Module | Area | API surface / behaviour | Mutates |
|---|---|---|---|
| `src/App.tsx` | App shell / POS orchestration | Bootstraps cashiers, active session, products, families, customers, containers; **sole online `POST /api/sales`**; offline fallback via `syncManager`; drawer kick | **Yes** |
| `src/services/syncManager.ts` | Offline engine | `GET /api/sync/pull`, `POST /api/sync/flush`; Dexie outbox; optimistic local stock/wallet updates | **Yes** |
| `src/db/clientDb.ts` | Offline storage | Dexie tables: products, pack sizes, customers, container types, active session, pending queue, families | Local only |
| `src/services/authService.ts` | Auth | `GET /api/auth/status`, `POST /api/auth/unlock`, `POST /api/auth/lock`; offline PBKDF2 fallback | **Yes** |
| `src/services/shopInfo.ts` | Shop identity | `GET /api/settings/shop`; localStorage cache | No |
| `src/services/modules.ts` | Module flags | `PUT /api/settings/shop` `enabled_modules`; localStorage cache | **Yes** |
| `src/services/serverUrl.ts` | Native URL resolver | Rewrites root-relative `/api/...` fetches to stored server URL; no endpoint of its own | No |
| `src/services/hardware/webserial.ts` | Cash drawer | `POST /api/hardware/drawer/kick`; WebSerial fallback | Physical |
| `src/components/desktop/DesktopPos.tsx` | Desktop POS | `GET /api/settings`; hardware printer/drawer/scanner status; builds sale payload → `App.handleProcessSale` | **Yes** (via App) |
| `src/components/mobile/MobileRegister.tsx` | Mobile POS | `PUT /api/products/:id` (quick edit); `POST /api/customers/:id/payments`; `POST /api/containers/transactions`; sale payload → `App.handleProcessSale` | **Yes** |
| `src/components/shared/CheckoutModal.tsx` | Checkout UI | `POST /api/hardware/printer/print`; sale payload built by parent | Physical |
| `src/components/shared/RefundModal.tsx` | Refunds | `GET /api/sales?limit=10`, `GET /api/sales/:id`, `GET /api/sales/:id/refunds`, `POST /api/sales/:id/refund/preview`, `POST /api/sales/:id/refund`, `GET /api/register/open-sessions` | **Yes** |
| `src/components/shared/SessionModal.tsx` | Register sessions | `GET /api/register/counters`, `open-sessions`, `sessions/:id`, `sessions/:id/report-x`; `POST /api/register/open`, `close` | **Yes** |
| `src/components/shared/CashMovementModal.tsx` | Cash in/out | `POST /api/register/movement`; `GET /api/register/session/:id` | **Yes** |
| `src/components/shared/CashierSwitchModal.tsx` | Cashier auth | `GET /api/cashiers`; `POST /api/cashiers/set-pin`, `/verify-pin` | **Yes** |
| `src/components/shared/AuthCredentialsModal.tsx` | Auth setup/change | `POST /api/auth/setup`, `POST /api/auth/change` | **Yes** |
| `src/components/shared/Header.tsx` | Hardware/nav | `GET` hardware drawer/printer status; `POST /api/hardware/printer/print`; drawer status | Physical |
| `src/components/shared/ReceiptPrintModal.tsx` | Receipt print | `GET /api/sales/:id`; `POST /api/hardware/printer/print` | Physical |
| `src/components/shared/InvoicePrintModal.tsx` | A4 invoice | `GET /api/sales/:id` | No |
| `src/components/shared/DeliveryNotePrintModal.tsx` | Delivery note | `GET /api/sales/:id`; `POST /api/sales/:id/delivery-note` | **Yes** |
| `src/components/shared/CheckPrintModal.tsx` | Cheque layout | `GET /api/commercial-paper/:id/print-layout`; `PUT/GET /api/settings/commercial-paper-layout` | **Yes** |
| `src/components/shared/SchoolBundleModal.tsx` | School bundles | `GET /api/bundles` | No |
| `src/components/shared/ServerSetup.tsx` | Native setup | `GET /api/sync/pull` to test server URL | No |
| `src/components/shared/UpdateBanner.tsx` | Build update | `GET /api/version` | No |
| `src/components/shared/QuickCopyModal.tsx` | Service price presets | `GET /api/settings` | No |
| `src/components/backoffice/Backoffice.tsx` | Back-office hub | 41 calls: products/families/materials/formulations/suppliers/purchases/containers/loans/transactions/register/sessions/accounting/cash-flow/expenses/stock-valuation; delete endpoints; production POST; customer/supplier payments; wallet top-up | **Yes** |
| `src/components/backoffice/BackupManager.tsx` | Backup/restore | `GET/POST /api/backups`; `GET /api/backups/download/:file`; `POST /api/backups/restore` | **Yes** |
| `src/components/backoffice/BatchCostBackfillModal.tsx` | Cost/stock backfill | `POST /api/products/backfill-size-preview/confirm`, `batch-cost-preview/confirm` | **Yes** |
| `src/components/backoffice/BatchDetailModal.tsx` | Production detail | `GET /api/production/batches/:id` | No |
| `src/components/backoffice/CashiersView.tsx` | Cashier admin | `GET/POST/PUT /api/cashiers`; `GET /api/cashiers/:id/history`; `GET /api/cashiers/audit/sales-breakdown` | **Yes** |
| `src/components/backoffice/CommercialPaperView.tsx` | Cheques/traites | `GET /api/commercial-paper`, `/summary`; `PUT /api/commercial-paper/:id/status` | **Yes** |
| `src/components/backoffice/ContainerTransactionModal.tsx` | Container movement | `POST /api/containers/transactions` | **Yes** |
| `src/components/backoffice/CreateContainerModal.tsx` | Container types | `POST /api/containers/types`; `PUT /api/containers/types/:id` | **Yes** |
| `src/components/backoffice/CreateCustomerModal.tsx` | Customer | `POST /api/customers`; `PUT /api/customers/:id` | **Yes** |
| `src/components/backoffice/CreateExpenseModal.tsx` | Expense | `POST /api/accounting/expenses`; `GET /api/register/open-sessions` | **Yes** |
| `src/components/backoffice/CreateFormulationModal.tsx` | Formulation | `GET/POST/PUT /api/formulations`; `GET /api/formulations/:id/preview-batch` | **Yes** |
| `src/components/backoffice/CreateMaterialModal.tsx` | Material | `POST /api/materials`; `PUT /api/materials/:id` | **Yes** |
| `src/components/backoffice/CreateProductModal.tsx` | Product/family | `GET /api/categories`, `/materials`, `/settings/shop`; `POST /api/products`; `PUT /api/products/:id`; families; pack sizes; packaging | **Yes** |
| `src/components/backoffice/CreatePurchaseModal.tsx` | Purchase intake | `POST /api/purchases` | **Yes** |
| `src/components/backoffice/CreateSupplierModal.tsx` | Supplier | `POST /api/suppliers`; `PUT /api/suppliers/:id` | **Yes** |
| `src/components/backoffice/CustomerStatementModal.tsx` | Customer ledger | `GET /api/customers/:id/statement` | No |
| `src/components/backoffice/DeliveryZonesSettings.tsx` | Delivery zones | `GET/POST/PUT/DELETE /api/delivery-zones` | **Yes** |
| `src/components/backoffice/InventoryAdjustmentModal.tsx` | Stock adjustment | `POST /api/inventory/adjust` | **Yes** |
| `src/components/backoffice/ManageCategoriesModal.tsx` | Categories | `GET/POST /api/categories`; `PUT /api/categories/rename`; `DELETE /api/categories/:name` | **Yes** |
| `src/components/backoffice/MaterialPriceHistoryModal.tsx` | Material costs | `GET /api/materials/:id/history` | No |
| `src/components/backoffice/OrderConversionModal.tsx` | Order → sale | `POST /api/orders/:id/convert`; `GET /api/register/current`; `POST /api/register/open` | **Yes** |
| `src/components/backoffice/OrdersTab.tsx` | Orders | `GET/POST/PUT /api/orders`; `PATCH /api/orders/:id/status`; `POST /api/orders/:id/cancel`; `GET /api/delivery-zones` | **Yes** |
| `src/components/backoffice/PurchaseDetailModal.tsx` | Purchase detail | `GET /api/purchases/:id` | No |
| `src/components/backoffice/ReportsTab.tsx` | Reports | `GET /api/reports/sales-by-customer`, `sales-by-register`, `customer-debt-payments`, `inventory-valuation` | No |
| `src/components/backoffice/SalesHistoryTab.tsx` | Sales history | `GET /api/sales`, `/api/sales/:id`, `/api/sales/:id/refunds` | No |
| `src/components/backoffice/ShopSettingsPanel.tsx` | Settings/backup | `GET/PUT /api/settings`, `/settings/shop`, `/settings/storage`; `POST /api/backups/test-path`, `/external` | **Yes** |
| `src/components/backoffice/WithholdingView.tsx` | Withholding | `GET/POST /api/withholding`; `POST /api/withholding/:id/send-email`; export URL (see §7) | **Yes** |

**Client-side financial helpers:** `src/utils/cart.ts`, `src/utils/tax.ts`, `src/utils/formatters.ts`, `src/utils/heldCartsService.ts` (localStorage held carts), `src/hooks/useRequestKey.ts` (idempotency key generation). These do not call the API directly but shape the payloads audited above.

---

## 6. Highest-risk areas (for audit sequencing, not findings)

Ranking is based on blast radius × money/stock impact × number of write paths × current guardrails. “Risk” here means **what deserves audit attention**, not a confirmed defect.

| Rank | Area | Why it is high-risk | Primary endpoints / code | Key tables |
|---:|---|---|---|---|
| 1 | **HTTP auth / authorization boundary + destructive admin surface** | No request-chain auth; `is_locked` is not enforced; generic `POST/PUT /api/settings` can write any key; backup restore swaps the live DB; hardware endpoints write devices; cashier PINs are plaintext and verify has no lockout | `server/index.ts:41-104`; `routes/auth.ts:255-265`; `routes/settings.ts:102-128`; `routes/backups.ts:54-71`; `routes/hardware.ts:104-120,516-578`; `routes/cashiers.ts:203-266` | `settings`, backups on disk, `cashiers` |
| 2 | **Sales creation and tender allocation** | Highest-value write path; trusts client line prices/quantities; creates cash/cheque/traite/card/wallet/credit in one row; writes commercial paper, wallet ledger, debt ticket, container loans; session status checked before transaction | `POST /api/sales`; `saleService.ts:164-751`; `payments.ts:50-156` | `sales`, `sale_items`, `commercial_paper`, `customers`, `customer_wallet_transactions`, `customer_debt_tickets`, `container_*`, `products` |
| 3 | **Refunds** | Money out + stock back + debt reduction + wallet credit; capacity math; partial/full invariants; concurrent refunds; delivery-fee exclusion | `POST /api/sales/:id/refund`, `POST /api/refunds`; `sales.ts:471-1090` | `refunds`, `refund_items`, `sale_items`, `sales`, `products`, `customers`, `customer_debt_tickets` |
| 4 | **Register cash and blind count** | Expected cash is computed from multiple tables; close writes variance; expected cash is exposed by read endpoints; expenses and cash movements alter drawer; Z-report auto-backup | `POST /api/register/open`, `/movement`, `/close`; `GET /api/register/current`, `/active`, `/open-sessions`, `/sessions/:id`; `registerService.ts`; `accounting.ts:11-136` | `register_sessions`, `register_cash_movements`, `sales`, `refunds`, `general_expenses` |
| 5 | **Offline sync** | `POST /api/sync/flush` reimplements sale logic instead of calling `createSale`; accepts client `PRICE_STOCK_EDIT`; stale sessions; partial batch semantics; idempotency depends on client IDs; no auth | `POST /api/sync/flush`; `sync.ts:104-982`; `syncManager.ts` | `sales`, `sale_items`, `products`, `inventory_adjustments`, `register_cash_movements`, `container_*`, `sync_processed`, `processed_requests` |
| 6 | **Stock integrity across five intake/outflow paths** | Sale deduct, refund restore, purchase intake, production consume/produce, manual adjustment, product edit, sync edit; negative stock allowed by design in sale/production; no DB trigger | `products.ts` POST/PUT; `suppliers.ts:396-785`; `production.ts:62-264`; `inventory.ts`; `sync.ts:819-953`; refund stock restore | `products`, `raw_materials`, `inventory_adjustments`, `purchase_items`, `production_batch_materials_consumed` |
| 7 | **Customer/supplier debt and wallet ledgers** | FIFO allocation, overpayment-to-wallet, credit notes, statements; `credit_limit` exists but sales do not enforce it (orders only warn); statement running balances are derived | `customers.ts:261-346`; `suppliers.ts:220-320`; `debtService.ts`; `GET /api/customers/:id/statement` | `customer_payments`, `customer_payment_allocations`, `customer_debt_tickets`, `customers`; supplier mirror |
| 8 | **Order → sale conversion** | Nested `createSale` inside order transaction; delivered-quantity reconciliation; delivery fee as quick-add line; container returns/loans; `Livraison` session requirement; idempotency | `POST /api/orders/:id/convert`; `clientOrders.ts:734-1098` | `client_orders`, `client_order_items`, `sales`, `delivery_notes`, `container_*` |
| 9 | **Commercial paper and withholding instruments** | Instruments record amounts but no cash-ledger posting; status transitions are not linked to cash flow; supplier-payment paper insert is outside the payment transaction; TEJ XML interpolates values | `commercialPaper.ts:103-278`; `withholding.ts:79-260`; `suppliers.ts:252-304` | `commercial_paper`, `withholding_certificates` |
| 10 | **Reports, valuation, and backup/restore** | Reports reconcile multiple derived tables; cash-flow mixes cash and non-cash tenders asymmetrically; valuation depends on weighted cost; restore is destructive; boot migrations mutate schema | `reports.ts`; `accounting.ts:139-318`; `backupService.ts:276-357`; `db/index.ts:33-325` | `sales`, `refunds`, `purchases`, `products`, `raw_materials`, `settings`, whole DB |

---

## 7. Map-time observations to verify (not findings)

These were observed while mapping. They are recorded here so the audit starts from facts, but they are **not** audit conclusions and must be reproduced before being written as findings.

| # | Observation | Evidence | Audit relevance |
|---:|---|---|---|
| 1 | `GET /api/cashiers/:id/history` queries columns that do not exist in the schema/live DB: `register_sessions.cashier_id`, `register_sessions.initial_cash/closing_cash/cash_discrepancy`, `sales.total_amount/payment_method`. Live `register_sessions` has only opening/counted/expected/difference; live `sales` has `total_ttc`/tender columns, not `total_amount`. | `server/routes/cashiers.ts:340-413`; live `PRAGMA table_info` | Likely runtime 500 / dead cashier history; verify with a request and a DB fixture |
| 2 | Client export calls `/api/withholding/export/tej-xml?year=…&month=…`, but the server exposes `GET /api/withholding/:id/tej-xml`. | `src/components/backoffice/WithholdingView.tsx:164`; `server/routes/withholding.ts:202-260` | Likely 404 for the export button; verify |
| 3 | OpenAPI spec documents 19 paths and includes `/hardware/status`, which is not mounted; 189 router endpoints exist. | `server/docs/openapi.ts`; `server/routes/swagger.ts`; route scan | API docs cannot be used as an audit source; treat code as authoritative |
| 4 | `register_sessions` has no `cashier_id`; cashier attribution lives only on `sales.cashier_id/cashier_name`, supplied by the client. | `schema.sql:340-352`; `sales.ts:296-402` (`cashier_id` from body) | Cashier accountability and per-session cashier reporting need a source-of-truth decision |
| 5 | `POST/PUT /api/settings` upserts every key in the body, with no whitelist; `GET /api/settings` returns all keys including auth-related values. | `server/routes/settings.ts:91-131` | Auth/config boundary; verify whether `pin_hash`, `is_locked`, `install_salt`, `external_backup_path` can be overwritten |
| 6 | `/api/auth/lock` only writes `settings.is_locked`; no middleware reads it. | `server/routes/auth.ts:255-265`; `server/index.ts:41-104` | UI lock vs HTTP access control; establish deployment threat model |
| 7 | Cashier PINs are stored and compared as plaintext 4-digit strings; `verify-pin` has no failure counter/rate limit. | `server/routes/cashiers.ts:70-266`; live `cashiers.pin` | Credential storage and brute-force surface |
| 8 | `POST /api/backups/restore` accepts a caller-supplied base64 SQLite upload and swaps the live DB after core-table validation. | `server/routes/backup.ts:54-71`; `backupService.ts:235-357` | Destructive surface; verify access path and validation coverage |
| 9 | `GET /api/register/current`, `/active`, `/open-sessions`, and `/sessions/:id` return `expected_cash` while the session is OPEN. | `server/routes/register.ts:89-165, 410-449`; `registerService.ts:20-75` | Blind cash count invariant is enforced in UI only; verify whether API exposure is acceptable |
| 10 | `expected_cash` at close is computed before the `UPDATE` and not re-checked inside a transaction. | `server/routes/register.ts:316-343` | Concurrent sale/close race; verify with two connections |
| 11 | `createSale` and `processRefund` validate session/refund capacities before opening their write transactions; only wallet debit and stock updates are guarded inside. | `saleService.ts:205-214, 451-748`; `sales.ts:738-924, 950-1070` | TOCTOU on closed session and concurrent refunds |
| 12 | `POST /api/sync/flush` does not call `createSale`; it duplicates sale/item/wallet/debt/container logic. | `sync.ts:104-982` vs `saleService.ts:164-751` | Parity drift risk; compare field-by-field |
| 13 | Sync `PRICE_STOCK_EDIT` accepts `retail_price`, `wholesale_price`, `stock_delta`/`stock_quantity` from the queued client payload. | `sync.ts:819-953` | Offline-origin price/stock changes; authorization and audit trail |
| 14 | Credit limit is checked as a warning in order create/convert and is not checked in `POST /api/sales` or customer payment. | `clientOrders.ts:345-364, 1046-1060`; `saleService.ts` (no `credit_limit` read) | Credit exposure; verify intended policy |
| 15 | Purchases and supplier debt tickets store `check_paid`/`traite_paid`/`transfer_paid` amounts, but supplier-payment commercial paper is inserted after the allocation transaction commits in a try/catch that only warns. | `suppliers.ts:220-320, 623-731` | Instrument/ledger atomicity; verify failure path |
| 16 | `accounting/cash-flow` treats every `customer_payments`/`supplier_payments` row and every `PAID` purchase as cash, while money-in from sales sums only `sales.cash_paid`; cheque/traite/transfer inflows are not counted on the sales side. | `accounting.ts:178-258` | Cash-flow basis is mixed; verify whether the report is cash-basis or all-tender-basis |
| 17 | `sales.status` CHECK allows only COMPLETED/PARTIALLY_REFUNDED/FULLY_REFUNDED, but several queries filter `status != 'CANCELLED'`. | `schema.sql:396`; `register.ts:373`; `cashiers.ts:289` | Dead filter or planned cancelled state; verify intent |
| 18 | `POST /api/withholding` does not validate `direction`/`party_type` against the allowed enums before insert; DB CHECK would surface a 500, not a 400. | `withholding.ts:79-161`; `schema.sql:646-667` | Input validation and error mapping |
| 19 | `POST /api/commercial-paper` accepts a caller-supplied `status`, including `ENCAISSE`/`IMPAYE`, without requiring clearance/bounce dates. | `commercialPaper.ts:103-222` | Instrument lifecycle integrity |
| 20 | `client_orders.access_token` is generated but no route consumes it; `source` supports `RESELLER_PORTAL`/`PUBLIC_WEB` but only `MANUAL_ENTRY` create exists. | `clientOrders.ts:366-392`; `schema.sql:532-555` | Unused portal surface; verify scope before auditing as a feature |

---

## 8. Proposed audit order

The order is chosen to settle “who can reach the money” before auditing “whether the money math is right,” then to follow value through the system.

### Phase 0 — Access boundary and destructive surface (blocking)

**Scope:** `server/index.ts`, `auth.ts`, `settings.ts`, `backups.ts`, `hardware.ts`, `cashiers.ts`; deployment model in `README.md`.

**Questions:** Which endpoints are reachable from each deployment (loopback, Tailscale, LAN, Android)? Is `is_locked` enforced anywhere? Can settings overwrite auth/config? Can backup restore or hardware print be invoked without a session? Are cashier PINs brute-forceable? Is the generic settings route a privilege-escalation path?

**Evidence:** one request/response per reachable class; `curl` from loopback and tailnet; DB before/after for settings; restore into a disposable copy, never production data.

**Exit:** a reachability matrix and a clear statement of the trust boundary. No money-path audit conclusion is valid until this is settled.

### Phase 1 — Money in: sales

**Scope:** `POST /api/sales`, `saleService.createSale`, `validateSalePayment`, `GET /api/sales/:id`; online/offline parity deferred to Phase 6.

**Questions:** Can line prices/quantities be manipulated? Does tender sum always equal `total_ttc`? Is change always server-computed? Are cheque/traite/wallet/credit branches mutually consistent? Does a failed transaction leave partial stock/wallet/debt/paper? Does idempotent replay return the original response? Can a sale commit after the session closes? Are commercial paper rows duplicated on retry?

**Evidence:** request/response + row-level before/after for each tender type; duplicate request with same/different payload; two concurrent sale requests; closed-session race; wallet boundary.

**Exit:** documented state transitions for `sales` + side tables; confirmed idempotency and session invariant, or a finding with a reproduction.

### Phase 2 — Money out: refunds and cash control

**Scope:** `processRefund`, `previewRefund`, `computeRefundCapacities`, refund endpoints; register close/expense interactions.

**Questions:** Can refunds exceed paid value or remaining item quantity? Are cash/wallet/credit allocations constrained by actual tender? Does a full refund always clear the linked debt? Are concurrent refunds serialized? Does a cash refund require an open session? Does the refund restore exactly the stock deducted (pack multiplier, service, quick-add, delivery fee)?

**Evidence:** partial/full/mixed refunds against each tender type; concurrent double-refund; refund after debt repayment; delivery-fee line; wallet refund with no customer.

**Exit:** reconciliation table: `sale.total_ttc` vs refunds vs stock restored vs wallet/debt movements.

### Phase 3 — Register cash and blind count

**Scope:** `register.ts` open/movement/close, `registerService`, `accounting.ts` expenses, `GET /api/register/*`.

**Questions:** Does expected cash reconcile to physical drawer for every tender? Are cash refunds and expenses subtracted once? Is opening float counted once? Is `expected_cash` exposed before the count? Can a session close while a sale is in flight? Are cash movements idempotent? Can a CASH_OUT be created on a closed session?

**Evidence:** scripted session with cash sale, split tender, refund, expense, cash in/out; independent recomputation from rows; concurrent close/sale.

**Exit:** reconciliation worksheet and a decision on whether API exposure of expected cash violates the blind-count invariant.

### Phase 4 — Debt and wallet ledgers

**Scope:** `debtService`, customer/supplier payment routes, wallet top-up, statement endpoint, credit limit.

**Questions:** Is FIFO allocation stable and exact? Does overpayment become wallet credit exactly once? Do statements’ running balances equal stored balances? Are credit reductions reflected in both the ticket and the statement? Is `credit_limit` enforced or advisory? Can a payment be replayed? Can a supplier payment exceed outstanding debt?

**Evidence:** multi-ticket payments, partial payments, overpayment, credit-reduction refund, statement vs ledger; idempotent replay.

**Exit:** ledger reconciliation for at least one customer and one supplier across sale → payment → refund → statement.

### Phase 5 — Stock integrity

**Scope:** purchase intake, production, inventory adjust/delete, product create/update stock, sale deduction, refund restore, sync price/stock edit.

**Questions:** Is every stock movement represented by an audit row? Can stock go negative through each path, and is that intended? Does deleting an adjustment double-apply? Does a product edit log the exact delta? Does production consume packaging and chemistry correctly? Does a refund restore the same base quantity that was deducted? Does sync `PRICE_STOCK_EDIT` use absolute or delta semantics consistently?

**Evidence:** before/after stock for each path; negative-stock probes; delete-adjustment rollback; pack-size and service sales; production batch with packaging BOM; sync edit retry.

**Exit:** a stock movement ledger reconstructed from source rows, reconciled to `products.stock_quantity`/`raw_materials.stock_quantity`.

### Phase 6 — Offline sync parity

**Scope:** `sync.ts` flush, `syncManager.ts`, `clientDb.ts`, `GET /api/sync/pull`.

**Questions:** Does every flush action produce the same rows as its online counterpart? Are client-supplied prices, dates, stock edits and sessions trusted? Is dedupe complete for each action type and across online→offline fallback? What happens on partial batch failure? Does the local optimistic stock/wallet update reconcile after pull? Can a stale client overwrite newer prices?

**Evidence:** identical payload through online and flush; replay after timeout; partial failure; stale session; price-stock edit conflict; local queue state.

**Exit:** field-by-field parity table and a replay matrix.

### Phase 7 — Orders, delivery, containers

**Scope:** `clientOrders.ts` create/edit/status/cancel/convert; delivery notes; containers.

**Questions:** Are order prices recomputed server-side? Is the zone minimum/fee enforced? Can delivered quantities exceed ordered? Does conversion create exactly one sale and one delivery note? Are container returns/loans applied atomically with the sale? Is the `Livraison` session requirement correct? Can a cancelled/converted order be mutated?

**Evidence:** order → convert → sale → BL → container rows; partial delivery; zero delivery; guest order; credit order; concurrent convert.

**Exit:** end-to-end order-to-cash reconciliation.

### Phase 8 — Instruments, compliance, reporting, backups

**Scope:** commercial paper, withholding/TEJ, reports, valuation, backup/restore, schema migrations.

**Questions:** Do instrument statuses map to cash/ledger events? Are cheque/traite amounts duplicated between `sales` and `commercial_paper`? Is TEJ XML escaped? Do reports net refunds correctly (HT/TVA/TTC)? Does cash-flow include non-cash tenders symmetrically? Does restore preserve schema/migrations and idempotency state?

**Evidence:** sale with cheque/traite + paper lifecycle; supplier payment with paper; TEJ XML with special characters; report recomputation; restore into a disposable copy then boot.

**Exit:** report-to-ledger reconciliation and a restore drill on a copy.

### Suggested artefacts

```
docs/audit-2026-11-15/
  00_MAP.md                 ← this file
  01_ACCESS.md              ← Phase 0 reachability matrix
  10_SALES.md               ← Phase 1
  20_REFUNDS.md             ← Phase 2
  30_REGISTER.md            ← Phase 3
  40_DEBT_WALLET.md         ← Phase 4
  50_STOCK.md               ← Phase 5
  60_SYNC.md                ← Phase 6
  70_ORDERS_CONTAINERS.md   ← Phase 7
  80_INSTRUMENTS_REPORTS.md ← Phase 8
  90_VERIFICATION.md        ← commands, fixtures, evidence index
```

Each finding should carry: severity, exact file:line, preconditions, reproduction, observed vs expected, blast radius, and the smallest fix. Do not write a finding from this map alone; reproduce it first.

---

## 9. Coverage and limits of this inventory

**Covered**

- All Express mounts and all 189 router endpoints (method + full path), including aliases.
- All 46 tables, all 63 FKs, delete actions, PK/unique constraints, live column drift.
- All schema/migration paths in `server/db/index.ts` and `schema.sql`.
- All 7 service modules and all route-embedded money/stock movers found by `INSERT/UPDATE/DELETE` scan.
- All 51 client files that reference `/api/`, plus the Dexie/sync layer.
- Test baseline: 115 files / 935 tests pass; `tsc -b` exit 0.

**Not covered (deliberately, for later phases)**

- Android native Java/Kotlin, Capacitor plugins, `android/` build config.
- Python hardware helper `server/hardware/usb_printer.py` and OS-level device behavior.
- Full UI rendering/accessibility and print layout correctness (separate UI audit).
- Business intent from `docs/erp-spec.md`; this map records code, not policy. Where code and policy diverge, the audit must decide which is authoritative.
- Live production data correctness; only schema and row counts were inspected.

**Source-of-truth note:** `server/docs/openapi.ts` is stale (19 paths). Use the route scan and the router files, not the OpenAPI spec.
