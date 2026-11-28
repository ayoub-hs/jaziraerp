# Gate 1 sign-off — 2026-11-28

> **WITHDRAWN — NOT APPROVED.** The recorded approval was a mistaken UI click
> by the owner. Gate 1 is **not** signed off. Treat this document as the
> prepared decision record, not as an approval. The two waivers below still
> require an explicit written owner decision.

Status: **WITHDRAWN — pending owner decision**

- Branch: `inventory-v2`
- Gate 1 code state: `dfa8fc9` (last functional/test change; docs-only commits may follow)
- Plan: `/home/admin/.opencode/plan/jazira-frontend-remediation.md`
- Live database: not opened, migrated or reseeded during Gate 1 verification.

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

**Owner decision: PENDING — proposed waiver, not accepted.**

Measured with `npm run test:scale` on a throwaway 5,000-SKU / 20,000-sale database:

- `GET /api/pos/bootstrap` raw: **3,248,906 bytes** (target 2 MB — exceeded).
- `GET /api/pos/bootstrap` gzip: **90,296 bytes** (budget < 300 KB — passed).

Reason: the authenticated bootstrap still delivers the full offline catalogue; meeting 2 MB raw requires a compact or delta-first wire contract. That work is deferred beyond Gate 1. The gzip budget is enforced by `scripts/verify-scale.ts`; the raw target is recorded but not enforced.

Risk: slower first sync on low-bandwidth links and a larger transient memory/DOM payload. Mitigated by gzip, ETag, catalogue pagination and `/api/sync/delta`; not eliminated for the first authenticated load.

## Waiver 2 — FE-018 deferred to Gate 2

**Owner decision: PENDING — proposed deferral, not accepted.**

FE-018 (deferred-invoice cancel UI and fiscal document completion) is WP6c, which the plan assigns to Gate 2. It is not claimed as closed.

A partial WP6c start is preserved only in the local Git stash `wp6c-wip-gate2-unapproved`. It is not committed, not part of Gate 1, and must be reviewed/reapplied only after explicit Gate 2 authorisation.

Risk: the deferred-invoice cancellation path remains without its dedicated UI until WP6c. Existing server cancellation, period guards, avoir blocking and audit remain in place.

## Gate 1 result

Gate 1 is **not** signed off. The two waivers above remain open. The branch
remains stopped here. WP6c and WP12 are not authorised by this document.

No legal, fiscal, numbering or compliance policy was changed. No legal-compliance claim is made.
