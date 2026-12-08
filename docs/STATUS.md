# Project status — single source of truth

| Field | Value |
|---|---|
| Last updated | 2026-12-08 |
| Branch | `inventory-v2` |
| Code HEAD | `4b01679` |
| Origin | `origin/inventory-v2`; run `git status -sb` for sync |

> This is the only file to update for current status. Dated reports and gate
> records are history; they are indexed in [`docs/README.md`](README.md).

## Local commits not pushed

Run `git log --oneline origin/inventory-v2..HEAD` for the exact list.

## Verification (last full run at `a4bf811`)

| Check | Result |
|---|---|
| `npx vitest run` | **1,666 passed / 5 failed / 1,671** at `a4bf811`; failures in `tests/seed.test.ts` (2), `server/routes/readiness.test.ts` (2), `SecurityTab.test.tsx` (1) |
| `npm run test:e2e` | **45 passed** in the latest affected batch; **17 passed** after `4b01679`; full E2E not rerun after the latest commits |
| `npm run test:invariants` | last recorded **20 seeds × 300 steps**, 0 failures; not rerun after the latest commits |
| `npm run build` | exit 0 at `4b01679`; live serves `index-DCpDh7QF.js` |
| `npm run test:5k:measure` | last recorded cold **628 / 1,191 ms**, warm **473 / 868 ms** (desktop / 4× CPU), search 53 ms, DOM 100; not rerun after the latest commits |

> **2026-12-08 handover:** the five failures above are known and predate the
> platform program. Re-run the full suite before Phase 1; do not call a gate
> green until they are triaged. The detailed baseline and next steps are in
> [`plans/pos-platform-handover-2026-12-08.md`](plans/pos-platform-handover-2026-12-08.md).

The full test run used throwaway `/tmp` databases; the live `data/erp.sqlite`
was not opened during verification and was reset to a fresh v2 database afterwards
(see Product model).

## Gates

| Gate | State |
|---|---|
| Gate 1 | **Approved with two owner waivers** (2026-11-28) |
| Gate 2 | **Not signed**; implementation in progress |
| Legal register | **Unsigned**; no row is `VERIFIED` |
| Legal signatories | Expert-comptable, avocat fiscaliste and owner are **pending** |

## Product model

- **One installation = one business / one legal entity** (one MF, one tax
  regime).
- `business_preset` (`STORE`, `BOOKSHOP`, `MANUFACTURING`, `RESELLER`, `ALL`)
  and `enabled_modules` configure that business’s operational parameters.
- This is **not multi-tenancy**: there is no `business_id` or shared control
  plane. See [`docs/plans/multi-business-notes.md`](plans/multi-business-notes.md).
- The live database was **reset to a fresh v2 schema on 2026-12-03** and then
  seeded with the realistic demo dataset (`npm run seed:realistic`): 54
  products / 56 SKUs (44 simple sellable, 3 size variants of the variable
  “Savon Liquide Mains” and 9 raw materials), 8 customers, 3 suppliers, 1
  purchase, 4 client orders, 6 delivery zones, 4 container types and 11,461
  stock units split **2,264.5 stock libre / 9,196.5 stock facturé**. Auth is
  configured and
  `fiscal_origin_mode=ENABLED`. The pre-seed fresh DB is preserved at
  `backups/pre-demo-seed-2026-12-03.sqlite`; the previous v2 test database is
  at `backups/preflight-2026-12-03_11-05-47.sqlite`. Opening stock entered
  manually must use `NO_INVOICE` when there is no supplier invoice. Tickets
  consume stock libre first; factures consume only stock facturé.

## Open items

- `bookshop` is `COMPLETE` for its current scope: service price settings,
  optional quantity tiers and the POS service sale workflow are implemented.
  Its reclassification into a preset (rather than a module) remains a later
  product task.
- Gate 2: accountant sign-off on the D4/D5 matrix and FODEC rules; physical
  hardware verification; Arabic/RTL decision; installer/EULA/first CI;
  one-counter pilot.
- `npm run test:sqlite:durability` has only been run in the sandbox, not on the
  real counter machine.
- Legal/tax values remain `DRAFT`/`OPEN` until the named signatories sign the
  register.
- The capability and pilot decisions are recorded in
  [`ADR-001-capabilities-and-pilot.md`](plans/ADR-001-capabilities-and-pilot.md).
  Arabic/RTL is deferred for the pilot; the bookshop is the pilot trade.
- The next POS platform program (MANAGER role, profiles/vertical packs,
  variant/serial/lot inventory, orders/B2B/mobile, UX gates) is planned in
  [`plans/pos-platform-handover-2026-12-08.md`](plans/pos-platform-handover-2026-12-08.md);
  it is **not implemented** and must start with Phase 0 (capability audit + ADRs).

## Canonical documents

| Topic | Document |
|---|---|
| Documentation index | [`docs/README.md`](README.md) |
| Legal register | [`docs/compliance/tn-2026-legal-register.md`](compliance/tn-2026-legal-register.md) |
| Accountant questionnaire | [`docs/compliance/accountant-questionnaire.md`](compliance/accountant-questionnaire.md) |
| Gate 2 detail | [`docs/testing/gate2-status-2026-11-28.md`](testing/gate2-status-2026-11-28.md) |
| Performance budgets | [`docs/testing/performance-budgets.md`](testing/performance-budgets.md) |
| Production runbook | [`docs/operations/production-runbook.md`](operations/production-runbook.md) |
| Fiscal lock matrix | [`docs/operations/fiscal-lock-matrix.md`](operations/fiscal-lock-matrix.md) |
| Module gate matrix | [`docs/operations/module-gate-matrix.md`](operations/module-gate-matrix.md) |
| CSV article import | [`docs/operations/csv-article-import.md`](operations/csv-article-import.md) |
| Capability & pilot decisions | [`docs/plans/ADR-001-capabilities-and-pilot.md`](plans/ADR-001-capabilities-and-pilot.md) |
| POS platform handover | [`docs/plans/pos-platform-handover-2026-12-08.md`](plans/pos-platform-handover-2026-12-08.md) |
