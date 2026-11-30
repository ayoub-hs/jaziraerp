# Gate 1 sign-off — 2026-11-28

Status: **APPROVED WITH TWO OWNER WAIVERS**

- Branch: `inventory-v2`
- Gate 1 code state: `dfa8fc9` (last functional/test change; docs-only commits may follow)
- Plan: `/home/admin/.opencode/plan/jazira-frontend-remediation.md`
- Live database: not opened, migrated or reseeded during Gate 1 verification.
- Approval: explicit owner decision on 2026-11-28 (the earlier mistaken click was withdrawn in `6c386f9`).

> **Post-sign-off reverification — 2026-11-30.** The evidence table below is the
> 2026-11-28 Gate 1 record at `dfa8fc9`/`2d4d246` and is intentionally not
> rewritten. At the current `inventory-v2` HEAD `d84eb6e`, the later full run
> passed **243 files / 1,571 tests**, E2E **61/61**, invariants 20×300, build
> with 78 precompressed siblings, and the 5k browser budgets. Neither waiver is
> reopened and no Gate 1 decision changes. The later commits are Gate 2/scale
> follow-up work; two of them (`e3408a1`, `d84eb6e`) are local and not pushed,
> and the docs reverification commit is separate and also local.

## Evidence

| Check | Result |
|---|---|
| `npx vitest run` | 234 files / 1,518 tests passed at `2d4d246`; subsequent UI-only changes re-tested with targeted suites |
| `npm run test:e2e` | 55/55 passed at `dfa8fc9` |
| Tablet 768 × 1024 and 1024 × 1024 | POS checkout CTA and sales action column inside viewport; no page-level horizontal scroll |
| Axe (WCAG A/AA) | 0 critical/serious on POS checkout, register close, sales, settings landing and all 11 settings sections |
| `npm run test:invariants` | 20 seeds × 300 steps, 0 failures |
| `npm run test:scale` | invariants pass; gzip budget passes (see waiver 1) |
| `npm run ops:restore-drill` | passed (`restore_success`, `marker_restored`, `sku_restored`, `integrity_ok`) |
| `npm run build` | passed (`tsc -b` + Vite) |
| Z fallback | non-blank HTML Z; 58 mm and 80 mm asserted |
| Logout | no customer/sale text remains |
| Checkout failure injection | no duplicate receipt |
| Modal accessibility | every modal surface uses `useDialogA11y`; topmost dialog traps focus and closes on Escape |

## Waiver 1 — raw POS bootstrap budget

**Owner decision: ACCEPTED on 2026-11-28.**

Measured with `npm run test:scale` on a throwaway 5,000-SKU / 20,000-sale database:

- `GET /api/pos/bootstrap` raw: **3,248,906 bytes** (target 2 MB — exceeded).
- `GET /api/pos/bootstrap` gzip: **90,296 bytes** (budget < 300 KB — passed).

Reason: the authenticated bootstrap still delivers the full offline catalogue; meeting 2 MB raw requires a compact or delta-first wire contract. That work is deferred beyond Gate 1. The gzip budget is enforced by `scripts/verify-scale.ts`; the raw target is recorded but not enforced.

Risk: slower first sync on low-bandwidth links and a larger transient memory/DOM payload. Mitigated by gzip, ETag, catalogue pagination and `/api/sync/delta`; not eliminated for the first authenticated load.

> **Superseded 2026-11-28 by WP9E7.** This 3,248,906-byte measurement is
> historical. The current UUID baseline is **4,185,548 bytes raw / 259,005
> bytes gzip (HTTP actual)**, and `scripts/verify-scale.ts` no longer enforces
> either a 2 MB raw or a 300 KB gzip budget. No raw/gzip budget is claimed; a
> compact wire contract or stock/catalogue split remains required before one
> can be. See `docs/testing/performance-budgets.md`.

## Waiver 2 — FE-018 deferred to Gate 2

**Owner decision: ACCEPTED on 2026-11-28 — deferred to Gate 2.**

FE-018 (deferred-invoice cancel UI and fiscal document completion) is WP6c, which the plan assigns to Gate 2. It is not claimed as closed.

A partial WP6c start is preserved only in the local Git stash `wp6c-wip-gate2-unapproved`. It is not committed, not part of Gate 1, and must be reviewed/reapplied only after explicit Gate 2 authorisation.

Risk: the deferred-invoice cancellation path remains without its dedicated UI until WP6c. Existing server cancellation, period guards, avoir blocking and audit remain in place.

## Gate 2 authorisation

**Owner decision: WP6c and WP12 are authorised to start on 2026-11-28.**
This authorises implementation work only. The Gate 2 criteria still apply:
accountant sign-off on the D4/D5 matrix, hardware-matrix verification, and the
Arabic/RTL decision. Do not change a legal or fiscal rule, print-time numbering
or a compliance claim without that sign-off.

## Process and dependency decisions

- **WP11 commit split accepted.** WP11 was delivered as `3c5195d` +
  `2cdaedd`; the first slice was incomplete and history was not rewritten.
- **`@axe-core/playwright` accepted as a dev-only dependency.** It is used by
  the Gate 1 axe checks and is not part of the runtime bundle.

## Gate 1 result

Gate 1 is signed off for the pilot scope with the two waivers above. Work may
proceed to Gate 2 (WP6c/WP12) under the constraints in this document.

No legal, fiscal, numbering or compliance policy was changed. No legal-compliance claim is made.
