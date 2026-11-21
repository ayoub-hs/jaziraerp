# Module gate matrix

**Contract:** modules gate features, never legal obligations. Core capabilities
are always available and must never be listed in `enabled_modules`.

## Core — never gated

Auth/sessions, settings, backups, products/catalog, inventory/stock, sales,
refunds/credit notes, customers, suppliers/purchases/returns, register/cash,
sync, hardware, tax configuration, fiscal periods, legal exports, legal archive,
cashiers and the `/api/reports/*` read surfaces.

## Optional modules

| Module | Server routes | Gate |
|---|---|---|
| `manufacturing` | `/api/materials`, `/api/formulations`, `/api/production`, `/api/containers` | writes only; historical reads stay available |
| `commercial_paper` | `/api/commercial-paper` | writes only; portfolio reads stay available |
| `management_reporting` | `/api/accounting` | writes only; cash-flow/valuation reads stay available |
| `tej_withholding` | `/api/withholding` | writes only; compliance-locked when `withholding_agent=1` |
| `online_ordering` | `/api/orders`, `/api/delivery-zones`, `/api/portal` | writes only; historical orders/zones stay readable |

## Read-only UI for disabled modules

Disabling a `WRITES` module hides its write actions, not its history:

- `tej_withholding`, `commercial_paper` and `online_ordering` keep their
  back-office tab for ADMIN/authorized users with a “consultation seule”
  banner; create/edit/cancel/convert actions are hidden, print/download stays.
- `manufacturing` and `management_reporting` expose **Archives Modules**
  (materials, production batches, expenses) when either module is disabled.
- The API still returns `200` for historical reads; writes remain `403 MODULE_DISABLED`.

## Core data paths that may write optional tables

The contract is **gate surfaces, not data paths**. Core sales, purchases,
inventory, refunds, supplier payments and offline sync must keep working when a
business module is switched off. They may therefore write rows owned by an
optional module:

| Core path | Optional table it may write | Why it stays core |
|---|---|---|
| Sales / sync cheque or traite tender | `commercial_paper` | The payment tender is part of the sale, not portfolio management. |
| Purchases / supplier debt payments | `commercial_paper` | The issued instrument is part of the supplier payment. |
| Purchases / purchase returns / inventory adjustments | `raw_materials` stock and price history | Inventory and supplier documents are core legal/data paths. |
| Product family / packaging / container links | `formulations`, `product_packaging_items`, `container_types` | Product identity and packaging remain readable when manufacturing is off. |
| Sales / sync / order conversion container loans | `container_transactions`, `customer_container_loans` | The movement happened as part of a core sale/delivery. |

These writes are intentional and are **not** a module-enablement bypass. If a
future requirement changes to “module off means no new rows,” every row above
needs an explicit guard and a migration/backfill decision.

## UI-only modules

| Module | Effect |
|---|---|
| `bookshop` | POS copy/print services, ISBN/bookshop catalogue surfaces |
| `reseller` | Wholesale pricing, reseller discounts and B2B surfaces |

These modules intentionally have no API gate. Disabling them must not make
existing data unreadable.

## Presets

`STORE`, `BOOKSHOP`, `MANUFACTURING`, `RESELLER` and `ALL` are defined in
`shared/modules.ts`. A preset is only a starting point; the saved
`enabled_modules` list is the runtime source of truth. The first-run wizard or
settings panel writes it explicitly. Missing/invalid settings fail closed to
core-only server access, while the client shows the shipped set only until the
first explicit configuration.

`server/middleware/moduleGateAudit.test.ts` verifies that every shipped non-UI
module has a gate and that every declared gate path is actually mounted with
`requireModule`.
