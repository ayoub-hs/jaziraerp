# ADR-006 — Cash rounding

**Status:** Implemented default-off 2026-12-09; owner sign-off required before
enabling on a real counter. Default `NONE`.  
**Date:** 2026-12-09  
**Decision owners:** Fiscal (E10), Payments/Register (E6), owner/accountant  
**Related:** [`ADR-005-discount-approval.md`](ADR-005-discount-approval.md), [`../compliance/tn-2026-legal-register.md`](../compliance/tn-2026-legal-register.md)

## Owner decisions (2026-12-09)

| Question | Decision |
|---|---|
| Rounding mode | `NONE` by default; when enabled, **NEAREST_50** (nearest 0.050 DT) |
| What is rounded | The **cash change only**; sale total, VAT, timbre, card, credit, cheque, traite and transfer stay exact |
| Receipt / Z display | **No visible rounding line**; `cash_rounding_amount` is stored internally for audit/refunds and the Z cash reflects the actual rounded change |
| Refund | Reverse the original cash rounding; never create a new rounding gain |
| Activation gate | **Owner sign-off only**; accountant review is advisory, not blocking |

The no-visible-line choice is the owner’s risk acceptance: the receipt shows the
sale total and the rounded change, and the internal `cash_rounding_amount`
explains the difference for audit/refunds. Accounting must not invent a
customer-facing line.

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
| `NEAREST_100` | Round the cash **change** to the nearest 0.100 DT | ±0.050 DT on the change | Small drawer gain/loss; no visible line |
| `NEAREST_50` | Round the cash change to the nearest 0.050 DT | ±0.025 DT | Smaller effect |
| `UP_100` | Always round the cash change up to 0.100 DT | 0…0.099 DT customer gain | Most customer-visible; needs strong disclosure |

## Proposed decision

1. **Default `NONE`.** No behaviour change for existing installs.
2. A new setting `cash_rounding_mode` (`NONE | NEAREST_100 | NEAREST_50 | UP_100`)
   is ADMIN-only, server-resolved and returned by `/api/capabilities`/settings.
   The owner’s enablement choice is **NEAREST_50**; the setting stays `NONE`
   until the written sign-off.
3. Rounding applies **only to the cash change**, never to the sale total, tax,
   timbre, credit, card, cheque, traite or transfer. `cash_paid` remains the
   exact amount applied to the sale; `change_given` is the rounded change.
4. The sale stores `cash_rounding_amount` separately
   (`rounded_change - exact_change`) for audit and refunds. It is **not printed**
   on the receipt and not shown as a separate Z line; the Z cash reflects the
   actual change paid.
5. A card/cash split rounds only the cash change; the remaining tenders stay
   exact. A sale with no cash change (exact cash, card, credit) is unaffected.
6. Refunds reverse the original cash rounding proportionally. A refund cannot
   round in the customer’s favour beyond the original cash paid/change.
7. The Z report’s expected cash uses the rounded change; the drawer
   reconciliation includes the effect even though no line is printed.
8. No historical sale is recalculated. The setting applies to new sales only.

## Implementation status

The code is merged with `cash_rounding_mode=NONE` as the default: the setting,
`roundCashChange`, sale/refund columns, Z/expected-cash reconciliation, offline
mode freeze/audit and the settings selector exist. No production value changes
until the owner sets `NEAREST_50` after signing. The sale/refund path is covered
by `server/routes/cashRounding.test.ts`, `server/utils/payments.test.ts` and
`tests/cashRounding.test.ts`.

## Why the default stays NONE

The owner selected “default NONE until signed” and “owner sign-off only”. The
legal register has no signed row for cash rounding, and the no-visible-line
choice makes the internal amount the only explanation for a drawer difference.
Do not flip the setting on the live install before that signature.

## Acceptance tests (when approved)

- `NONE` keeps the current exact total and change.
- `NEAREST_50` on a 12.537 DT sale with 12.600 DT cash stores the exact
  `cash_paid=12.537`, rounded `change_given=0.050`, and
  `cash_rounding_amount=-0.013`; tax/HT/TVA are unchanged.
- A split card+cash sale rounds only the cash change.
- A full refund returns the net cash the shop received and reverses
  `cash_rounding_amount`; a partial refund allocates it proportionally.
- Z expected cash and variance reconcile with the rounded change, with no
  printed line.
- A locked period still rejects a new round; sync replay freezes the mode used
  by the device and audits a mismatch.
- Reports/legal archive expose the internal rounding total without recomputing
  history.

## Migration/rollout

Additive column + setting, no table rebuild. Preflight on a copy, restore drill,
then a one-counter pilot with the owner’s written sign-off. Kill switch is
`cash_rounding_mode=NONE`. Do not enable on the live database before the owner
signs the register row.
