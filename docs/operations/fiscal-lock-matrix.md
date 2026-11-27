# Fiscal lock matrix

A missing row in `fiscal_periods` means **OPEN**. Locking a month blocks new
ledger writes dated in it; it never blocks reads, reprints or document
numbering. Closing a fiscal year locks its 12 months according to
`fiscal_year_start_month`.

Every write below calls `ensurePeriodOpen(db, date)` **before** inserting the
dated row. Offline sync paths return the error in the per-operation `failed`
list instead of failing the whole flush. The only exception is a completed
offline SYNC sale/close, which is accepted once as a marked late replay and
surfaced in `GET /api/reports/late-offline`.

## Guarded writes

| Write path | Date used | Behavior |
| --- | --- | --- |
| `POST /api/sales` | sale date | Rejects with `409 PERIOD_LOCKED`. |
| `POST /api/sync/flush` → `SALE` | payload date | A completed offline sale in a locked month is accepted as `late_offline` with `SALE_SYNCED_LATE`; online/manual backdating still fails. |
| `POST /api/sales/:id/refund` | refund date | Rejects; no avoir is created. |
| `POST /api/purchases` | purchase date | Rejects; no stock/debt changes. |
| `POST /api/purchases/:id/returns` | return date | Rejects; no AVF/RET or stock reversal. |
| `POST /api/purchases/:id/void` | current date | Rejects; no full AVF/RET/stock/debt reversal. |
| `POST /api/fiscal-invoices` | deferred invoice date | Rejects; no FAC number/row/`invoiced_qty` change. |
| `POST /api/fiscal-invoices/:id/cancel` | deferred invoice date | Rejects; invoice stays issued. |
| `POST /api/inventory/opening` | opening count date | Rejects; no opening stock move. |
| `POST /api/inventory/adjust` (and aliases) | adjustment date | Rejects; no stock change. |
| `POST /api/sales/:id/invoice/cancel` | invoice issuance date | Rejects; invoice stays issued. |
| `POST /api/sales/:id/delivery-note/cancel` | BL creation date | Rejects; BL stays issued. |
| `POST /api/credit-notes/:id/cancel` | avoir date | Rejects; avoir stays issued. |
| `POST /api/sync/flush` → `REGISTER_CLOSE` | session open/close date | A close landed in a locked month is accepted as `late_close` with `REGISTER_SESSION_CLOSED_LATE`; online close still rejects. |
| `POST /api/accounting/expenses` | expense date | Rejects; no drawer movement. |
| `DELETE /api/accounting/expenses/:id` | expense date | Rejects deletion. |
| `POST /api/withholding` | operation date | Rejects a new certificate. |
| `POST /api/customers/:id/payments` | payment date | Rejects; no allocation. |
| `POST /api/customers/:id/wallet/top-up` | top-up date | Rejects; no wallet credit. |
| `POST /api/suppliers/:id/payments` | payment date | Rejects; no allocation. |
| `POST /api/suppliers/:id/credit/apply` | application date | Rejects; no credit offset. |
| `POST /api/inventory/adjust` (and aliases) | adjustment date | Rejects; no stock change. |
| `DELETE /api/inventory/adjustments/:id` | adjustment date | Rejects the rollback. |
| `POST /api/commercial-paper` | issue date | Rejects; no instrument/paper. |
| `PUT /api/commercial-paper/:id/status` | deposit/clearance date, or today for cancel/bounce | Rejects the transition. |
| `POST /api/register/open` | current time | Rejects opening a session in a locked month. |
| `POST /api/register/movement` | movement date | Rejects; no drawer movement. |
| `POST /api/sync/flush` → `CASH_MOVEMENT` | payload date | Per-operation failure. |
| `POST /api/register/close` | session opening date and current time | Rejects closing a session opened in a locked month. |
| `POST /api/production/batches` | batch date | Rejects; no stock/cost change. |
| `POST /api/containers/transactions` | transaction date | Rejects; no container stock/loan change. |
| `POST /api/sync/flush` → `CONTAINER_TRANSACTION` | payload date | Per-operation failure. |
| `POST /api/sync/flush` → `PRICE_STOCK_EDIT` | edit date when stock changes | Per-operation failure; price-only edits are allowed. |

## Deliberately allowed after a lock

These actions do not create a new dated ledger entry:

- Issuing an invoice number (`FAC-…`) or printing an existing A4 invoice.
- Creating/printing a delivery note (`BL-…`) for an existing sale.
- Generating a TEJ declaration or moving a declaration through
  `FILED → ACCEPTED / REJECTED`; filing legitimately happens after month close.
- Editing a withholding certificate’s TEJ fields or cancelling it; this queues
  a rectificative declaration.
- Customer/supplier/product/category/settings/tax-profile CRUD with no dated
  money row.
- Backups, restores, reads and report generation.
- Product/material master-data create/update/delete. These are audited
  (`PRODUCT_*` / `MATERIAL_*`) but have no business date. A product update that
  changes `stock_quantity` is a master-data correction, not an inventory
  adjustment; use `/api/inventory/adjust` when the movement needs a dated audit
  row.

## Rules for new write paths

1. If the write creates or changes a dated money/stock/ledger row, call
   `ensurePeriodOpen(db, date)` before the transaction and return `409` with
   `code: 'PERIOD_LOCKED'`.
2. For offline sync, push the failure into the per-operation `failed` array.
3. If the write is document numbering, a status transition or a read-only
   action, add it to the allowed list above with the reason.
4. Add a test: lock the month, attempt the write, assert `PERIOD_LOCKED`, and
   assert no row/stock/debt change.
5. Keep open register sessions in mind: close them before locking their month,
   otherwise the Z report would change after the close.
