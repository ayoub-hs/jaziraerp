# ADR-001 — Capability registry and pilot decisions

**Status:** Accepted for the pilot; owner may override before B1 closes.  
**Date:** 2026-11-30  
**Scope:** One installation, one business, one legal entity. No multi-tenancy.

## Context

The ERP is one deployable app on one SQLite database. The current module model
gates route groups and some UI surfaces, but core routes still write module data
when the module is off, and several operational toggles are enforced only in the
client. The frontend also exposes every capability at once, which makes initial
configuration and employee training harder than it needs to be.

We will use a server-authoritative **capability registry**. The API resolves
capabilities from settings and refuses disabled writes. The client renders the
resolved snapshot; it never decides authorization from a hidden UI alone.

Modules remain useful as UI organisation and onboarding templates. They are not
a second runtime source of truth, and no code slices or table renames are part
of this pilot.

## Decisions

### D1 — The registry is server-authoritative

Each capability declares its key, labels, type/default, dependencies, conflicts,
navigation and POS surfaces, settings panel, history sources, presets, roles and
enforcement points. `GET /api/capabilities` returns the resolved snapshot.
Historical reads stay available when a capability is off.

### D2 — Arabic/RTL is deferred for the pilot

Labels stay structured (`fr`, optional `ar`) so Arabic can be added later. No
RTL layout or translated content is part of the pilot. This is a product
decision, not a code limitation.

### D3 — The pilot trade is the bookshop

Use the library/bookshop pilot if a real pilot customer is available. Its main
gap is copy/print price tiers and a POS service workflow; service SKUs already
sell in the core POS. If the library is not available, fall back to a simple
retail/boutique pilot, not wholesale or grocery.

### D4 — Instruments off means no new cheque, traite or virement

When `instruments` is disabled, new cheque, traite and virement tenders are
rejected at sale, purchase and sync entry points. Existing commercial paper,
debt tickets, receipts and print layouts remain readable. Historical documents
are never repriced or deleted.

### D5 — Reseller off falls back to wholesale pricing

Retail and wholesale pricing, `customers.type=WHOLESALE`, debt, credit and
wallet remain core and always available. `reseller.enabled` only gates the
RESELLER customer type and the negotiated `reseller_discount_percent`.

When `reseller.enabled` is off:

- `POST /api/customers` with `type=RESELLER` returns `422 RESELLER_DISABLED`.
- Updating a customer **to** `RESELLER` returns `422 RESELLER_DISABLED`.
- Existing RESELLER records, debt tickets, wallet and history are untouched.
- New sales price RESELLER customers at the plain WHOLESALE tier and ignore the
  stored discount. `resolvePrice` receives an explicit `resellerEnabled` policy;
  `shared/pricing.ts` never reads the database.
- The stored discount remains in the database. Re-enabling reseller restores it
  for new sales; historical sales are not recalculated.
- Editing an existing RESELLER customer with the type unchanged is allowed.
  Changing the type away from RESELLER is allowed and clears the discount.
  Changing the discount while reseller is off is rejected.
- The disable warning shows how many RESELLER customers exist and explains that
  their new sales will fall back to WHOLESALE.
- `RESELLER_PORTAL` orders remain governed by `online_ordering`, not by
  `reseller.enabled`.

### D6 — Pilot import is CSV-only

The pilot imports articles, customers, suppliers and opening stock from CSV.
Excel and a full import UI can follow after the pilot. Imports must support a
dry-run, row-level errors and an atomic apply.

## Consequences

- Disabling instruments or reseller is a real behaviour change, not a cosmetic
  UI toggle. Existing historical data remains readable.
- The old `enabled_modules` value is migrated to capability keys; it remains a
  read-only legacy input for one release.
- The pilot does not include quotes/devis, order deposits, Arabic/RTL, scale/PLU,
  van stock, serials, job orders, promotions or loyalty.
- No module slices, table prefixes or core-to-module foreign-key moves are part
  of the pilot. If the app is ever split, the capability registry provides the
  ownership map for that later migration.

## Acceptance tests

- `resolvePrice`: RETAIL and WHOLESALE are unchanged by the reseller flag; a
  RESELLER customer uses the discount only when enabled, otherwise WHOLESALE.
- Customer API: create RESELLER off → 422; update type to RESELLER off → 422;
  edit existing RESELLER without changing type → 200 and discount preserved;
  change RESELLER to WHOLESALE → 200 and discount cleared.
- Sale, sync and order-conversion paths use the same pricing policy as the POS
  cart.
- Instruments off rejects new cheque/traite/virement at sale, purchase and sync;
  historical paper remains readable and printable.
- Disabling a capability leaves its history readable and its count warning
  accurate.
- `DELETE /api/containers/types/:id` deletes an unreferenced type and
  soft-deletes a type referenced by a SKU, without a 500.

## Out of scope for this pilot

Copy tiers are in scope; quotes/devis, customer order deposits, Arabic/RTL,
scale/PLU, FEFO, promotions/loyalty, van stock/transfers, serials, job orders,
vehicle fitment, queues and e-invoicing are after the pilot.
