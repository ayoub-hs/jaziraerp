# PosV2 → v1 SKU port — result and parity gate

Date: 2026-11-26  
Plan: `docs/plans/pos-v1-sku-port.md`  
Parity source: `docs/audit-2026-11-26-pos/00_SUMMARY.md`

## Verdict

The prototype POS has been replaced by the SKU-native port. `/` renders one
shell (`PosV2` → `PosApp`) with the mature v1 workflows on the v2
Products → SKUs / UoM / stock-ledger backend. Online sales use `POST /api/sales`;
offline sales use `POST /api/sync/flush`; the client only previews totals, while
server code remains authoritative for VAT, totals, change, receipts, stock,
wallet and debt.

No legacy `ProductFamily|PackSize|product_id|/api/products` symbol remains in
POS support code:

```text
$ rg "ProductFamily|PackSize|product_id|/api/products" src/components/pos-v2 src/utils src/services
(no matches)
```

## Gate evidence

| Gate | Result |
|---|---|
| 1 Foundations | `posCart` (UoM conversion, retail/wholesale/reseller pricing, line/global discounts, split validation, change) and `posCatalog` (grouping, category, barcode→UoM) are pure and unit-tested. |
| 2 Desktop shell | Independent product scroll and fixed cart/checkout pane; Playwright asserts the checkout is inside the 1600×900 viewport. |
| 3 Tender/checkout | Cash, card, cheque, traite, transfer, wallet, credit and split tender; refs/banks/due dates; price override, line/global discount and ADMIN approval; receipt/invoice/BL after sale. |
| 4 Register/session | Counter + opening cash, cashier PIN/device token, cash in/out, drawer kick, blind count, variance and Z data. |
| 5 Offline/hardware | UoM/tax snapshot queue, base-unit local stock, idempotent replay, retry/void review, negative-stock warning, keyboard-wedge/camera scanner, printer/drawer status. |
| 6 Secondary | Refund/avoir, hold/resume, active draft across reload, quick add, customer search/create, wallet/debt, credit limit, container loan, delivery line, undo clear, price lookup. |
| 7 Mobile | 384×725 and 384×790: compact header, bottom nav/total bar, cart/payment drawer, no horizontal scroll, 44px controls, checkout in viewport, camera/manual fallback. |
| 8 Cutover | One POS at `/`; no `VITE_POS_SHELL`; prototype markup removed. |

## Commands run

```text
npx vitest run                 → 185 files, 1295 tests passed
npm run test:e2e               → 36 tests passed (desktop 1600×900 + mobile 384×725/790)
npx tsc -b                     → no errors
npm run build                  → built successfully
npm run test:invariants        → 5 seeds × 120 steps, 0 failures
```

Playwright specifications that carry the POS gate:

- `e2e/03-pos-checkout-mixed-tenders.spec.ts`: cash, reseller pricing, pack
  barcode/UoM, fixed checkout pane.
- `e2e/05-mobile-ergonomics-responsive.spec.ts`: both mobile viewports, nav,
  drawer, 44px targets, checkout reachability, tools.
- `e2e/06-held-carts-and-customer-debt.spec.ts`: offline UoM queue + frozen tax
  + sync, wallet sale.
- `e2e/08-pos-tenders-and-approval.spec.ts`: card/cheque/traite/transfer/split/
  credit, line+global discounts, `APPROVAL_REQUIRED` retry, F12 fast cash,
  cashier attribution.
- `e2e/09-pos-refund-hold-register.spec.ts`: refund/avoir, hold/resume, draft
  reload, quick add/delivery/undo, customer create/container toggle, blind
  register close with 130.000 DT expected and 0 variance, camera fallback,
  lookup and hardware panels.

## Residual risks / unverified

- Physical printer, cash drawer, USB/Bluetooth scanner and camera hardware were
  exercised through their real service entry points and UI, but not against
  physical devices in this environment.
- Offline close writes the official Z after replay, by design; the UI shows the
  counted amount and defers expected/variance until the server reconciles.
- Price/discount approval re-authenticates the operator as ADMIN for the sale;
  switch back from the Caissier panel if the till must return to a CASHIER.
- Camera decoding depends on the browser `BarcodeDetector`; the manual code
  field is the tested fallback.
- The legal register and the open hardening items in `AGENTS.md` are unchanged;
  this port does not claim legal compliance.
