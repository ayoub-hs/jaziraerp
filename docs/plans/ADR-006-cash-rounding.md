# ADR-006 — Cash rounding

**Status:** Proposed; default `NONE` until owner/accountant sign-off  
**Date:** 2026-12-09  
**Decision owners:** Fiscal (E10), Payments/Register (E6), owner/accountant  
**Related:** [`ADR-005-discount-approval.md`](ADR-005-discount-approval.md), [`../compliance/tn-2026-legal-register.md`](../compliance/tn-2026-legal-register.md)

## Context

Prices and tax are stored in TND with three decimals. Cash payments in practice
may not have a 1-millime coin, so a shop can need a cash rounding rule. The
current POS collects the exact `amount_to_collect` and records any difference as
change; there is no rounding line and no enforced rule.

Rounding affects money, receipts, the Z drawer, refunds and the legal totals.
It must not be introduced from a UI preference without a written policy and a
fiscal sign-off.

## Options

| Mode | Rule | Cash effect | Risk |
|---|---|---|---|
| `NONE` (default) | Collect exact millimes | Exact drawer | Requires enough small change; no legal change |
| `NEAREST_100` | Round the cash amount to the nearest 0.100 DT | ±0.050 DT | Needs a visible rounding line and accounting treatment |
| `NEAREST_50` | Round the cash amount to the nearest 0.050 DT | ±0.025 DT | Smaller effect; still needs a line |
| `UP_100` | Always round cash up to 0.100 DT | 0…0.099 DT customer cost | Most customer-visible; needs strong disclosure |

## Proposed decision

1. **Default `NONE`.** No behaviour change for existing installs.
2. A new setting `cash_rounding_mode` (`NONE | NEAREST_100 | NEAREST_50 | UP_100`)
   is ADMIN-only, server-resolved and returned by `/api/capabilities`/settings.
3. Rounding applies **only to the cash tender**, never to the sale total, tax,
   timbre, credit, card, cheque, traite or transfer.
4. The sale stores `cash_rounding_amount` separately and the receipt prints a
   line such as `Arrondi espèces +0.020 DT`. The fiscal total remains the exact
   TND total; the rounding line is a tender adjustment, not a price change.
5. A card/cash split rounds only the cash portion; the remaining tenders stay
   exact.
6. Refunds reverse the original cash rounding proportionally and never create a
   new rounding gain. A refund cannot round in the customer’s favour beyond the
   original cash paid.
7. The Z report shows the rounding total separately and the drawer reconciliation
   includes it. It is never hidden in the expected cash.
8. No historical sale is recalculated. The setting applies to new sales only.

## Why not implement now

The legal register has no signed row for cash rounding. The accountant must
confirm the treatment (rounding account vs. revenue, receipt mention, refund
handling) before a single production sale changes. A default-off setting is safe,
but writing the money path now would be an unverified fiscal behaviour.

## Acceptance tests (when approved)

- `NONE` keeps the current exact total and no rounding line.
- `NEAREST_100` on a 12.537 DT cash sale stores 12.500 or 12.600 according to the
  rule, with `cash_rounding_amount` and a printed line; tax/HT/TVA are unchanged.
- A split card+cash sale rounds only the cash leg.
- A refund reverses the original rounding and cannot exceed the cash tendered.
- Z expected cash and variance reconcile with the rounding line.
- A locked period still rejects a new round; sync replay freezes the mode used
  by the device and audits a mismatch.
- Reports/legal archive expose the rounding total without recomputing history.

## Migration/rollout

Additive column + setting, no table rebuild. Preflight on a copy, restore drill,
then a one-counter pilot with a printed policy notice. Kill switch is
`cash_rounding_mode=NONE`. Do not enable on the live database before the legal
register row is signed.
