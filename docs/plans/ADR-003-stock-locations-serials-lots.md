# ADR-003 — Stock locations, serials, lots and reservations

**Status:** Partially implemented (2026-12-09/10: location types/API + Emplacements panel + transfers, lots API + FEFO sale capture + purchase lot entry + expiry/recall report, serial registry + purchase receipt + sale/refund capture + registry dialog, SKU tracking editor); reservations pending  
**Date:** 2026-12-09  
**Decision owners:** Inventory (E3), Platform (E14)  
**Related:** [`capability-matrix-2026-12-09.md`](capability-matrix-2026-12-09.md), [`duplicate-audit-2026-12-09.md`](duplicate-audit-2026-12-09.md)

## Context

`stock_locations`, `lots`, `stock_moves`, `stock_levels` and
`stock_origin_levels` already exist. At the handover baseline only `loc-main`
was used, stock-move callers omitted `lotId`, and no endpoint created a lot or
location; serials and reservations did not exist. The handover program needs
vans, pop-ups, markets, FEFO, IMEI/warranty and BOPIS/ATP without creating
parallel stock tables.

The hard invariant remains:

```text
stock_levels(sku, location, lot) = Σ stock_origin_levels(sku, location, lot, origin)
```

and outbound cost is the pool average, updated in the same transaction.

## Decisions

### D1 — Reuse `stock_locations`; add types, not a second table

Extend the type CHECK from `STORE | WAREHOUSE | SHELF | PRODUCTION` to include
`VAN`, `POP_UP`, `MARKET`. SQLite requires a tested table rebuild; it is a
Phase 2/P4 migration with a backup and a restore drill.

Rules:

- `loc-main` remains the default and the only location used until the UI and
  transfer flow ship.
- A location has a type and an optional parent; no per-location price list in
  this ADR.
- Register counters are not stock locations. `register_sessions.counter_name`
  stays a label.
- Stock cost stays per origin pool; a location-specific cost policy is a later
  ADR. Until then, the existing pool average applies across locations.
- POS catalogue totals must state whether they sum all locations or only the
  selling location. Today they sum all locations while `getSkuStock` checks
  `loc-main`; this mismatch must be fixed before a second location is activated.

### D2 — Serials are per-unit records, not stock quantities

Add:

```text
serials(id, sku_id, serial_number, status, warranty_until, sold_sale_id,
        sold_at, notes, created_at, updated_at)
  UNIQUE(sku_id, serial_number)
  status IN (IN_STOCK, RESERVED, SOLD, RETURNED, IN_REPAIR, SCRAPPED)

serial_movements(id, serial_id, at, action, sale_id, refund_id,
                 repair_id, actor_id, metadata_json)
```

Rules:

- A serial belongs to exactly one SKU; it does not create stock. The SKU's
  `stock_moves` quantity already counts the unit.
- Capture points: purchase receipt, stock adjustment in, sale, refund, repair,
  scrap. A sale of a serialized SKU must select one serial per unit; the server
  rejects a missing/duplicate/not-in-stock serial.
- Serial status transitions are append-only history rows; the current status is
  a cache on `serials`.
- Warranty/activation is a date + sale link, not a second sale.
- Serial capture is enabled by `pos.serials`; a business without serials never
  sees the field. The flag is not authorization.

### D3 — Lots use the existing table and add FEFO, not a new ledger

Reuse `lots` (`sku_id`, `lot_code`, `expiry_date`, `status`) and
`stock_moves.lot_id`.

Rules:

- `track_lots=1` requires a real lot at every in/out move; the existing
  `LOT_REQUIRED` guard stays.
- Phase 2 adds lot creation on purchase receipt and lot selection on sale
  (FEFO default when `pos.lots_expiry` is on).
- FEFO order: `expiry_date ASC NULLS LAST, created_at ASC`.
- Expired lots are blocked for sale when the flag is on; a recall report lists
  lot, SKU, remaining qty, sales and customers.
- Untracked SKUs keep one synthetic default lot; do not expose it in the UI.
- A lot is scoped to a SKU, not to a product family.

### D4 — Reservations are a separate table; ATP is derived

Add:

```text
stock_reservations(id, sku_id, location_id, lot_id, qty_base,
                   source_type, source_id, status, expires_at, created_at)
  status IN (ACTIVE, CONSUMED, RELEASED, EXPIRED)
```

`ATP = on_hand - Σ ACTIVE reservations` for the requested location/origin.
Reservation does **not** write `stock_moves`; it only affects availability.
Consumption happens in the same transaction as the sale/order conversion.
Expiry is a scheduled cleanup, not a stock write.

Initial sources: quote/order deposit, held cart (optional), BOPIS pick, van load.
Reservations are not a second order model and not a second stock balance.

### D5 — Bundles and production keep the origin rules

- VIRTUAL bundle → `bundle_items`, deduct components at sale.
- ASSEMBLED/manufactured → `boms` + production output stock.
- Facture/split-mode sales reject bundles/production as today
  (`BUNDLE_ORIGIN_UNSUPPORTED`); do not add mixed-origin handling silently.
- A SKU must not have both a bundle recipe and an active BOM; enforce this in
  Phase 2 before serial/lot work.

## Migration plan

1. **Phase 0 (now):** documentation only; no table change. Add a test that
   `stock_levels = Σ stock_origin_levels` remains true after the role migration
   (existing invariant suite covers this).
2. **Locations:** rebuild the `stock_locations` CHECK, seed no new location,
   keep `loc-main`. Run `ops:preflight`, a restore drill and the invariant
   harness before enabling a second location.
3. **Lots:** add lot creation/selection endpoints and UI, then a backfill that
   turns synthetic defaults into explicit lots only for SKUs that need it. No
   historical move is rewritten.
4. **Serials:** create the tables additively, then enable capture per profile.
   Existing sales remain valid without serials; a serialized SKU cannot be sold
   without one.
5. **Reservations:** create the table additively, wire one source (BOPIS or
   quote) behind a flag, prove ATP and expiry, then add the rest.
6. Every step: backup + dry-run + row counts + `stock_levels = Σ origin` check +
   restore drill. Never run a stock rewrite on the live DB without the
   production runbook.

## Consequences

- No parallel stock tables; the movement ledger stays the only source of truth.
- A second location is safe only after the catalogue total/location mismatch is
  fixed.
- Serials/lots add UI and validation but do not change money/tax.
- Reservations make ATP explicit and prevent BOPIS/venue oversell.
- Until the migrations land, `track_lots=1` remains effectively unusable and
  serials are absent; the capability matrix keeps them **PARTIAL/MISSING**.

## Acceptance tests (future)

- Location rebuild preserves `stock_moves`, `stock_levels`, origin pools and
  foreign keys; `loc-main` rows unchanged.
- Serialized sale: one serial per unit, duplicate/not-in-stock rejected, refund
  returns the serial to `RETURNED`, warranty link preserved.
- FEFO picks the earliest expiry, blocks expired lots, recall report reconciles.
- Reservation: ATP drops without a stock move; consume/release/expire leaves
  `stock_levels` unchanged; a sale cannot oversell reserved stock when the
  source requires it.
- Invariant harness still passes with variants/lots/serials enabled.
