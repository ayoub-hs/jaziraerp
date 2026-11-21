# Modular ERP — fix log (2026-11-21)

This file records the remediation of the findings in `00_SUMMARY.md`. Each
fix has its own commit; the original audit remains a snapshot of the pre-fix
state.

| Finding | Fix | Commit |
|---|---|---|
| M-01 first-run onboarding / loopback trust | Auth setup returns an ADMIN session; onboarding requires ADMIN; wizard waits for auth and offers admin login; setup is non-dismissible | `e2dd63a`, `42aa493` |
| M-02 TEJ certificate action leak | Hide Certificat RS actions/blocks when TEJ is off | `44e2960` |
| M-03 no error boundary | Top-level + per-view + modal-stack boundaries with recovery UI | `1667b42` |
| M-04 hidden historical/legal reads | Read-only TEJ/Effets/Commandes tabs; Archives Modules for manufacturing/accounting | `bd304ba` |
| M-04b known dev credential auto-heal | Clear invalid `configured_hash`, force setup; setup repairs stale flag | `cb8a1eb` |
| M-05 desktop countertop typography | POS/checkout tokens and sub-12px cleanup; contract test | `ccd4f17` |
| M-06 reseller gating inconsistency | Existing reseller pricing always shown; module gates enrollment/tier grid | `87462e1` |
| M-07 bookshop hides persisted packs | Packs stay core; copy/print remains bookshop-gated | `64e8d91` |
| M-08 orders admin-only | Cashiers can view/prepare/edit/convert; cancellation/zone writes admin-only | `55ff546` |
| M-09 opaque module errors | Shared API error reader/translator with module/session hints | `8f83ed0` |
| M-10 no disable warnings | Count-before-disable confirmation for every data-owning module | `f9866e2` |
| M-11 security modal | Lumina tokens + dialog role + focus trap + Escape | `4eff05d` |
| M-12 modal accessibility | Shared `useDialogA11y`; applied to checkout/session/refund/cash movement | `0f1e951` |
| M-13 non-hermetic tests | Per-process test DB + teardown; optional generated Capacitor file; temp E2E DB | `4dbb6eb` |
| M-14 all-or-nothing catalogue fallback | Per-resource fallback + partial-data banner | `f321ea0` |
| P3 initial bundle | Lazy POS/mobile/back-office chunks | `25b579c` |
| P3 PWA manifest | Dark color, any orientation | `3320186` |
| P3 cross-tab/device state | storage listener + focus/visibility refresh | `221e30d` |
| P3 residual label | `TICKET 80 mm` | `7dcd7d3` |
| Post-audit: duplicated `DT DT` | Remove the second `DT` at 61 call sites; contract test | `6292729` |

## Decisions taken

- **Orders:** cashier/order-preparer is a real operational role; cancellation
  and delivery-zone writes stay ADMIN-only.
- **Bundles:** persisted product packs are core catalogue data, not
  bookshop-only.
- **Reseller:** the module gates new reseller enrollment and the marketing tier
  grid; existing reseller customers keep their applied price visible.
- **Typing:** the 2026-10 countertop target remains the acceptance bar.
- **Disabled modules:** read-only history stays reachable through the module
  tab or the Archives panel; data is never deleted by toggling.
- **First run:** security setup precedes module configuration; the ADMIN session
  returned by setup removes the loopback/LAN split.

## Verification

Final verification is recorded in `30_FINAL_VERIFICATION.md`.
