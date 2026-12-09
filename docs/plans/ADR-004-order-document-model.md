# ADR-004 — Order and document model

**Status:** Proposed (Phase 0); implementation deferred to Phase 3  
**Date:** 2026-12-09  
**Decision owners:** Orders (E8), Fiscal (E10)  
**Related:** [`duplicate-audit-2026-12-09.md`](duplicate-audit-2026-12-09.md), [`capability-matrix-2026-12-09.md`](capability-matrix-2026-12-09.md)

## Context

`client_orders` is a delivery-order table: contact/address/zone, totalling,
`NEW → CONFIRMED → PREPARING → OUT_FOR_DELIVERY → DELIVERED | CANCELLED`, and a
single `sale_id`. `sales` is the commercial/fiscal truth. `fiscal_invoices`
holds deferred invoices. The portal writes `client_orders` and must keep its
contract stable.

The program needs quotes, deposits, layaway, pre-orders, BOPIS, partial
delivery, RMA and van orders. Creating a second order table would duplicate the
portal, conversion, pricing and delivery logic.

## Decision

### D1 — One order document: extend `client_orders`

Add typed columns (additive, no rewrite):

- `order_type`: `ORDER | QUOTE | LAYAWAY | PRE_ORDER | BOPIS | VAN_ORDER`
  (default `ORDER`).
- `deposit_amount`, `balance_due`, `deposit_paid_at`, `expires_at`,
  `converted_sale_id` (or reuse `sale_id` read-only; see D4).
- `fulfillment_mode`: `DELIVERY | PICKUP | CURBSIDE | SHIP_FROM_STORE`.
- `price_list_id`/`pricing_snapshot_json` when price lists land (ADR-005).
- `reservation_id` when ATP lands (ADR-003).

`client_order_items` remains one row per SKU/UoM/price with the frozen price
snapshot. It already supports partial `delivered_quantity`.

The portal request shape does not change. New fields are optional and default
to today's delivery order.

### D2 — One state machine per type, not one status list for everything

A quote and a delivery order do not share every state. Define a small transition
table (or a `shared/orderStateMachine.ts` pure map):

```text
ORDER:    NEW → CONFIRMED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
          NEW/CONFIRMED → CANCELLED
QUOTE:    DRAFT → SENT → ACCEPTED → CONVERTED | EXPIRED | CANCELLED
LAYAWAY:  NEW → DEPOSIT_PAID → READY → PICKED_UP | CANCELLED
PRE_ORDER:NEW → CONFIRMED → READY → PICKED_UP | CANCELLED
BOPIS:    NEW → CONFIRMED → PICKING → READY → PICKED_UP | CANCELLED
VAN:      NEW → LOADED → DELIVERED | RETURNED
```

The server rejects an invalid transition with `INVALID_ORDER_TRANSITION`; the
client renders only the actions the state allows. No status is inferred from a
sale.

### D3 — Money and fiscal issuance

- The order header is a **quote snapshot**: subtotal, delivery, total and the
  frozen line prices.
- A deposit is a payment against the order, not a sale. It is recorded with a
  `customer_payments`/`customer_wallet_transactions` entry and an audit row;
  it never issues a FAC.
- A sale is created only when goods are handed over (or delivered), through the
  same `createSale` engine as the POS. Order conversion passes the frozen line
  prices and customer snapshots, exactly as today.
- A FAC/BL is issued only at the legal issuance point (print/issue), never on
  quote creation. A cancelled/expired quote never produces a fiscal document.
- A deposit applied to a sale is a tender allocation, not a second sale.
- Refunds/returns still go through `refunds`/`credit_notes`; an RMA is a
  service workflow linked to the original sale, not a parallel refund ledger.

This is subject to the accountant/legal register sign-off for deposits and
proformas; until then, the deposit flag stays off.

### D4 — Delivery legs own the sale link

`client_order_deliveries` already exists for partial delivery. Make it the
owner of per-leg `sale_id` and `delivery_note_id`. The legacy
`client_orders.sale_id` becomes a read-only convenience for single-leg orders
and is not written by new multi-leg conversions. `delivery_notes` remains the
only owner of `BL-…` numbers and cancellation state; an order leg references the
row, never copies the number.

### D5 — BOPIS, van and RMA are order types, not new tables

- BOPIS: order type + reservation + pick/pack fields; handoff creates the sale.
- Van: order type + location (van) + route/visit reference; van load is a stock
  transfer to the `VAN` location.
- RMA: linked to the original sale line and serial (if any); the refund/avoir
  path remains the money path. Repair status is a service record, not an order.

### D6 — Client orders stay the portal contract

`POST /api/portal/orders` keeps its current request/response, idempotency key and
token auth. The portal never sees internal deposit/RMA fields unless an explicit
versioned contract adds them. The adapter lives on the ERP side.

## Migration plan

1. Add columns with defaults; no existing row changes meaning.
2. Backfill `order_type='ORDER'` and `fulfillment_mode='DELIVERY'`.
3. Add the state-machine map and validate transitions server-side; keep the old
   statuses readable.
4. Migrate single-leg `sale_id` reads to `client_order_deliveries`; write both
   for one release, then stop writing the legacy column.
5. Enable quote/deposit only after the fiscal ADR is signed; BOPIS only after
   reservations (ADR-003); van only after the `VAN` location type.
6. Preflight + restore drill + portal contract tests before enabling.

Rollback: new columns are additive and nullable; the old status flow remains
readable. A quote/deposit feature flag is the kill switch.

## Consequences

- One order model, one conversion engine, one portal contract.
- Quotes/deposits do not create fake sales or fiscal numbers.
- Multi-leg delivery becomes first-class; the legacy single `sale_id` is
  deprecated.
- Reports must distinguish order type and deposit liability from revenue.
- Until the fiscal sign-off, quotes/deposits remain **MISSING** in the matrix.

## Acceptance tests (future)

- Portal create → confirm → partial delivery → second delivery → delivered;
  two sales linked to the order, one BL per leg.
- Quote expires/converts; no FAC before conversion; deposit ledger reconciles.
- Invalid transition returns 409 and writes no row.
- BOPIS reservation/consume/handoff; cancellation releases the reservation.
- Van load/transfer/sale keeps `stock_levels = Σ origin` and location balances.
- RMA refund goes through `refunds`/`credit_notes`, not a second money path.
