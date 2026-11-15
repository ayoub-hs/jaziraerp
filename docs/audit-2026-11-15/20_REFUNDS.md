# 20 — Phase 2: Money out (refunds)

**Date:** 2026-11-15
**Scope:** `processRefund`, `previewRefund`, `computeRefundCapacities`, `calculateRefundItems`, `/api/sales/:id/refund`, `/api/refunds/*`.
**Method:** two probe scripts against isolated databases (`probe-refunds.mts`, `probe-refunds2.mts`; outputs `refunds-out.json`, `refunds2-out.json`). Production data untouched.
**Baseline:** 117 files / 971 tests green before probing.

---

## 1. What holds

| # | Invariant | Evidence |
| --- | --- | --- |
| 1 | Refund quantity cannot exceed the unrefunded quantity | 3 requested on a 2-unit line → **400** `Max available: 2` |
| 2 | Fractional refund rejected on integer-quantity lines | `0.5` on a piece item → **400**; allowed on a 1.5 L line (`0.5` then `1.0` refunded exactly 15.000) |
| 3 | Delivery-fee line is never refundable | explicit guard in `calculateRefundItems` and `processRefund` |
| 4 | Full refund cannot leave an open debt ticket | `FULLY_REFUNDED` + remaining debt → **400** with the required reduction |
| 5 | Remaining debt cannot exceed the value of retained goods | checked before the transaction |
| 6 | Credit reduction targets only the ticket of that sale, never more than its balance | paid ticket → **400**; partial refund left debt 10.000 against 10.000 retained goods |
| 7 | Cash refund requires an open register session and an unambiguous one | closed session → **400**; two open sessions without `session_id` → **400** |
| 8 | Wallet refund requires a customer account | walk-in → **400** with a clear message |
| 9 | Payout must equal the refunded item total, to the millime | mixed tender 20 with 10 cash → **400** |
| 10 | Global discount allocated pro-rata across partial refunds, remainder on the last unit | 3 × 3.333 with 1.000 discount → refunds 3.000 + 2.999 + 3.000 = **8.999** = sale total, status `FULLY_REFUNDED` |
| 11 | Stock restored exactly (pack multiplier, service, quick-add) | 2 packs of 6 sold (stock −12), 1 pack refunded → **+6**; service refund → **+0**; free sale refund → 0.000, status `FULLY_REFUNDED` |
| 12 | Sale status transitions | `PARTIALLY_REFUNDED` → `FULLY_REFUNDED`; second full refund → **400** `already fully refunded` |
| 13 | Idempotency | replay returns the same refund id, one row; claims released on validation failure |
| 14 | Concurrent refunds serialise | 10 parallel refunds of 1 unit on a 2-unit line → **2 × 201**, 8 × 400, `quantity_refunded = 2` |
| 15 | Credit reduction appears in the customer statement ledger | `customers.ts:392-400` selects `refunds.credit_reduced` as a `REFUND_CREDIT` entry |

The refund math, guards and ledger integration are careful. One structural gap prevents whole tender types from being refunded at all.

---

## 2. Findings

### R-01 `[High]`
`server/routes/sales.ts:510-515` (`computeRefundCapacities`) | Refund capacity is built from `cash_paid + wallet_paid + debt paid after the sale` only. `check_paid`, `card_paid`, `traite_paid` and `transfer_paid` are ignored, and `max_cash` is capped at `cash_paid`. A sale paid by any other tender therefore has **zero refund capacity**, so no payout split can satisfy `totalPayout === totalRefunded` | Cheque 20.000 → refund **400** "total ventilé (0.000) ≠ 20.000". Same for card, virement and traite (traite test had a customer account, still 0). Mixed 10 cash + 10 cheque: full cash refund → **400** (cap 10); 10 cash alone → **400** (payout ≠ 20); auto-allocation for a walk-in → cash 10, short by 10 | Extend the capacity basis to every tender that actually paid (`check/card/traite/transfer`) and decide how each is paid back (see §3). Then `actual_paid` stops being "cash actually in the drawer" and becomes "value received", with `max_cash` kept as the drawer constraint only.

**Impact:** a customer who paid by card or cheque cannot be refunded through the system — a routine counter operation. The only workaround is an off-system cash payout, which leaves no refund row and no stock restoration. Spec (`docs/erp-spec.md:121`) says refunds "reverse stock and payment" without restricting tender.

**Corollary (same root cause):** walk-in sales with a mixed cash + non-cash tender cannot be refunded at all, because the remainder would have to go to wallet, which requires a customer.

### R-02 `[Medium]`
`server/routes/sales.ts:715` | The refund `date` is taken from the body and stored unvalidated, exactly like the sale date was before S-02 | Probe: refunds dated `2099-12-31` and `not-a-date` → **201**, stored verbatim | Validate the timestamp and keep it within the same window as the sale date (session window / ±1 h).

**Impact:** `accounting/cash-flow` filters `refunds` by `date` (`accounting.ts:232-236`), so a forged refund date moves cash-out into another period. Refund reports join by `sale_id`, so only period-based views are affected.

### R-03 `[Low]`
`server/routes/sales.ts:710` | `refund_method` is destructured into `reqRefundMethod` and never read; payout is driven only by the explicit amounts (or the suggested allocation) | `grep reqRefundMethod` → single assignment, no reads; `src/components/shared/RefundModal.tsx` still sends a derived method for display | Either remove the field from the API or derive and persist it (`refunds` has no `refund_method` column; the GET endpoint synthesises one).

### R-04 `[Low]`
`server/routes/sales.ts:514-572` + `schema.sql` (`commercial_paper`) | A sale's cheque/traite creates a `commercial_paper` row at `EN_PORTEFEUILLE`; refunds never touch it. Today this is masked by R-01 (those sales cannot be refunded), but any fix for R-01 must also decide the instrument lifecycle: cancel the paper, or record a partial return | When allowing a refund on a paper-backed sale, set `commercial_paper.status = 'ANNULE'` (full refund) or add a credited amount (partial refund), inside the same transaction.

### R-05 `[Info — policy check]`
`server/routes/sales.ts:515` | `max_wallet` equals total refundable money, so a cash-paid sale can be refunded entirely as store credit (probe 15: 20.000 cash sale → 20.000 wallet credit, cash drawer untouched) | Works as coded; `max_wallet` is not limited to `wallet_paid` | Confirm this is intended ("store credit instead of cash"). If not, cap wallet payout at what was actually paid by wallet.

---

## 3. Decision required before fixing R-01

How should a refund be paid for each tender? The system has no "reverse to card" or "reverse to instrument" today.

1. **Cash out for any tender** (simplest): capacity = total value received; cash payout allowed up to the refund total; the drawer records the outflow, which is the real-world truth. Cheque/traite papers are cancelled (R-04).
2. **Same instrument only** (card/cheque reversal): needs a new payout field, external reconciliation, and a UI flow; the server can only record intent.
3. **Cash for cash, wallet/store credit for everything else** (requires a customer account): keeps the drawer untouched but cannot serve walk-in card/cheque refunds.

Recommendation: **option 1 plus R-04** — it matches how a counter actually works, keeps every refund recorded, and the cash-flow report already treats `cash_refunded` as money out of the drawer.

---

## 4. Deferred

- **Debt/wallet allocation correctness under partial payments** → Phase 4 (the refund side only touches the ticket of the sale, which is correct).
- **Offline refunds** — `sync/flush` does not appear to implement refund actions; confirm in Phase 6.
- **Register reconciliation of refunds** — Phase 3 (cash refunds are already subtracted by `registerService.ts:36-44` using `refunds.session_id`; verify by session, including multi-session days).
- **`sales.status != 'CANCELLED'` dead filters** — map observation #17, no effect here.

---

## 5. Limits

- Single-process, synchronous SQLite: concurrency results reflect one server instance.
- No browser run; the refund modal's behaviour was inspected in code and via its existing test, not by clicking.
- Hardware disabled (`HARDWARE_DISABLED=1`); receipt printing of refunds not exercised.
