# Module gate matrix

**Contract:** modules gate features, never legal obligations. Core capabilities
are always available and must never be listed in `enabled_modules`.

The executable contract lives in:

- `shared/modules.ts` — module metadata, server route ownership, non-tab
  surfaces, history sources and presets.
- `shared/backofficeTabs.ts` — every back-office tab, its owning module, its
  disabled behavior and its role/session/capability gate.
- `server/middleware/moduleGuard.ts` — enforces `MODULE_GATES` on the server.
- `server/middleware/moduleGateAudit.test.ts` — fails when an `/api` mount,
  module route or history source is unclassified.
- `tests/modules.registry.test.ts` — fails when a module, tab or surface is
  declared inconsistently.

## Core — never gated

Auth/sessions, settings, backups, products/catalog, inventory/stock, sales,
refunds/credit notes, customers, suppliers/purchases/returns, register/cash,
sync, hardware, tax configuration, fiscal periods, legal exports, legal archive,
cashiers and the `/api/reports/*` read surfaces.

## Optional modules

| Module | Server routes | Gate | Back-office tabs | When disabled |
|---|---|---|---|---|
| `manufacturing` | `/api/production` | writes only | `MATERIALS`, `PRODUCTION` | tabs hidden; historical reads and **Archives Modules** stay available |
| `containers` | `/api/containers` | writes only | `CONTAINERS` | tab stays as **consultation seule**; types, loans and movement history stay readable |
| `commercial_paper` | `/api/commercial-paper` | writes only | `COMMERCIAL_PAPER` | tab stays as **consultation seule**; portfolio reads and printing stay available |
| `management_reporting` | `/api/accounting` | writes only | `ACCOUNTING` | tab hidden; expenses/archives stay available through **Archives Modules** |
| `tej_withholding` | `/api/withholding` | writes only | `WITHHOLDING` | tab stays as **consultation seule**; compliance-locked when `withholding_agent=1` |
| `online_ordering` | `/api/orders`, `/api/delivery-zones`, `/api/portal` | writes only | `ORDERS` | tab stays as **consultation seule**; historical orders/zones stay readable |

`WRITES` means every mutating method (`POST`, `PUT`, `PATCH`, `DELETE`) returns
`403 MODULE_DISABLED` when the module is off; reads stay available.

## Non-tab surfaces

Declared in `MODULE_DEFINITIONS[].surfaces` and checked with
`isModuleSurfaceActive(surfaceId)`:

| Surface id | Module | Location | When disabled |
|---|---|---|---|
| `bookshop.service-prices` | `bookshop` | Settings → Ventes & tarifs | hidden |
| `bookshop.pos-services` | `bookshop` | POS → Services | hidden |
| `reseller.customer-enrollment` | `reseller` | Clients → Nouveau client | hidden |
| `reseller.existing-pricing` | `reseller` | POS | preserved (existing records and stored discount; new sales use wholesale when off) |
| `commercial_paper.sale-tender` | `commercial_paper` | POS → checkout | hidden; new cheque/traite/virement rejected, historical paper stays readable |
| `tej_withholding.purchase-certificate` | `tej_withholding` | Purchases → detail/create | hidden |
| `online_ordering.delivery-zones` | `online_ordering` | Settings → Livraison | read-only prompt to enable the module |

Counter delivery (`pos_delivery_enabled` in Settings → Ventes & tarifs) is a core
POS checkout option. The `online_ordering` module owns online orders and
delivery zones, not the counter delivery toggle. `createSale` rejects a manual
counter delivery-fee line while the toggle is off; order conversion and offline
sync may carry a completed order/sale delivery fee.

Raw-material creation (`stock_role = RAW_MATERIAL`) requires the manufacturing
capability. Existing raw materials remain readable and usable by purchasing,
stock and reports when manufacturing is off; only new raw-material models are
rejected (`MANUFACTURING_DISABLED`).

Container loans on a sale require the containers capability. Existing container
types, loans, transactions and print/history remain readable when it is off;
the POS hides the Consignes entry and the loan checkbox, and the server rejects
a new `loan_container` line with `CONTAINERS_DISABLED`.

## Capability API

The UI reads capabilities from the server, not from a local guess:

- `GET /api/capabilities` — resolved snapshot for the current session plus the
  definition labels. Requires a session.
- `GET /api/capabilities/usage` — record counts before disabling a capability.
  ADMIN only.
- `GET /api/capabilities/health` — configuration checks (`ok`, `warn`,
  `blocking`) for identity, sale tax profile, payments, printer, cashier and
  backup. ADMIN only.

The resolver maps legacy module ids to the capabilities used by the API/POS
(`manufacturing`, `containers`, `reseller`, `instruments`, `finance`,
`tej_withholding`, `online_ordering`, `services.copy_tiers`) and reads
`pos_delivery_enabled` / `pos_price_approval_enabled` for the POS feature
snapshot.

## Read-only UI for disabled modules

Disabling a `WRITES` module hides its write actions, not its history:

- `tej_withholding`, `commercial_paper`, `containers` and `online_ordering` keep
  their back-office tab for ADMIN/authorized users with a “consultation seule”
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
| Sales / sync cheque or traite tender | `commercial_paper` | When instruments is enabled, the payment tender is part of the sale; when off, new instruments are rejected. |
| Purchases / supplier debt payments | `commercial_paper` | When instruments is enabled, the issued instrument is part of the supplier payment; when off, new instruments are rejected. |
| Purchases / purchase returns / inventory adjustments | raw-material SKU stock and price history | Inventory and supplier documents are core legal/data paths. |
| Product family / packaging / container links | `boms`, `bom_lines`, `product_packaging_items`, `container_types` | Product identity and packaging remain readable when manufacturing is off. |
| Sales / sync / order conversion container loans | `container_transactions`, `customer_container_loans` | The movement happened as part of a core sale/delivery. |

These writes are intentional and are **not** a module-enablement bypass. If a
future requirement changes to “module off means no new rows,” every row above
needs an explicit guard and a migration/backfill decision.

## UI-only modules

| Module | Effect | Coverage |
|---|---|---|
| `bookshop` | Service price settings (`service_price_*`), optional quantity tiers and the POS services sale workflow. | Complete |
| `reseller` | New RESELLER customer enrollment and the reseller tier surfaces. Existing records and the stored discount remain; when off, new sales price RESELLER customers at the wholesale tier until re-enabled. | Complete |

These modules intentionally have no API gate. Disabling them must not make
existing data unreadable.

## Presets

`STORE`, `BOOKSHOP`, `MANUFACTURING`, `RESELLER` and `ALL` are defined in
`shared/modules.ts`. A preset is only a starting point; the saved
`enabled_modules` list is the runtime source of truth. The first-run wizard or
settings panel writes it explicitly. Missing/invalid settings fail closed to
core-only server access, while the client shows the shipped set only until the
first explicit configuration.

## Adding or changing a module-owned feature

1. Decide whether the feature is **core** or owned by an optional module. When
   in doubt, keep it core and document why.
2. Server route: add the prefix to `MODULE_DEFINITIONS[module].routes`, mount it
   with `requireModule(module)`, and keep historical reads available. The audit
   test fails if an `/api` mount is unclassified.
3. Back-office tab: add or update its entry in `BACKOFFICE_TAB_DEFINITIONS`
   (`module`, `whenModuleDisabled`, role/session/capability). `BackofficeNav` and
   `Backoffice` derive visibility from it.
4. Non-tab action: add a surface to `MODULE_DEFINITIONS[module].surfaces` and use
   `isModuleSurfaceActive('module.surface-id')` instead of an ad-hoc
   `isModuleEnabled` check.
5. History: add the count sources to `MODULE_DEFINITIONS[module].history` so the
   disable warning is real, or state that the module owns no history.
6. Tests: run `tests/modules.registry.test.ts`,
   `server/middleware/moduleGateAudit.test.ts`,
   `server/middleware/moduleGuard.test.ts` and
   `src/components/backoffice/Backoffice.moduleGating.test.tsx`.
7. Docs: update this matrix and the “Verified gotchas” note in `AGENTS.md` when
   the contract changes.
