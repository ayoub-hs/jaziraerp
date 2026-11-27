# Verification campaign — file changelog

## Added

- `shared/documentNumber.ts` — TTN-compatible document-number validator.
- `shared/tunisianMf.ts` — computed control-key validation (`computeMfControlKey`, `validateMfForWrite`).
- `server/utils/documentNumber.test.ts`, `server/routes/efacturePrereqs.test.ts`, `server/routes/saleFodecTimbre.test.ts`.
- `docs/compliance/tn-fiscal-source-check-2026-11-26.md` — cross-source fiscal check with external corroboration.
- `docs/compliance/legal-signoff-packet-2026-11-26.md` — ready-to-sign packet for the expert-comptable/avocat.
- `tests/oracle/money.ts` — independent integer-millime money oracle.
- `tests/verification/oracle.selftest.test.ts` — 28 hand-computed oracle tests.
- `tests/verification/invariants/harness.ts` — seeded v2 invariant harness.
- `tests/verification/invariants/short.test.ts` — short seed in `npm test`.
- `tests/verification/invariants/atomicity.test.ts` — A1 fault injection.
- `tests/verification/helpers/snapshot.ts` — full-table snapshot/diff helper.
- `tests/verification/scenarios/pos.scenarios.test.ts` — P01–P13 (13 tests).
- `tests/verification/scenarios/erp.scenarios.test.ts` — E01–E13 (13 tests).
- `tests/verification/extendedGolden.test.ts` — 5 v2-only goldens.
- `tests/golden/inventory-v2-extended.json` — bundle/pack/multi-rate/landed-cost/production goldens.
- `scripts/verify-scale.ts` — 5,000 SKU / 20,000 sale scale baseline.
- `e2e/10-cashier-day-money.spec.ts` — cashier day, receipt↔DB money, blind Z.
- `e2e/11-checkout-idempotency.spec.ts` — double click/F12/reload/abort.
- `e2e/12-two-counters-last-unit.spec.ts` — two counters, last unit.
- `docs/testing/COVERAGE_MAP.md`, `TRACEABILITY.md`, `PROGRESS.md`,
  `DEFECTS.md`, `MUTATION_LOG.md`, `CHANGELOG.md`.

## Changed

- `tests/invariants.ts` — now delegates to the v2 harness with
  `SEEDS`/`STEPS` (default 20 × 300); old 3-operation loop replaced by the
  catalogue (the original checks S1/M1/S9 remain inside it).
- `server/utils/money.ts` — relative-epsilon `toMillimes` (D-05).
- `server/utils/money.test.ts` — computed-half regression case (D-05).
- `shared/tax.ts` — same rounding fix (D-05).
- `src/utils/formatters.ts` — same rounding fix for displayed money (D-05).
- `server/routes/tax.ts` — same rounding fix for fixed tax amounts (D-05).
- `server/services/stockLedgerService.ts` — accumulate move `total_cost`;
  `useProvidedCost` for AVF (D-06/D-07).
- `server/services/saleService.ts` — `SALE_CREATED` audit and virtual bundle
  component moves (D-01/D-02).
- `server/routes/sales.ts` — refund restores original cost and bundle
  components (D-07).
- `server/services/purchaseReturnService.ts` — AVF uses original unit cost
  (D-07).
- `server/services/productionV2Service.ts` — ledger-rounded input cost (D-04).
- `server/services/supplierCreditService.ts` — clamp full credit application
  (D-03).
- `server/routes/suppliers.ts` — `PURCHASE_CREATED` audit (D-02).
- `src/components/pos-v2/PosApp.tsx` — in-flight sale guard (D-09) and
  draft save/restore race (D-10).
- `scripts/ops-restore-drill.ts` — v2 schema (D-08).
- `shared/tax.ts` — sale-line FODEC+VAT extraction and `sale_timbre_mode` timbre helper.
- `server/services/taxService.ts` — SALE profiles accept one VAT + one FODEC; reports `fodec_amount`.
- `server/services/saleService.ts` — `fodec_amount`/`timbre_amount`/`total_due`, structured customer/shop snapshots, stricter device id.
- `server/routes/sales.ts` — FODEC refund/avoir reversal, structured avoir snapshots, document-number guard.
- `server/routes/customers.ts` / `suppliers.ts` — MF control-key validation and structured customer address/public-entity fields.
- `server/routes/settings.ts` — `shop_city/postal_code/country/rib`, `sale_timbre_mode`.
- `server/routes/reports.ts`, `server/services/sessionTaxService.ts` — FODEC in VAT/Z drafts.
- `src/services/offlineTax.ts`, `src/components/pos-v2/*` — offline FODEC snapshot, timbre-aware totals, structured customer form, print lines.
- `src/services/shopInfo.ts`, `src/services/syncManager.ts`, `src/components/backoffice/tabs/settings/CompanySettingsPanel.tsx`, `src/components/backoffice/CreateCustomerModal.tsx` — structured address/RIB and timbre settings UI.
- `docs/compliance/fiscal-verification-2026-11-27.md` — code-level fiscal verification against the 2026 Code TVA (art. 6-I/7/18-II/19 bis), Code timbre (art. 117/118), Code IRPP/IS (art. 52) and LF 2026 art. 20-6/53; lists the fixed defects and the remaining OPEN items (25 % VAT retention, daily global invoice, ticket-vs-facture timbre, export timbre, FODEC list, e-invoice adapter).
- `server/services/taxService.ts`, `saleService.ts`, `server/routes/sales.ts` — VAT base now includes FODEC in sales, sync, refunds and purchases; purchase VAT is computed after FODEC regardless of profile order; non-VAT purchase taxes are non-recoverable. Tests: `saleFodecTimbre.test.ts`, `taxService.purchaseFodec.test.ts`.
- `server/services/sessionTaxService.ts` — Z/VAT summary takes HT/FODEC/VAT/TTC from the frozen sale/refund columns.
- `src/components/shared/InvoicePrintModal.tsx`, `ReceiptPrintModal.tsx`, `CreditNotePrintModal.tsx` — customer/shop structured address, per-line HT, per-rate VAT, public-client RIB.
- `src/services/hardware/escpos.ts`, `src/components/pos-v2/PosRegisterModal.tsx`, `src/components/backoffice/tabs/SessionsTab.tsx` — Z timbre, total due and frozen VAT/FODEC breakdown.
- `server/routes/withholding.ts`, `server/db/schema.sql`, `server/db/index.ts`, `src/components/backoffice/WithholdingView.tsx` — 3 % honoraires RS rate and corrected 1/5/15 % labels; the rate-check migration rebuilds old tables.
- **Fiscal decisions implemented after the verification:**
  - `shared/tax.ts` `computeSaleTimbre` + `sales.document_type`: the 1.000 DT timbre is **facture-only**; a large-surface **ticket** is 0.100 DT (`large_surface_ticket_timbre`); a TICKET sale cannot be invoiced as a FACTURE while a facture mode is on.
  - `sales.is_export`: export sales are timbre-exempt (Code timbre art. 118-29) and must use a 0 % VAT profile; the A4 invoice prints the export mention.
  - 25 % VAT retention (Code TVA art. 19 bis): `sales.vat_retention_paid` is a non-cash tender for public-entity sales ≥ 1.000 DT TTC; the customer pays the net, the invoice/Z/VAT draft show it, a full refund reverses it (`refunds.vat_retention_reversed`), and a per-sale `vat_retention_override=NONE` covers the legal exclusions. Settings: `vat_retention_rate` default 25; `large_surface_ticket_timbre` default 0.
  - POS/cart/checkout document toggle, export toggle and retention checkbox; invoice/receipt/avoir/Z display; settings UI.
  - Tests: `saleVatRetention.test.ts`, `saleFodecTimbre.test.ts`, `payments.test.ts`, settings/print suites.

## Stock facturé / stock libre, vente facturée / comptoir, facture différée (2026-11-27)

### Added

- `server/services/fiscalInvoiceMath.ts`, `server/services/fiscalInvoiceService.ts`,
  `server/routes/fiscalInvoices.ts`, `src/types/fiscalInvoice.ts`,
  `src/components/backoffice/FiscalInvoiceModal.tsx`,
  `src/components/shared/FiscalInvoicePrintModal.tsx`,
  `src/components/backoffice/OpeningStockModal.tsx`.
- `scripts/ops-migrate-fiscal-origin.ts` (`npm run ops:migrate-fiscal-origin`).
- `docs/operations/fiscal-origin-pilot.md`.
- Tests: `server/services/stockOrigin.test.ts`, `fiscalInvoiceMath.test.ts`;
  `server/routes/{purchaseInvoiceMode,purchaseReturnInternal,inventoryOpening,
  saleFactureStock,saleComptoirSplit,fiscalInvoice,fiscalInvoiceRefund,
  vatReturnDeferred,fiscalReportsOrigin,fiscalOriginPermissions,
  fiscalOriginLock}.test.ts`; `src/services/offlineStockOrigin.test.ts`;
  `src/components/shared/FiscalInvoicePrintModal.test.tsx`;
  `e2e/13-fiscal-origin-deferred.spec.ts`.

### Changed

- `server/db/schema.sql`, `server/db/index.ts`: purchases/returns/stock/sale/
  refund columns, `stock_origin_levels`, `fiscal_invoices`/items/sources;
  idempotent backfill and settings defaults.
- `server/services/stockLedgerService.ts`: origin-aware moves, per-pool costing,
  rebuild, change feed.
- `server/services/saleService.ts`, `server/services/catalogV2SaleService.ts`:
  split columns, facture guard, online-only sync replay, origin moves.
- `server/services/catalogV2PurchaseService.ts`, `server/routes/suppliers.ts`,
  `server/services/purchaseReturnService.ts`: has_invoice, internal RET,
  origin-aware returns.
- `server/routes/sales.ts`: refund fiscal allocation/avoir link and origin
  restore; `server/routes/reports.ts`: VAT scope A and origin/pending reports;
  `server/routes/sync.ts`: FACTURE_ONLINE_ONLY; `server/routes/exports.ts`:
  deferred invoices in the legal archive; `server/routes/settings.ts`,
  `server/routes/inventory.ts`.
- POS: `posTypes`, `posCart`, `posSale`, `PosApp`, `PosCartPanel`,
  `usePosData`, `clientDb`, `syncManager` (pool mirror/split/offline guard).
- UI: `CreatePurchaseModal`, `PurchaseDetailModal`, `PurchaseReturnModal`,
  `SuppliersTab`, `CatalogV2Tab`, `InventoryAdjustmentModal`, `SalesHistoryTab`,
  `ReportsTab`, `CompanySettingsPanel`, `shopInfo`.
- `server/routes/fiscalReports.test.ts`, `saleVatRetention.test.ts`,
  `goldenFixtures.test.ts` and `vat-return-golden.json` updated for scope A.
