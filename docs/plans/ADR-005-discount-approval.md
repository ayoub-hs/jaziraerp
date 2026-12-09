# ADR-005 — Discounts, approvals and employee purchase

**Status:** Proposed (Phase 0); percent UI and employee rules deferred  
**Date:** 2026-12-09  
**Decision owners:** Pricing (E4), POS Core (E5), Security (E0)  
**Related:** [`ADR-002-manager-capabilities.md`](ADR-002-manager-capabilities.md), [`duplicate-audit-2026-12-09.md`](duplicate-audit-2026-12-09.md)

## Context

The POS currently supports an absolute line discount, an absolute line price
override and a global discount amount. It does not expose percent discounts,
price floors, employee purchase or promotion stacking. Money is TND with three
decimals; sale prices are TTC; tax is extracted per line after a pro-rata global
discount allocation and frozen on the sale.

Allowing a percent field and manager approval without a written base/rounding
rule is how historical totals drift and cashiers lose trust.

## Decisions

### D1 — TND is the stored truth; percent is an input helper

- A percent input is converted to a TND amount **before** the sale is built:
  `amount = round3(base_ttc × percent / 100)` using the project money helpers
  (`toMillimes`/`round3`), never raw float arithmetic in a component.
- The converted TND amount is sent to the server and stored; the percent is
  only echoed in the audit/UI for explanation.
- The server recomputes the base from the frozen line/catalogue data. It never
  trusts a client-provided discount amount without validating it against the
  base and cap.

### D2 — Explicit bases

| Discount | Base | Order |
|---|---|---|
| Line discount | line TTC (`unit_price × quantity`) | applied before global |
| Line price override | catalogue unit price | absolute, not a percent |
| Global discount | sum of line TTC after line discounts | allocated pro-rata to lines |
| Employee discount | eligible line TTC after line discount, before global | one employee rule, no stacking |
| Promotion | defined per rule (line/cart), priority + stacking group | server-resolved, frozen |
| Price floor | line TTC/unit price vs cost or configured floor | checked before approval |

Rules:

- A percent discount cannot be stacked on another percent discount for the same
  line. One line discount (amount or percent→amount) + one global discount.
- A global discount is allocated with `allocateDiscount` so the tax breakdown
  remains exact; the remainder goes to the largest line deterministically.
- The sale stores `discount_allocated`, `net_total`, `tax_breakdown_json` per
  line and the global discount on the header. Historical rows are never
  recalculated from current settings.
- The cart shows the TND result, not only the percent.

### D3 — Approval is scope- and entity-bound

- `pos_price_approval_enabled=1`: a CASHIER sale with any line override or
  positive discount requires a `PRICE_OVERRIDE` or `DISCOUNT` grant.
- A MANAGER with `price_override`/`discount` capability may perform the action
  directly; an ADMIN may always.
- The grant entity hash is the `client_request_id`; the grant is burned in the
  sale transaction. A failed sale leaves it unused.
- A grant is short-lived (120 s), single-use and cashier-bound.
- The audit entry records scope, before/after, approver, device, counter and
  register session. `MANUAL_APPROVAL` is visible in the exception view.
- Offline: a cashier cannot invent an approval. The sale queues only if the
  device policy allowed it at checkout; the server records the policy it
  enforced. A manager approval is online unless a future offline-grant design is
  explicitly approved.

### D4 — Price floor is a separate scope

`PRICE_FLOOR` is reserved for a minimum unit price/margin rule. Until the rule
exists, the scope is accepted by `/api/auth/approve` but no endpoint consumes
it. Do not silently treat “below catalogue” as “below cost”.

### D5 — Employee purchase

When enabled (Phase 2/3):

- A cashier profile has an `employee_purchase` flag (or an explicit employee
  customer record).
- The profile defines a maximum percent/amount, excluded products and whether
  the employee price replaces or stacks with a promotion.
- An employee sale is marked on `sales` (marker + employee cashier id), reported
  separately and audited before/after.
- **No self-approval**: the employee cannot approve their own purchase, even if
  they are a MANAGER. An ADMIN or a different MANAGER must approve.
- Returning an employee sale uses the normal refund/avoir path; the employee
  marker is preserved for the report.
- The discount is a TND amount on the line; the tax breakdown follows D1/D2.

### D6 — Promotions are server-authoritative and frozen

A promotion engine (later) resolves priority, stacking group, exclusion and
dates on the server. The sale stores the applied promotion id/version and the
resulting TND amount. A cart preview may call the server; the client never
invents a promotion total. Historical sales are not repriced when a promotion
ends.

## Migration plan

1. Add percent input to the cart and convert to TND in the existing cart state;
   no schema change.
2. Add server validation/caps for the converted amount; reuse the existing
   `discount_amount`/`unit_price` fields.
3. Add reason codes and before/after to the approval audit.
4. Add the employee marker/rule behind a flag; report and return tests.
5. Add price floors and promotions only with their own ADR/tests.

Rollback: percent is a UI/input feature; the stored sale remains a TND amount.
Disabling the flag hides the input; historical sales are untouched.

## Acceptance tests (future)

- 10% of 12.500 DT stores 1.250 DT; 3-decimal rounding is stable across lines.
- Global discount allocation sums exactly to the header discount; tax breakdown
  still reconciles to TTC.
- Cashier override → `APPROVAL_REQUIRED`; manager PIN grant → 201 and audit
  role MANAGER; reused/expired/wrong-entity grant → 403.
- Offline cashier override without a grant → `APPROVAL_OFFLINE`, no queued sale.
- Employee sale: self-approval blocked, limit enforced, discount applied once,
  report and return preserve the marker.
- Promotion end does not change a historical sale's frozen total.
