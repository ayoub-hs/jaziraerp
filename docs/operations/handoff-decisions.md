# Handoff decisions — 2026-11-21

> **Status (2026-11-23):** these remain the agreed product direction. The
> 2026-11-23 audit found that the offline session/close limits, blind-count API,
> invoice/BL snapshots, invoice-year numbering and Z-report tax are not yet
> implemented as the documents describe. See
> `docs/audit-2026-11-23/00_SUMMARY.md` before treating any item as delivered.

These decisions supersede the implementation details in older plan documents.
They apply to the single-install ERP handoff to a third-party shop.

## Stock policy

- Negative stock is **allowed by default**. This is intentional for bulk liquids
  and for offline sales, where the goods have already left the shop.
- A sale that takes a SKU negative must be visibly flagged, and the owner must
  have a negative-stock / inventory-discrepancy report.
- A per-product `BLOCK` policy may be enabled later for shops that want a hard
  register block. Sync of an already-completed offline sale is never rejected
  by that policy; it records the discrepancy instead.
- A global `WHERE stock_quantity >= ?` guard is explicitly **not** the default.

## Late offline sales

- A sale syncing after its register session closed remains attached to that
  session.
- The reconciliation is recorded as an append-only
  `register_session_adjustments` row (sale, amount, reason, timestamp, actor).
- The stored Z figures may be updated for compatibility, but the adjustment
  record is the audit source. The original close event is never deleted.

## Cart durability

- The active cart is persisted as a browser-local draft (small, synchronous to
  restore), separate from manually held carts. It is keyed by POS view and
  register session; a completed sale or a held cart clears it immediately.
- Switching views, refreshing or reopening the app restores the draft for the
  same counter/session; a completed sale clears it.
- Scanner ownership is scoped to the POS view; it must not remain active while
  the back-office is open.

## Client portal

- The portal is a separate narrow frontend + backend + data store, not part of
  the admin SPA. It runs on its own Tailscale-tagged node and never shares the
  ERP SQLite file or process.
- It calls one authenticated, idempotent ingest endpoint on the ERP
  (`POST /api/portal/orders`); it never reaches admin APIs, stock or cash.
- Orders arrive as `NEW`; the portal has retry/ack semantics and a 256-bit
  token that is stored hashed in the ERP and can be rotated or disabled in
  Commandes → Portail. Rotating invalidates the old token immediately.
- The ingest stays available while the register is locked: it creates a `NEW`
  order and touches no stock, cash or register state. The owner processes it
  after unlocking.
- The ERP re-prices every line from its catalog and enforces the zone minimum
  and delivery fee; the portal's displayed price is not authoritative.
- `docs/plans/client-ordering.md` is rewritten to this separate-node topology.

## Sale write path

- There is one sale persistence path. Online and sync are adapters around the
  same core, not two independent `INSERT INTO sales` implementations.
- Online policy: strict OPEN session, catalog-price validation, online
  idempotency.
- Sync policy: honor the cashier-charged price snapshot, allow stale/closed
  sessions, and reconcile late cash explicitly.

## Handoff order

1. Sale-core unification and golden money/tax/offline/refund/Z tests.
2. Active-cart persistence and view-switch safety.
3. Backup/restore drill on the target PC with an off-machine copy.
4. Stock policy and discrepancy reporting.
5. Shared POS state core, then back-office routing/splitting.
6. Portal topology implementation and module-gate review.

Hardware print/drawer/scanner behaviour remains a physical handoff check.
