# Verification campaign progress

Campaign: `jazira-erp-v2-verification-prompt.md`
Repo: `/home/admin/VibeCoding/JaziraERP` (branch `inventory-v2`)

> **Current verification (2026-11-30, `d84eb6e`):** **243 files / 1,571
> tests**, E2E **61/61**, invariants 20×300, build with 78 precompressed
> siblings. This file is the 2026-11-26/27 campaign log; its phase counts are
> preserved as history, not current totals.

## Phase 0 — baseline (2026-11-26)

| Check | Command | Result |
|---|---|---|
| Unit/integration | `npx vitest run` | **185 files / 1295 tests passed**, 278 s |
| Invariants (old harness) | `npm run test:invariants` | **5 seeds × 120 steps, 0 failures** |
| E2E (old suite) | `npm run test:e2e` | **36 passed** (desktop 1600×900, mobile 384×725/790) |
| Types | `npx tsc -b` | exit 0 |
| Build | `npm run build` | exit 0 |

All four baseline checks reproduced the values in the prompt; no divergence.
The repo does have `.git` (the prompt's “no `.git`” note is stale), so the
campaign works on the branch with a normal diff.

## Phase 1 — independent money oracle

- Added `tests/oracle/money.ts` (integer millimes, no imports from product money
  or tax code).
- Added `tests/verification/oracle.selftest.test.ts`: **28 hand-computed tests**
  covering 19/13/7/0 %, mixed lines, discount remainders, 0.005-millime edges,
  fractional quantities, packs, refunds, cash caps, FIFO, register cash, Z,
  AVF, withholding/RS7 and the captured legacy goldens.
- Gate: **28/28 green**.

## Phase 2 — invariant harness v2

- `tests/verification/invariants/harness.ts`: seeded PRNG, 20 operation
  families (cash/mixed/tender/pack/service/quick-add/bundle sales, refunds,
  customer payments, wallet top-ups, purchases PAID/CREDIT, purchase returns,
  purchase void, supplier payments, supplier credit, adjustments/reversals,
  production, containers, register cash, invoice/BL issue/cancel, commercial
  paper settlement, offline sync replay/duplicate) and S1–S9, M1–M9, N1, I1,
  AU1 checks.
- `tests/invariants.ts` now defaults to **20 seeds × 300 steps** (`SEEDS`,
  `STEPS` override).
- `tests/verification/invariants/short.test.ts` (seed 7, 45 steps) runs in
  `npm test`; `tests/verification/invariants/atomicity.test.ts` covers A1.
- Gate: **20 seeds × 300 steps, 0 failures** (61.8 s) after fixing the defects
  listed below.
- `npm run test:invariants` long run: **green** (see Phase 7).

## Phase 3 — scenario suite

- `tests/verification/scenarios/pos.scenarios.test.ts`: 13 tests
  P01–P09, P10, P11, P12, P13 (includes blind close, mixed discount, every
  tender, wallet/drawer, FIFO, instruments, pricing/approval, bundle/container,
  refunds/avoir/cash cap, offline replay/duplicate/late/offline close,
  negative/BLOCK, invoice/BL/cancel locks).
- `tests/verification/scenarios/erp.scenarios.test.ts`: 13 tests
  E01–E13 (catalogue/bulk price/history, procure→pay/landed cost/weighted
  average, AVF/void/credit, production/margin/shortage, adjustment/reversal,
  containers, portal order/conversion, accounting/VAT/cash-flow/valuation,
  withholding RS7, fiscal lock matrix, core-only modules, auth matrix,
  backup/restore totals).
- Gate: **26/26 green**, every money assertion in integer millimes and each
  negative case uses a full-table snapshot diff.

## Phase 4 — browser E2E

- Added `e2e/10-cashier-day-money.spec.ts` (cash + card day, receipt text =
  DB, blind count, Z totals), `e2e/11-checkout-idempotency.spec.ts` (double
  click, double fast-cash, reload mid-checkout, aborted POST → one sale each)
  and `e2e/12-two-counters-last-unit.spec.ts` (two contexts sell the last unit,
  stock −1 and the negative-stock report). Console errors fail 10 and 12.
- Fixed `09`'s draft reload race with a localStorage wait (D-10) and used the
  fast-cash button for the double-submit case to avoid a stale keydown closure.
- Gate: `npm run test:e2e` **39 passed, 0 failed, retries 0, three consecutive
  green runs** (2.5 min each).

## Phase 5 — defects found and fixed

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D-01 | money/stock | POS `/api/sales` sold a VIRTUAL bundle without deducting its components; refunds restored a non-stocked bundle SKU and could 500. | `saleService` now deducts one `SALE_BUNDLE_COMPONENT` move per component; refunds restore components. |
| D-02 | data/audit | POS sale path wrote no `SALE_CREATED` audit row; purchases wrote no `PURCHASE_CREATED`. | Audit writes added in `saleService` and `POST /api/purchases`. |
| D-03 | money | Full supplier-credit application could fail `CHECK credit_balance >= 0` on binary float residue. | Clamp with `MAX(0, ROUND(credit_balance - ?, 3))`. |
| D-04 | money | Production output cost used an unrounded average, losing a millime vs the ledger; total stock value not conserved. | Use the ledger-rounded average for consumed value. |
| D-05 | money | `round3` could round a true half millime down (`1801.944/464 = 3.8835`) because `Number.EPSILON` is below one ulp at money magnitudes. | Relative-epsilon rounding in `money.ts`, `shared/tax.ts`, client formatter and tax route. |
| D-06 | money/stock | `stock_levels.value` re-rounded `qty × cost` each move, so cached value could drift one millime from Σ `stock_moves.total_cost`. | Accumulate the move's rounded total cost. |
| D-07 | money/stock | Refunds restored stock at cost 0, understating inventory value; purchase returns left at the current average instead of the original receipt cost. | Refunded goods return at the original sale move cost; `recordStockMove` supports `useProvidedCost` for AVF. |
| D-08 | tooling | `npm run ops:restore-drill` still inserted legacy `products.stock_quantity` columns and crashed. | Rewritten for the v2 products/skus schema. |
| D-09 | UX/double-submit | `completeSale` had no in-flight guard; two clicks/F12 could create two receipts (two different request ids). | `saleInFlight` ref guard in `PosApp`. |

`docs/testing/DEFECTS.md` has the repro and root cause for each. `docs/testing/MUTATION_LOG.md`
records the mutants and the tests that killed them.

## Phase 6 — concurrency, scale

- E2E 12: two browser contexts sell the last unit; both sales succeed, stock is
  −1 unit, the negative-stock report lists the SKU, receipt numbers differ.
- `scripts/verify-scale.ts` (throwaway DB, never `data/erp.sqlite`):
  **5,000 SKUs / 20,000 sales / 500 refunds / 500 adjustments / 200 purchases**
  - seed 17.1 s, sales 151.2 s (7.56 ms/sale), refunds 4.1 s, adjustments
    2.5 s, purchases 1.3 s
  - S1 failures 0, rebuild differences 0, M1 failures 0
  - `GET /api/catalog-v2/bootstrap` 2.64 s, `GET /api/sync/pull` 2.46 s,
    `GET /api/reports/vat-return` 127 ms, `GET /api/accounting/stock-valuation`
    60 ms.
  These are the first measurements, not thresholds; a future run should compare
  against them.
- Concurrent duplicate sync is covered by P11 and `idempotency.test.ts`;
  atomicity by `atomicity.test.ts` (full-table snapshot).

## Phase 5 — mutation score

- `docs/testing/MUTATION_LOG.md`: **30 / 30 non-equivalent mutants killed**
  (2 mathematically equivalent mutants documented, 0 survived, 0 invalid).
  Survivors from the first pass were closed with new tests:
  computed-half rounding (`money.test.ts`), register cash-out (P01), second
  partial AVF (E03), production non-integer average (E04), `SALE_CREATED` audit
  (`atomicity.test.ts`), and the pre-flush tax-rate change (P11).

## Post-campaign slice — e-invoice prerequisites and sale-side FODEC/timbre (2026-11-26)

Implemented after the main campaign at the owner's request:

- MF control-letter computation and customer/supplier validation; company-form
  warning; structured shop/customer address, public-entity flag and shop RIB;
  sale/avoir snapshots.
- Document-number validator for `FAC/BL/AV/AVF/REC` (≤30, alphanumeric start,
  hyphen/underscore only); receipt device ids capped at 10.
- Sale-side FODEC (one VAT + one FODEC per line, TTC extraction, frozen on
  sale/item/refund/avoir) and sale-side timbre
  (`sale_timbre_mode` NONE/STANDARD/LARGE_SURFACE, default NONE, after TTC,
  outside VAT/RS/refund bases, tender = total_ttc + timbre).
- Offline tax snapshot and POS totals/prints updated; VAT return exposes
  `fodec`; Z summary includes FODEC.
- Legal register: engineering sign-off row added, explicitly not a legal
  opinion; expert-comptable/avocat rows remain pending.

Verification: focused money suites green; full suite **196 files / 1384 tests
passed**; invariants 20×300 green; E2E 39 passed; build and restore drill
green. The legal sign-off limitation is recorded in
`docs/compliance/tn-2026-legal-register.md`.

## Phase 7 — final gate

| Command | Result |
|---|---|
| `npx tsc -b` | exit 0 |
| `npx vitest run` (run 1) | **191 files / 1357 tests passed**, exit 0, 371.6 s |
| `npx vitest run` (run 2) | **191 files / 1357 tests passed**, exit 0, 375.1 s (same counts) |
| `npx vitest run` (run 3, after final client fix) | **191 files / 1357 tests passed**, exit 0, 388.7 s |
| `npx vitest run` (run 4, after final client fix) | **191 files / 1357 tests passed**, exit 0, 382.4 s (same counts) |
| `npm run test:invariants` | **20 seeds × 300 steps, 0 failures**, 84.2 s |
| `npm run test:e2e` | **39 passed × 3 consecutive runs**, exit 0 each, retries 0, 2.5 min per run |
| `npm run build` | exit 0 (main 264.26 kB / 81.25 gzip) |
| `npm run ops:restore-drill` | passed (marker, SKU, supplier, integrity) |
| skip/only/todo scan | no `.skip`/`.only`/`todo`; the two `it.skipIf` TEJ tests run because `/usr/bin/xmllint` exists |

## Slice — stock facturé / stock libre, vente facturée / comptoir, facture différée (2026-11-27)

Frozen plan: `/home/admin/.opencode/plan/jazira-stock-facture-libre-plan.md`.
Implemented phase by phase on the frozen plan; no `data/erp.sqlite` reset and a
pre-change file backup was taken before any live work.

- **Stock origin**: `stock_moves.stock_origin`, `stock_changes.origin`,
  `inventory_adjustments.stock_origin` and `stock_origin_levels`; every ledger
  move updates the total and one origin pool in the same transaction; outbound
  cost uses the pool average. `getSkuOriginStock`/`getSkuOriginLevels`, rebuild
  covers origin too, catalogue/sync expose stock facturé and stock libre.
- **Purchases**: `purchases.has_invoice`; achat sans facture forces no tax
  profile/VAT/FODEC/RS/invoice number, full price is cost, stock libre; purchase
  return/void creates internal `RET-…` (`is_fiscal=0`) with no AVF; with-invoice
  path keeps AVF. VAT return includes only `has_invoice=1` purchases and
  `is_fiscal=1` returns.
- **Sales**: `sale_items.invoice_qty/libre_qty/invoiced_qty/...`; vente facturée
  consumes only stock facturé (online only, `STOCK_FACTURE_INSUFFICIENT`,
  `FACTURE_ONLINE_ONLY` on sync); vente comptoir splits stock libre first with a
  per-line toggle, auto-splits when the preferred pool is short; bundle/
  production facture is guarded (`BUNDLE_ORIGIN_UNSUPPORTED`).
- **Deferred invoice**: `fiscal_invoices`/`items`/`sources`, shared
  `FAC-YYYY-0001` sequence, frozen line math with cumulative remainder, partial
  per ticket, “Client Passager”, 1.000 DT timbre per facture, 25 % public
  retention at ≥ 1.000 DT TTC, admin-only create/cancel, period lock, audit,
  cancellation reopens pending without renumbering, refunds/avoirs link to the
  deferred invoice and reverse only the invoiced share.
- **VAT return A**: ventes facturées + issued deferred invoices + fiscal refunds
  and purchases with invoice; tickets and stock libre excluded.
- **Reports/UI**: pending invoices, stock origin, purchases origin, sales origin,
  margin by origin; back-office purchase badge/toggle, stock pools, opening
  stock, deferred invoice composer/A4 print, pending overview, settings keys.
- **Offline**: local pool mirror, split queue/optimistic update, receipt;
  vente facturée refused offline; server replay keeps `late_offline`.
- **Migration/rollout**: `scripts/ops-migrate-fiscal-origin.ts` (dry-run
  default), `docs/operations/fiscal-origin-pilot.md`, backup/preflight/restore
  drill order.

New tests: `stockOrigin`, `purchaseInvoiceMode`, `purchaseReturnInternal`,
`saleFactureStock`, `saleComptoirSplit`, `fiscalInvoiceMath`, `fiscalInvoice`,
`fiscalInvoiceRefund`, `vatReturnDeferred`, `fiscalReportsOrigin`,
`fiscalOriginPermissions`, `fiscalOriginLock`, `inventoryOpening`,
`offlineStockOrigin`, `FiscalInvoicePrintModal`, E2E 13. Existing VAT/retention
and golden fixtures were updated for the fiscal scope A (FACTURE sales for VAT
assertions; tickets remain outside). No test was skipped or deleted.

### Slice gate (2026-11-27)

| Command | Result |
|---|---|
| `npx tsc -b` | exit 0 |
| `npx vitest run` | **211 files / 1441 tests passed**, exit 0, 0 skipped |
| `npm run test:invariants` | 20 × 300, 0 failures |
| `npm run test:e2e` | 40 passed, retries 0 |
| `npm run build` | exit 0 |
| `npm run ops:restore-drill` | passed |
| `npm run ops:migrate-fiscal-origin` | dry-run + `--apply` passed on a throwaway copy |
| `git diff --check` | exit 0 |
| `.skip`/`.only`/`todo` scan | none |
