# Verification campaign — final report

Date: 2026-11-26
Branch: `inventory-v2` (commit `c47dcbe` + working-tree changes)

> **Post-campaign update (2026-11-26):** MF control-letter validation,
> structured address/RIB, document-number guard and sale-side FODEC/timbre
> were added afterwards at the owner's request. Final counts for that slice:
> **196 files / 1384 tests**, invariants 20×300, E2E 39, build/restore green.
> See `docs/compliance/tn-fiscal-source-check-2026-11-26.md` and the
> engineering sign-off in `tn-2026-legal-register.md`. The original campaign
> numbers below are preserved as the historical gate.
>
> **Current verification (2026-11-30, `d84eb6e`):** **243 files / 1,571
> tests**, E2E **61/61**, invariants 20×300, build with 78 precompressed
> siblings. This report remains the 2026-11-26 campaign record; see
> `docs/testing/gate2-status-2026-11-28.md` and
> `docs/testing/performance-budgets.md` for the current state.

## Changed

- Oracle: `tests/oracle/money.ts`, `tests/verification/oracle.selftest.test.ts`
  (28 tests), extended goldens `tests/golden/inventory-v2-extended.json` +
  `tests/verification/extendedGolden.test.ts` (5 tests).
- Invariants: `tests/verification/invariants/harness.ts` (20 operation
  families, S1–S9/M1–M9/N1/I1/AU1), `short.test.ts`, `atomicity.test.ts`;
  `tests/invariants.ts` now runs 20 seeds × 300 steps by default.
- Scenarios: `tests/verification/scenarios/pos.scenarios.test.ts` (13) and
  `erp.scenarios.test.ts` (13) covering P01–P13 and E01–E13.
- E2E: `e2e/10-cashier-day-money.spec.ts`,
  `e2e/11-checkout-idempotency.spec.ts`,
  `e2e/12-two-counters-last-unit.spec.ts`; `09` draft-reload wait fixed.
- Scale: `scripts/verify-scale.ts` (5,000 SKUs / 20,000 sales).
- Docs: `docs/testing/{COVERAGE_MAP,TRACEABILITY,PROGRESS,DEFECTS,MUTATION_LOG,CHANGELOG}.md`
  and a short note in `AGENTS.md`.

## Money/stock fixes (see `DEFECTS.md` for repro and diff reasoning)

| ID | Fix |
|---|---|
| D-01 | virtual bundle sale/refund moves components |
| D-02 | `SALE_CREATED` / `PURCHASE_CREATED` audit rows |
| D-03 | full supplier credit applies without a negative CHECK |
| D-04 | production output value = consumed ledger value |
| D-05 | relative-epsilon half-millime rounding |
| D-06 | stock cache accumulates the move's rounded total cost |
| D-07 | refunds restore original cost; AVF uses original receipt cost |
| D-08 | restore drill migrated to v2 |
| D-09 | single in-flight checkout guard |
| D-10 | draft save/restore race |

## Verified this session

| Command | Result |
|---|---|
| `npx tsc -b` | exit 0 |
| `npx vitest run` (two runs) | **191 files / 1357 tests passed**, exit 0 both, identical counts; 0 skipped |
| `npx vitest run` (two more after the final client fix) | **191 files / 1357 tests passed**, exit 0 both; 0 skipped |
| `npm run test:invariants` | **20 seeds × 300 steps, 0 failures**, 84.2 s |
| `npm run test:e2e` | **39 passed × 3 consecutive runs**, exit 0 each, retries 0 |
| `npm run build` | exit 0 |
| `npm run ops:restore-drill` | passed |
| Mutation check | **30/30 non-equivalent mutants killed**, 2 documented equivalents |
| Scale run | 5,000 SKUs / 20,000 sales; S1, S9, M1 all green |

Oracle self-test: 28/28. Scenario suites: 13 POS + 13 ERP green.
No new dependency was added. No golden was regenerated to make a test pass;
the extended golden is a new hand-computed file.

## Defects

All ten defects have a regression test and a fix. D-01 to D-10 are closed in
this working tree; none is marked expected-failure.

## Open / unverified (owner decisions and manual work)

- Legal/tax compliance is out of scope; the legal register is unsigned. The
  tests prove the implemented rules, not legal correctness.
- Two partial refunds' VAT split can differ from one full refund by 0.001 DT
  while the refunded total is exact; changing the basis needs the accountant.
- A multi-unit production output can still round its unit cost; conservation
  is exact for a one-unit output. A residual-allocation policy is an owner
  decision.
- Physical printer, cash drawer, USB/Bluetooth scanner, camera decoding and a
  release-signed Android build need manual verification.
- `ops:preflight` was not run against the live DB in this campaign.
- The first GitHub CI run is still pending.

## Traceability

- AGENTS.md: 52 bullets — 49 PROVEN, 2 OUT-OF-SCOPE (legal register, greenfield
  policy), 1 PARTIAL (`ops:preflight` not run).
- 2026-11-23 fix log: every row has a named test except the CI workflow row
  (first GitHub run pending).

## Post-campaign slice — fiscal origin and deferred invoice (2026-11-27)

The frozen plan `/home/admin/.opencode/plan/jazira-stock-facture-libre-plan.md`
was implemented after the 2026-11-27 fiscal verification. A pre-change backup of
`data/erp.sqlite` was written under `backups/`; the live database was not reset
or reseeded. The fresh v2 database remains unconfigured for first-run security.

- Stock facturé / stock libre origin pools, achats avec/sans facture, internal
  `RET` returns, optional opening stock, origin-aware reports and catalogue.
- Vente facturée (stock facturé only, online only), vente comptoir split, the
  deferred/partial invoice with “Client Passager”, 1 DT timbre, 25 % public
  retention at ≥ 1.000 DT, cancellation/avoir linkage, A4 print, legal archive.
- VAT return scope A: purchases with invoice + ventes facturées + deferred
  invoices, minus fiscal refunds; tickets and stock libre excluded.
- Offline vente comptoir split and `FACTURE_ONLINE_ONLY`; migration dry-run
  script and pilot runbook.

This slice is engineering-verified, not legally certified. Register rows
B12–B16 and F3 are **DRAFT**; the accountant/owner must sign the opening policy,
deferred-invoice timing, per-partial timbre, retention timing and the daily
global invoice decision. The TTN/TEIF adapter and mixed-origin
bundles/production remain parked with explicit guards.

### Slice verification — 2026-11-27

| Command | Result |
|---|---|
| `npx tsc -b` | exit 0 |
| `npx vitest run` | **211 files / 1441 tests passed**, exit 0, 0 skipped |
| `npm run test:invariants` | **20 seeds × 300 steps, 0 failures**, 40.1 s |
| `npm run test:e2e` | **40 passed**, exit 0, retries 0, 1.7 min (new `13-fiscal-origin-deferred`) |
| `npm run build` | exit 0, 5.51 s |
| `npm run ops:restore-drill` | passed (backup, restore, marker, SKU, supplier, integrity) |
| migration dry-run/apply | passed on a throwaway copy; origin/total compared |
| `git diff --check` | exit 0 |
| skip/only/todo scan | none in `server`, `src`, `tests`, `e2e` |
