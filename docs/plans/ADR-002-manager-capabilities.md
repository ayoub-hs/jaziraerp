# ADR-002 — MANAGER role, capabilities and approvals

**Status:** Accepted for Phase 0 (implementation partly landed)  
**Date:** 2026-12-09  
**Decision owners:** Security/Platform (E0)  
**Related:** [`capability-matrix-2026-12-09.md`](capability-matrix-2026-12-09.md), [`duplicate-audit-2026-12-09.md`](duplicate-audit-2026-12-09.md)

## Context

`cashiers.role` and `auth_sessions.role` were CHECK-constrained to
`ADMIN | CASHIER`. Approvals were ADMIN-only, so a shop with a shift supervisor
had to share the ADMIN/master session or call the owner for every price override
and over-cash refund. That is both slow and dangerous: an admin bearer can change
settings, restore a backup and manage cashiers.

The platform needs an operational supervisor who can run a shift without owning
the installation.

## Decisions

### D1 — Three session roles, one hierarchy

`ADMIN | MANAGER | CASHIER` are the only roles. The SQLite CHECK constraints are
widened by a tested table rebuild (`server/db/migrations.ts`), not by
`PRAGMA writable_schema`. Fresh databases get the new CHECK from `schema.sql`.

Acceptance evidence: `server/db/migrations.test.ts` proves row counts, indexes,
foreign keys, MANAGER inserts and idempotency on a legacy database.

### D2 — Capabilities are explicit and shared

Operational rights live in `shared/roles.ts`, not in scattered
`role === 'ADMIN'` comparisons:

| Capability | CASHIER | MANAGER | ADMIN |
|---|---|---|---|
| `pos_sell` | yes | yes | yes |
| `price_override`, `discount` | no | yes | yes |
| `refund_cash` | yes | yes | yes |
| `refund_over_cash` | no | yes | yes |
| `void`, `no_sale`, `credit_override`, `stock_adjust`, `register_close` | no | yes | yes |
| `view_reports` | no | yes | yes |
| `approve_operations` | no | yes | yes |
| `manage_catalog`, `manage_purchases` | no | no | yes |
| `manage_settings`, `manage_cashiers`, `restore_backup` | no | no | yes |

`requireAdmin` remains the boundary for master/security/settings/restore.
`requireManager` allows ADMIN or MANAGER for operational supervision.
`requireCapability(key)` is the route-level replacement for ad-hoc role checks.
The capability list returned by `/api/auth/me` is a UX hint; the server always
enforces.

### D3 — MANAGER is a shift role, not a master session

- MANAGER bearer TTL: 12 hours, sliding.
- MANAGER idle timeout: `MANAGER_IDLE_TIMEOUT_MINUTES`, default 30 minutes.
- ADMIN idle timeout remains `ADMIN_IDLE_TIMEOUT_MINUTES`, default 15 minutes.
- Cashier sessions keep the 7-day offline TTL.
- Device tokens always resolve to CASHIER, even for a MANAGER profile. A stolen
  tablet can sell, but it can never approve or manage.
- PIN lockout and revocation are the existing cashier/auth lockouts; no second
  credential store.

### D4 — Approval grants stay the only approval mechanism

`approval_grants` / `approvalService` is extended, not duplicated:

- Scopes: `PRICE_OVERRIDE`, `DISCOUNT`, `REFUND_OVER_CASH`,
  `REFUND_NO_RECEIPT`, `VOID`, `NO_SALE`, `CREDIT_OVERRIDE`, `STOCK_ADJUST`,
  `EMPLOYEE_PURCHASE`, `PRICE_FLOOR`.
- Approver roles: `ADMIN | MANAGER`. A CASHIER PIN is rejected.
- Master password remains ADMIN-only and is checked after PINs.
- Grants remain 120-second, single-use, cashier/entity-bound and consumed inside
  the business transaction.
- A grant may carry a reason code (`PRICE_MATCH`, `CUSTOMER_GESTURE`, `DAMAGED`,
  `LOYALTY`, `EMPLOYEE`, `OTHER`). The approval modal shows the requester,
  counter, before/after amounts and the reason; the reason is stored on the
  grant and in the audit metadata.
- A manager may perform a capability it holds directly (e.g. price override)
  without a grant. A cashier still needs a grant for that action.
- No admin bearer is minted, shared or cached for an approval.

### D5 — Audit records the approver separately

A grant-backed sale/refund writes the approver as the audit actor role
(`ADMIN` or `MANAGER`), while the sale keeps the cashier identity. The audit
entry carries device, counter and register session; `MANUAL_APPROVAL` is an
exception type visible in the manager exception view.

### D6 — Back-office scope is intentionally narrow in Phase 0

MANAGER sessions can read the operational exception view
(`GET /api/security/exceptions`). No manager back-office tab is shipped yet.
Until the tab registry and route guards are migrated, every existing back-office
tab stays ADMIN-only. Phase 1 may add manager reports/inventory tabs only with a
capability test per tab.

## Migration plan

1. **Expand (landed):** widen CHECK constraints, add role parsing and capability
   map, keep existing rows unchanged.
2. **Dual-read (landed):** `/api/auth/me` returns manager capabilities; the POS
   treats MANAGER as a supervisor for price approval and over-cash refunds.
3. **Route migration (next):** replace operational `requireAdmin` calls one
   domain at a time (inventory, reports, register) with `requireCapability`,
   each with a 403/200 test. Settings, security, cashiers, backup, fiscal
   cancellation and legal reads stay `requireAdmin`.
4. **UI (next):** manager back-office tab with explicit tab ownership in
   `shared/backofficeTabs.ts`; no manager-only shell.

Rollback: role rows are data; the CHECK can be rebuilt back to two roles only
after all MANAGER rows are deactivated. A backup is required before any reverse
migration. No production database is touched by the Phase 0 test suite.

## Consequences

- A manager can run a shift without an admin session; the owner keeps master,
  settings, security and restore.
- A manager cannot silently become an admin by using a device token.
- Existing ADMIN sessions and cashier sessions are unaffected.
- The POS approval modal now accepts a manager PIN; copy says “responsable ou
  administrateur”.
- `AGENTS.md` must stop claiming MANAGER is absent once this ADR is accepted.

## Acceptance tests

- Legacy DB rebuild: rows/indexes/FKs preserved; MANAGER insert accepted;
  second boot is a no-op.
- MANAGER login returns role `MANAGER`, operational capabilities and no
  `manage_settings`.
- MANAGER `PUT /api/settings/shop` returns 403 `ADMIN_REQUIRED`.
- MANAGER session idle after 40 minutes returns 401.
- Manager device token resolves to CASHIER and cannot write settings.
- Manager PIN issues a grant with `approver_role=MANAGER`; cashier PIN is
  rejected; master password still issues ADMIN.
- Manager grant is consumed once by a sale and recorded as a `MANUAL_APPROVAL`
  exception with device/counter context.
- A manager price override/over-cash refund works without a grant; a cashier
  still gets `APPROVAL_REQUIRED`.

## Open items

- Manager back-office navigation and per-tab capability gates.
- Manager approval for void/no-sale/credit/stock-adjust consumers (scopes exist,
  endpoints do not call them yet).
- Employee purchase self-approval rule (ADR-005 / E0).
- Biometric approver is not implemented; PIN is the only path.
