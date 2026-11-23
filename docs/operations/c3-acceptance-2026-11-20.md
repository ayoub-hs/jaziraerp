# C3 acceptance — modular product hardening

> **Historical acceptance, not a production go-live sign-off (2026-11-23).**
> The current status and stop-ship list are in
> `docs/audit-2026-11-23/00_SUMMARY.md`. Modular hardening is not evidence that
> the auth default, blind-count or offline limits are closed.

**Date:** 2026-11-20

## Per-install preset/module model

- `shared/modules.ts` is the single source of truth for shipped modules, planned
  modules, presets, UI-only modules and route gates.
- `enabled_modules=[]` is a real **core-only** configuration. Missing/invalid
  settings fail closed server-side; the client uses the shipped set only until
  the first explicit configuration.
- Presets are canonical and limited to shipped modules; `ALL` equals the shipped
  set.
- `bookshop` and `reseller` are explicitly UI-only and must not have API gates.
- Disabling a module keeps historical reads available for `WRITES` modules.
- Settings panel now respects an empty module list, reverts failed writes, and
  persists the active preset (or empty when custom).

## Route audit

`docs/operations/module-gate-matrix.md` records the full route matrix.
`server/middleware/moduleGateAudit.test.ts` verifies:

- every shipped non-UI module has a gate;
- UI-only modules have no gate;
- every declared gate path is actually mounted with `requireModule`;
- presets round-trip through `presetForModules`.

Legal obligations (reports, fiscal periods, tax, credit notes, legal archive,
withholding reads) remain outside module gates.

## Business-neutral branding

- Added `shared/branding.ts` with `DEFAULT_SHOP_NAME = 'Mon Entreprise'`,
  `APP_NAME = 'ERP & POS'` and `shopInitial()`.
- New installs no longer seed or fall back to an Al Jazira name.
- Header and Backoffice brand now follow the configured shop name and update
  when shop info is loaded.
- Print headers/footers, preparation slips, labels, customer/supplier statements,
  commercial-paper defaults, checkout payee names, server fallbacks, OpenAPI
  title, HTML title, PWA manifest and TEJ draft comment are business-neutral.
- Internal storage/cache keys are retained to avoid wiping existing installs'
  local data; they are not user-visible branding.

## Verification

- `npm test`: 148 files / 1,168 tests passed.
- `npx tsc -b`: clean.
- `npm run build`: successful.
- Browser smoke: header displays the configured shop name (`Société Al Jazira
  SHSP` on the current install), not a hardcoded brand.
