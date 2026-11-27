# Multi-business refactor — discussion notes (handoff)

> **Status:** notes from a scoping discussion, 2026-11-16. Nothing here is approved
> or implemented. The next session should confirm the model before writing code.

## Context

The ERP was built for one company (detergent manufacturing/retail). Friends want it
for their own businesses. Their model of use:

- **everyone runs their own local install**;
- **one source code**, no forks;
- each install selects the business type / modules it needs.

So this is **not** multi-tenancy. No `business_id`, no control plane, no shared server.

## Options that were considered

| Option | Verdict |
| --- | --- |
| A. One install per business, configured by presets/modules | **Recommended** — matches how they actually want to use it |
| B. One deployment, one SQLite file per business | Viable if hosting is centralised later; ~2–4 weeks |
| C. One database, rows tagged by `business_id` | Not recommended: touches every query, unique constraint, FK, report and backup |
| D. Several branches/activities inside one business | Separate axis; not addressed by presets |

## Preset vs modules

Recommended role split — **both**:

- **Business preset** (`STORE`, `MANUFACTURING`, `BOOKSHOP`, `RESELLER`, `RESTAURANT`, `ALL`)
  = onboarding bundle + QA matrix. Stored as `business_preset` for provenance/defaults.
- **`enabled_modules`** = runtime source of truth, freely toggled afterwards.

Preset-only fails because real shops blur (a bookshop selling school bags). Modules-only
fails because 8 booleans is 256 combinations and a poor first run.

Existing code: `src/services/modules.ts`, `ShopSettingsPanel` (presets + toggles),
`isModuleEnabled` used by the backoffice and POS. No server-side gating today.

## Gating: gate surfaces, never data paths

Core, never gated: auth, settings, backups, products/catalog, customers, sales, refunds,
register, debt/wallet, sync, cashiers, hardware. **`inventory` is the catalog/stock and
must not be disableable.**

Optional, worth a server guard (4 router groups):

| Module | Gate |
| --- | --- |
| `manufacturing` | `/api/materials`, `/api/formulations`, `/api/production` |
| `commercial_paper` | paper writes/print/lifecycle (not the cheque/traite tender in sales, not refunds, not sync, not historical GETs) |
| `tej_withholding` | certificate create/update/export |
| `treasury` | undefined today — see below |

Semantics that need fixing first:

- **`treasury`** describes register/X/Z, which are core. The optional part is accounting
  (expenses, cash-flow, valuation). Rename to `accounting` or make it core.
- **`bookshop`** has no routes; it is POS copy/print presets. Gate the UI only.
- **`reseller`** mixes wholesale pricing (data), bundles, and orders/delivery. Delivery is
  not reseller-only; do not gate `/api/orders` behind it.
- **`restaurant`** currently unlocks nothing real (no tables/kitchen). Either implement or
  remove it from the presets.

Data-path rule: disabling a module must not break reading or syncing existing data
(cheque sales, refunds, offline queue, production history).

## Open questions for the next session

1. Confirm A and the "presets onboard, modules run" split.
2. Hosting stays per-install permanently, or is central hosting (B) plausible later?
3. Are all customers in Tunisia? TND/19 %/TEJ are hard-coded today.
4. Does any customer need multiple branches/warehouses?
5. Is `restaurant` in scope or removed?

## Repo state at handoff

- `master` in sync with `origin/master`, clean tree, HEAD `01d8f11`.
- **123 test files / 1 020 tests green**; `npx tsc -b` exit 0.
- Audit docs and behavior contract: `docs/audit-2026-11-15/` (see `90_VERIFICATION.md`).
- Relevant prior knowledge: branding is still hard-coded in **35** non-test references;
  backups are single-path; auth is per-install (`install_salt` in `settings`).

## Suggested first prompt for the new session

> Read AGENTS.md and docs/plans/multi-business-notes.md. Confirm the multi-business model
> and the preset/module contract with me, then propose a step-by-step plan. Do not code yet.
