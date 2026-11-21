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
| `online_ordering` | `/api/orders`, `/api/delivery-zones` | writes only; historical orders/zones stay readable |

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
