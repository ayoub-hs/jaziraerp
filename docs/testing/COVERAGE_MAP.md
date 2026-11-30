# Verification coverage map — v2 SKU ERP/POS

Date: 2026-11-26
Baseline commit: `c47dcbe` (branch `inventory-v2`)

> **Current state (2026-11-30, `d84eb6e`):** 243 files / 1,571 tests, E2E
> 61/61. This map is the 2026-11-26 campaign baseline; its screen/router
> inventory is preserved as history.

This map lists every configured HTTP router and every Playwright screen, the
existing tests that touch it, and the money/stock paths that this campaign adds.
`NO-TEST` means no test literal references that endpoint today; it does **not**
mean the endpoint is broken. Alias routes (`/adjustment`, `/session/:id`, …) are
covered when their canonical twin is.

## HTTP routers

| Router (mount) | Existing test files | Untested / thin money-stock paths |
|---|---|---|
| `accounting.ts` (`/api/accounting`) | `accounting.test.ts`, `apiAuth.test.ts`, `moduleGuard.test.ts`, `fiscalLockMatrix.test.ts`, `emptyDb.test.ts` | Cash-flow instrument timing only characterized in `chequeReceivable.test.ts`; expense totals vs oracle absent. |
| `auth.ts` (`/api/auth`) | `auth.test.ts`, `authSession.test.ts`, `readAuth.test.ts`, `securityBusinessLogic.test.ts` | First-run setup/ADMIN session, PIN rotation revoking device tokens (addressed by scenario E12). |
| `backup.ts` (`/api/backups`) | `backup.test.ts`, `apiSecurity.test.ts`, `registerBackup.test.ts` | `GET /download/:filename` has no test. Restore-total reconciliation is scenario E13. |
| `bundles.ts` (`/api/bundles`) | `bundles.test.ts` | Bundle sale stock/COGS moves not covered by `tests/invariants.ts`; P08/S4. |
| `cashiers.ts` (`/api/cashiers`) | `cashiers.test.ts`, `authSession.test.ts`, `saleApproval.test.ts` | `GET /active-scheduled`, `GET /:id/history` have no route test. |
| `catalogV2.ts` (`/api/catalog-v2`) | `catalogV2.test.ts`, `batchCost.test.ts`, `bundles.test.ts`, `stockPolicy.test.ts`, `sync.test.ts`, `backoffice_modals.test.ts` | Product activate/deactivate/duplicate and SKU duplicate have no route test; bulk price apply + history only partly asserted. |
| `categories.ts` (`/api/categories`) | `categories.test.ts`, `deleteGuards.test.ts` | No money path. |
| `clientOrders.ts` (`/api/orders`) | `clientOrders.test.ts`, `clientOrderConversion.test.ts`, `orders.auth.test.ts`, `portalIngest.test.ts` | Delivery/zone pricing and conversion money totals are scenario E07. |
| `commercialPaper.ts` (`/api/commercial-paper`) | `commercialPaper.test.ts`, `chequeReceivable.test.ts`, `instruments.hardening.test.ts` | Status transitions beyond ENCAISSE/IMPAYE, print layout snapshot stability. |
| `containers.ts` (`/api/containers`) | `containers.test.ts`, `integrityClosure.test.ts` | Per-type independence and loan/return stock invariant E06. |
| `creditNotes.ts` (`/api/credit-notes`) | `refunds.test.ts`, `documentLifecycle.test.ts`, `coreOnlyRoutes.test.ts` | Avoir snapshot immutability/cancel guards; P09/M10. |
| `customers.ts` (`/api/customers`) | `customers.test.ts`, `debt.hardening.test.ts`, `walletCashChannel.test.ts` | FIFO across 3 tickets and overpayment→wallet M4/P05. |
| `deliveryZones.ts` (`/api/delivery-zones`) | `clientOrders.test.ts`, `OrdersTab.test.tsx` | No money path of its own. |
| `exports.ts` (`/api/exports`) | `documentLifecycle.test.ts` | Legal archive manifest/SHA-256 reproducibility only shallowly covered. |
| `fiscal.ts` (`/api/fiscal`) | `fiscal.test.ts`, `fiscalLockMatrix.test.ts`, `fiscalReports.test.ts` | Full guarded-write matrix F1/E10. |
| `hardware.ts` (`/api/hardware`) | `hardware.test.ts`, `apiAuth.test.ts` | Physical devices out of scope; session guard tested. |
| `inventory.ts` (`/api/inventory`) | `inventory.test.ts`, `inventory.movements.test.ts`, `inventoryReversal.test.ts`, `stockPolicy.test.ts` | Reversal fiscal-lock refusal and double-reverse E05. |
| `portalIngest.ts` (`/api/portal`) | `portalIngest.test.ts`, `modules.registry.test.ts` | Idempotent `client_request_id` and locked-register allowlist E07. |
| `productionV2.ts` (`/api/production`) | `productionV2Service.test.ts`, `batchCost.test.ts`, `formulations.test.ts`, `packaging.test.ts` | Component shortage, output cost = consumed value and value conservation E04/S8. |
| `purchaseReturns.ts` (`/api/purchase-returns`) | `purchaseReturns.test.ts` | Full/partial AVF proportional millime totals M7/E03. |
| `register.ts` (`/api/register`) | `register.test.ts`, `register.hardening.test.ts`, `registerBackup.test.ts`, `multipurpose_payments.test.ts` | Expected cash incl. POS wallet/debt cash, variance, blind payload M5/P01. |
| `reports.ts` (`/api/reports`) | `reports.test.ts`, `fiscalReports.test.ts`, `agingReports.test.ts`, `goldenFixtures.test.ts` | Report↔document reconciliation M8/E08; negative-stock audit line. |
| `sales.ts` (`/api/sales`, `/api/refunds`) | `sales.test.ts`, `refunds.test.ts`, `sales.hardening.test.ts`, `saleApproval.test.ts`, `deliveryNotes.test.ts`, `documentLifecycle.test.ts`, `deliveryFeeRefund.test.ts` | Tender identity, split totals, cash-refund cap, two partials = one full M2/M6/P03/P09. |
| `settings.ts` (`/api/settings`) | `settings.test.ts`, `tax.test.ts`, `saleApproval.test.ts` | Settings-to-policy propagation already covered; snapshot immutability M10. |
| `suppliers.ts` + `purchasesRouter` (`/api/suppliers`, `/api/purchases`) | `suppliers.test.ts`, `purchases` cases in `batchCost.test.ts`, `idempotency.test.ts`, `fiscalLockMatrix.test.ts`, `supplierCredit.test.ts`, `purchaseReturns.test.ts` | Landed cost, timbre, partial payments FIFO, void = full AVF M7/E02/E03. |
| `support.ts` (`/api/support`) | `support.test.ts` | No path/content leakage asserted. |
| `swagger.ts` (`/api-docs`) | `swagger.test.ts` | Documentation only. |
| `sync.ts` (`/api/sync`) | `sync.test.ts`, `sync.parity.test.ts`, `stockPolicy.test.ts`, `idempotency.test.ts` | Duplicate flush, late locked-month replay, offline close P11/I1. |
| `tax.ts` (`/api/tax`) | `tax.test.ts`, `deleteGuards.test.ts`, `suppliers.test.ts` | Rate change mid-run and frozen historical documents M10. |
| `version.ts` (`/api/version`) | `version.test.ts` | No money path. |
| `withholding.ts` (`/api/withholding`) | `withholding.test.ts`, `tejLifecycle.test.ts`, `fiscalReports.test.ts`, `instruments.hardening.test.ts` | RS7 code/rate binding and base = TTC − timbre E09/M7. |

`NO-TEST` literal endpoints observed: `GET /api/backups/download/:filename`,
`GET /api/cashiers/active-scheduled`, `GET /api/cashiers/:id/history`,
`POST /api/catalog-v2/bundles/:bundleSkuId/items`,
`POST /api/catalog-v2/products/:id/{activate,deactivate,duplicate}`,
`POST /api/catalog-v2/skus/:id/duplicate`, plus alias paths. These are logged in
`TRACEABILITY.md` and are covered by the Phase 3/4 campaign where they affect
money, stock or a document.

## Playwright screens (existing)

| Spec | Screens | Money text asserted against DB/oracle |
|---|---|---|
| `01-cashier-auth-onboarding.spec.ts` | login, PosV2 catalogue boot | No |
| `02-session-lifecycle-blind-audit.spec.ts` | open-session payload, sessions list | Blind cash redaction only |
| `03-pos-checkout-mixed-tenders.spec.ts` | cart, quantity, customer, cash sale, reseller, pack barcode, receipts/invoice/BL previews | No literal `12.500 DT` oracle check |
| `04-backoffice-inventory-production.spec.ts` | every backoffice tab, deep links, settings section | No |
| `05-mobile-ergonomics-responsive.spec.ts` | 384×725 / 384×790 POS shell, tools | No |
| `06-held-carts-and-customer-debt.spec.ts` | offline UoM queue/frozen tax/sync, wallet sale | Partial (frozen snapshot values) |
| `07-document-tej-reports.spec.ts` | refund/avoir, invoice/BL cancel, purchase return, TEJ, read auth | No |
| `08-pos-tenders-and-approval.spec.ts` | card/cheque/traite/transfer/wallet/credit/split, discounts, approval, F12, attribution | No |
| `09-pos-refund-hold-register.spec.ts` | refund, hold, draft reload, quick-add/delivery, customer create, blind close | Expected cash 130.000 DT mentioned in report, not compared to oracle |
| `10-cashier-day-money.spec.ts` | cashier day: cash + card, receipt text, blind close, Z tenders | Yes: receipt text = DB; expected = opening + cash |
| `11-checkout-idempotency.spec.ts` | double click, double fast-cash, reload, aborted POST | Yes: exactly one sale per action |
| `12-two-counters-last-unit.spec.ts` | two contexts, last unit, negative stock report | Stock −1, both receipts unique |

Screens with no browser coverage before this campaign: purchase create/pay
UI, supplier statement, purchase return UI, accounting/cash-flow, containers,
client orders/portal, bundles, commercial paper, fiscal close, backup/restore,
bulk price update, adjustment reversal, VAT return, aging, TEJ export file.
