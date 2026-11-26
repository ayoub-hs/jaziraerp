# PosV2 audit — desktop, mobile and v1 parity

> **Port outcome (2026-11-26):** the gaps below were closed by the SKU-native
> port. See `10_PORT_RESULT.md` for the parity gate and command evidence. The
> historical findings are kept for context.

Date: 2026-11-26  
Scope: `src/components/pos-v2/PosV2.tsx` vs the pre-v2
`DesktopPos` / `MobileRegister` implementation.  
Method: code review, seeded Playwright runs at 1600×900 and 384×725/790,
IndexedDB inspection, and screenshots at
`/tmp/opencode/pos-audit-desktop.png`,
`/tmp/opencode/pos-audit-mobile.png`,
`/tmp/opencode/pos-audit-mobile-cart.png`.

## Verdict

PosV2 is now a **reliable minimal checkout**, not yet a v1-equivalent POS.
The sale path is strong: SKU cart, customer pricing, tax snapshot, idempotent
online submit, offline queue, device receipt, receipt print and reconnect sync.
The remaining gaps are operational: multi-tender, refunds, register close,
pack/UoM sales, held carts, discounts and hardware/scanner integration.

## Fixed during this audit

| Severity | Finding | Evidence before | Fix / evidence after |
|---|---|---|---|
| P0 | Desktop checkout was below the viewport because the cart column stretched to the full product grid. | Cart aside 1412px high; `Encaisser` at y=1409 in a 900px viewport. | Viewport-height shell + independently scrolling product/cart columns. Aside 838.5px; checkout y=836, fully visible. |
| P0 | Mobile checkout was after the whole catalogue. | Cart top y=3496; checkout y=3909; not in viewport. | Bottom total bar opens a cart/payment drawer. Drawer top 202px; checkout y=661 in a 725px viewport. |
| P0 | Mobile header wrapped “Caisse v2”, session, search and catalogue into unreadable columns. | Screenshot showed three-line title and wrapped session. | One-line brand, fluid search, session/catalogue hidden at narrow widths. |
| P0 | Reseller/wholesale customers were charged retail. | `unit_price` was always `sku.retail_price`. | `resolvePrice()` runs on add and customer change; reseller 2.200 retail → 1.530 (−15%) in the e2e check, with a `Revendeur -15%` badge. |
| P0 | A successful online sale did not update the IndexedDB stock/wallet mirror. | `onlineSaleLocalStockRowsChanged: 0`. | `recordCompletedSale()` mirrors stock/wallet/debt. Same check now reports 1 changed row. |
| P0 | Checkout was possible with no open register session. | UI only showed an “Ouvrir la caisse” button; checkout was not gated. | Checkout requires `sessionId`; button disabled and explicit error otherwise. |
| P1 | Cart quantity/remove targets were 28px/14px on mobile. | `plus`/`minus` 28×28; remove 14×32. | 44×44 on mobile, desktop keeps compact 28px controls. |
| P1 | Barcode scanning only filtered the grid; Enter did nothing. | Search input had no key handler. | Enter matches exact code/barcode (or the only result), adds the SKU and clears the search. |
| P1 | No receipt print path from the POS result. | Receipt modal had only “Fermer”. | Added “Imprimer le ticket”, wired to `ReceiptPrintModal` (online sale id or offline temp id). |

## Remaining gaps

### P0 — blocks real shop operation

1. **Multi-tender checkout is incomplete.**
   PosV2 exposes cash, card, wallet and credit only. It cannot record cheque,
   traite, bank transfer, or a structured split-tender. The APIs support these
   fields (`catalogV2SaleService`, `/api/sales`), but the cashier cannot enter
   the required number/bank/due date. v1 had a full tender modal with
   cheque/traite/transfer/card/split tabs.
2. **Pack/UoM selection is absent.**
   `V2Sku.uoms` is loaded but never used. Every line is sold in the base UoM.
   Cartons, 5L/20L packs and UoM price overrides from v1 cannot be sold.
3. **No refund/avoir flow.**
   v1 had F5 `RefundModal`. PosV2 has no refund entry point; refunds are only
   possible from the back-office/API.
4. **No register close, blind count, Z report, cash-in/out or drawer open.**
   PosV2 can open a session (always `opening_cash: 0`, no counter choice) but
   cannot close it or count the drawer. The back-office sessions tab is
   read-only history; there is no cashier close screen.
5. **No cashier attribution.**
   Sales are submitted with the ADMIN/cashier bearer but no `cashier_id`;
   `catalogV2SaleService` writes `cashier_id: null` and a fallback name. v1 had
   cashier switch/PIN and attributed every sale/refund.
6. **Opening cash cannot be entered.**
   `openSession()` hardcodes `opening_cash: 0`; the blind count is only as good
   as the opening float.

### P1 — major workflow/velocity regressions vs v1

- No hold/resume carts, no cart draft persistence across reload or view switch.
- No line discount, global discount, price override or approval prompt.
- Customer picker is a native `<select>` over every customer; no search,
  quick-create or recent customers.
- No scanner/camera/beep, no hardware status, no cash-drawer kick.
- No keyboard shortcuts (v1: F1 search, F2 quick add, F3 lookup, F4 customer,
  F5 refund, F11 detailed checkout, F12 fast cash, `/` search).
- No container loans or delivery lines.
- No categories, product images or low-stock/negative-stock warnings in the cart.
- No offline review UI: pending/review counters are shown, but retry/void are
  not exposed to the cashier/admin.
- No session/cashier switching from the POS.
- No quick add/free item, school bundle, price lookup or quick copy.

### P2 — ergonomics/accessibility

- Picker, receipt and cart drawer lack `role="dialog"`, `aria-modal` and a
  focus trap; only `AuthCredentialsModal` and shared print modals have this.
- Receipt/picker close buttons are icon-only (receipt now has an aria-label;
  picker still relies on visible X).
- Errors/notices are visual only; no `aria-live` announcements.
- Some labels are 10–11px; v1 deliberately used `text-pos-*` tokens.
- No clear-cart confirmation/undo (v1 had an undo toast).
- Desktop remove target is still very small (~14px wide).

## v1 → v2 feature matrix

| Area | v1 Desktop/Mobile | v2 | Status |
|---|---|---|---|
| SKU search/filter | Search, categories, images, barcode scan | Search + exact Enter barcode | Partial |
| Cart quantity/price | Editable qty/price/discount, packs | +/- qty, fixed price, no packs/discount | Partial |
| Customer pricing | Retail/wholesale/reseller | Retail/wholesale/reseller resolved | Fixed |
| Tenders | Cash/card/cheque/traite/transfer/split/wallet/credit | Cash/card/wallet/credit only | Partial |
| Receipt | Print/reprint, hardware | Current receipt + print modal | Partial |
| Refunds | Full/partial UI | None | Missing |
| Hold carts | Hold/resume persisted | None | Missing |
| Register | Open/close, blind count, Z, cash in/out | Open only (opening cash 0) | Partial |
| Offline | Queue, tax snapshot, review | Queue, tax snapshot, review counters only | Partial |
| Tax | Frozen breakdown | Frozen snapshot + print | Good |
| Mobile layout | Dedicated tabs + cart drawer | Bottom cart/payment drawer, responsive header | Improved |
| Hardware | Scanner/camera/drawer/printer | Print modal only | Missing |
| Cashier | Switch/PIN/attribution | Bearer session only, no attribution | Missing |

## Verification

```text
Playwright (seeded DB, built server)
→ 15/15 tests passed
→ desktop 1600×900, mobile 384×725 and 384×790
→ /tmp/opencode/e2e-audit-3003b.log

Metrics after fixes
→ desktop checkout y=836, bottom=884, viewport=900
→ mobile drawer checkout y=661, viewport=725
→ mobile qty/remove targets 44×44
→ online sale local stock rows changed: 1
→ reseller cart: 1.530 DT (wholesale 1.800 −15%)
```

## Recommended order

1. **P0 operational parity**: tender modal (cheque/traite/transfer/split),
   UoM/pack picker, refund entry, session close/blind count/cash movements,
   opening cash/counter, cashier identity.
2. **P1 speed**: hold/draft carts, discounts/price override, customer search,
   scanner/camera, keyboard shortcuts.
3. **P2 polish**: dialog accessibility, aria-live, undo clear, negative-stock
   warnings, hardware status.
