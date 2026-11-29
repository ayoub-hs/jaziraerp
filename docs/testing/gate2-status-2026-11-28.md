# Gate 2 status — 2026-11-28

Status: **implementation in progress; Gate 2 not signed.**

- Gate 1: approved with waivers (`docs/testing/gate1-signoff-2026-11-28.md`).
- Gate 2 work authorised by the owner on 2026-11-28.
- Branch: `inventory-v2`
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
- Print-time numbering was not changed (D4 still unsigned).

### WP12 — market/hardware code-side (`9653ac8`)

- POS cart preview now uses `computeSaleLineTax`: HT + FODEC + VAT = TTC, with
  FODEC shown separately. No FODEC rate/base policy was changed.
- Export sales have a reference field and are blocked before tender when any
  VAT component is non-zero; the server returns `EXPORT_REQUIRES_ZERO_VAT`.
- `printer_width` is editable/validated as 58 or 80; receipt HTML and ESC/POS
  output use 32/48 columns; Z reports already supported both widths.
- Hardware matrix added at `docs/operations/hardware-matrix.md`. All rows are
  explicitly **not physically verified**.

## Owner decisions

| Item | Decision |
|---|---|
| Arabic/RTL (D7) | **Keep the pilot French-only.** No half-RTL implementation. |
| FODEC | **Await accountant.** Client preview stays aligned to the server; no rate/base/rounding change. |
| Hardware matrix | **Keep pending.** No row is marked verified without a physical test record. |
| Installer / EULA / first CI | **After pilot.** |

## Open Gate 2 criteria

- Accountant written sign-off on the D4/D5 matrix and FODEC rules.
- Physical hardware verification with make/model/OS/browser/result.
- Arabic/RTL decision (D7) if the market requires it. The self-hosted Inter
  and Plus Jakarta Sans files are **latin subsets only**; enabling Arabic/RTL
  requires self-hosted Arabic subsets, RTL layout verification and a fresh
  accessibility pass.
- Installer/appliance, release-signed Android build, EULA/LICENSE, first CI.
- One-counter pilot with no P0/P1 recurrence.

No legal or fiscal compliance is claimed. The legal register remains unsigned.
