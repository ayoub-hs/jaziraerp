# Gate 2 status — 2026-11-28 (updated 2026-11-30)

> Current one-page snapshot: [`docs/STATUS.md`](STATUS.md). This file keeps the
> Gate 2 detail and its dated history.

Status: **implementation in progress; Gate 2 not signed.**

- Gate 1: approved with waivers (`docs/testing/gate1-signoff-2026-11-28.md`).
- Gate 2 work authorised by the owner on 2026-11-28.
- Branch: `inventory-v2`
- Current code HEAD: `d84eb6e` (2026-11-29); the docs reverification commit
  follows it. `origin/inventory-v2` is at `66ba20f`; `e3408a1` (device-token
  offline gate), `d84eb6e` (in-progress cart preservation) and the docs commit
  are local and **not pushed**.
- Live database: not opened, migrated or reseeded.

## Completed implementation

### WP6c — deferred invoices (`17498a1`)

- Admin deferred-invoice cancel UI with reason; the server guards the period,
  blocks an invoice that has an avoir, never renumbers/deletes and audits the
  cancellation.
- Ticket A4 action routes to the deferred composer; a ticket cannot produce a
  fake FACTURE/BROUILLON through the immediate A4 path.
- FAC issuance requires a VALID derived shop MF. Missing (`DRAFT`) or malformed
  (`INVALID`) identities can preview but cannot allocate a number. The status
  is derived from `tax_id`; no schema migration was needed.
- Persistent MF warnings on the immediate and deferred A4 surfaces; server
  returns `FISCAL_IDENTITY_INVALID`.
- Fiscal A4 includes signature/stamp and source-settlement status; the
  immediate A4 includes settlement/due status.
- Print-time numbering was not changed (the Gate 2 D4 decision is still
  unsigned).

### WP12 — market/hardware code-side (`9653ac8`)

- POS cart preview now uses `computeSaleLineTax`: HT + FODEC + VAT = TTC, with
  FODEC shown separately. No FODEC rate/base policy was changed.
- Export sales have a reference field and are blocked before tender when any
  VAT component is non-zero; the server returns `EXPORT_REQUIRES_ZERO_VAT`.
- `printer_width` is editable/validated as 58 or 80; receipt HTML and ESC/POS
  output use 32/48 columns; Z reports already supported both widths.
- Hardware matrix added at `docs/operations/hardware-matrix.md`. All rows are
  explicitly **not physically verified**.

### WP9E0–WP9E7 — scale/data-loading follow-up (`cdb32a1` … `b9b5d98`)

This work is post-Gate-1 performance remediation, not a change to a legal or
fiscal rule. It does not close a Gate 2 criterion.

- `cdb32a1` WP9E0: barcode/product/SKU/stock query indexes and query-plan
  tests; no `SCAN barcodes`.
- `be4b03d` WP9E1: bounded six-query POS catalogue snapshot.
- `bd33f5f` WP9E2: bulk IndexedDB catalogue apply, changed-row-only writes.
- `5734b01` WP9E3: ETag/304 snapshot path and changed-only application.
- `523a1fd` WP9E4: 5k browser measurement harness (cold/warm/search/cache).
- `3535fe8` WP9E6: SQLite `synchronous=FULL`, 32 MB cache, 256 MB mmap.
- `b9b5d98` WP9E7: UUID 5k scale baseline; raw/gzip recorded, not enforced.
- `92fbb30`: self-hosted Inter/Plus Jakarta Sans (latin subsets,
  `font-display: swap`) and `.br`/`.gz` static siblings.
- `40ca4d5`: POS chunk + bootstrap prefetch; realistic 4× CPU budgets.
- `75dea7c`: prefetch baseline guard (`flush_generation`/`local_sale_seq`) and
  the `Prêt hors-ligne` badge.
- `66ba20f`: precompressed cache-header tests and `emptyOutDir`.
- `e3408a1`: a valid cashier device token opens the POS after the short bearer
  expires; logout clears it.
- `d84eb6e`: an in-progress cart survives session discovery.

WP9E5 (stock/catalogue split) was **not used**: it would not address the React
mount, the first IndexedDB write or the bundle cost. No budget is claimed for
the raw bootstrap; the full offline catalogue still ships on first load.

## Current verification — 2026-11-30

| Check | Result |
|---|---|
| `npx vitest run` | **243 files / 1,571 tests passed** at `d84eb6e`, exit 0, 0 skipped |
| `npm run test:e2e` | **61 passed**, exit 0, 3.6 min, retries 0 |
| `npm run test:invariants` | 20 seeds × 300 steps, 0 failures (2026-11-30, 92.4 s) |
| `npm run build` | exit 0; `tsc -b` + Vite + 78 precompressed siblings |
| `npm run test:5k:measure` | exit 0; cold 628/1,191 ms, warm 473/868 ms, search 53 ms, DOM 100 |
| `npm run test:sqlite:durability` | sandbox check only; the counter-machine run is still pending |

These counts are later than the Gate 1 record (234 files / 1,518 tests, E2E
55/55). They do not reopen Gate 1 and do not promote any legal row.

## Owner decisions

| Item | Decision |
|---|---|
| Arabic/RTL (D7) | **Keep the pilot French-only.** No half-RTL implementation. |
| FODEC | **Await accountant.** Client preview stays aligned to the server; no rate/base/rounding change. |
| Hardware matrix | **Keep pending.** No row is marked verified without a physical test record. |
| Installer / EULA / first CI | **After pilot.** |

## Open Gate 2 criteria

- Accountant written sign-off on the D4/D5 matrix and FODEC rules. In this
  Gate 2 document, “D4/D5” means the print-time numbering / Client Passager /
  FODEC / export / retention / deferred-timbre matrix. It is **not** the
  legal-register D4 (TEJ operation code) or D5 (CNPC).
- Physical hardware verification with make/model/OS/browser/result, including
  `npm run test:sqlite:durability` on the counter disk.
- Arabic/RTL decision (D7) if the market requires it. The self-hosted Inter
  and Plus Jakarta Sans files are **latin subsets only**; enabling Arabic/RTL
  requires self-hosted Arabic subsets, RTL layout verification and a fresh
  accessibility pass.
- Installer/appliance, release-signed Android build, EULA/LICENSE, first CI.
- One-counter pilot with no P0/P1 recurrence.

No legal or fiscal compliance is claimed. The legal register remains unsigned.
