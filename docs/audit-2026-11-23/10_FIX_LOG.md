# Fix log — 2026-11-23 audit

Tracks the remediation of `docs/audit-2026-11-23/00_SUMMARY.md`. Every entry is
on `master` and pushed.

## Gate 0 — stop-ship

| Commit | Change | Verification |
|---|---|---|
| `bc25456` | Docs: production audit, exact runbook/README limits, remediation plan | `git diff --check` |
| `bc86ebd` | Removed all seeded cashiers (`schema.sql` and `getDb`), setup creates the first ADMIN from the chosen PIN, upgrade migration disables only default `0000`/`1234` rows, dev/E2E seeds explicit test profiles | Auth/cashier/DB tests 34 pass; fresh-install probe `0000`/`1234` → 401, chosen PIN → 200 |
| `915aba6` | `POST /api/auth/change`: master change requires ADMIN session + current master; PIN cannot set master | New auth test: PIN-only 401, admin+PIN 401, admin+master 200 |
| `8b3f3f6` | `POST /api/hardware/drawer/kick` and `/printer/print` require a session | Hardware tests 15 pass; unauth 401 |
| `6b7c92c` | Blind count: open-session endpoints expose only opening float; hide cash components, movements and open-sale cash fields | Register hardening tests pass |
| `daa16ae` | Interim X report keeps non-cash tenders but hides cash breakdown/movements and marks `blind: true` | Register + multipurpose + SessionModal tests 21 pass |

**Gate 0 full suite:** 200 files / 1,375 tests passed, exit 0.  
**Gate 0 E2E:** 14/14 passed.

## Gate 1 — identity and authorization foundation

| Commit | Change | Verification |
|---|---|---|
| `c2ef2f1` | App-wide write gate: every mutating `/api` request needs a session except auth setup/unlock/login/change, portal ingest, backup restore and public order creation. Catalog/stock/purchasing/accounting/commercial-paper writes require ADMIN. Offline `PRICE_STOCK_EDIT` requires ADMIN. `REQUIRE_AUTH=0` is an explicit loopback-only escape hatch. | New API write-gate tests; router tests 91 pass |
| `be7b3dd` | Cashier bearer sessions are 7 days for offline use; ADMIN/master stays 12h; sliding refresh uses the role TTL | New session TTL test |
| `1614239` | Sale attribution comes from the bearer cashier session; an ADMIN may attribute to a selected cashier, but a cashier cannot impersonate | Sales tests 47 pass |
| `e9df128` | Keeps public order creation (`POST /api/orders`) reachable; portal ingest remains separately token-authenticated | Order authorization test 3 pass |

**Gate 1 targeted:** 53 auth/session/hardware/sync tests pass; 91 affected router
tests pass.  
**Gate 1 E2E:** 14/14 passed.

### Gate 1b — management read authorization

| Commit | Change | Verification |
|---|---|---|
| `08fd992` | Suppliers, purchases, accounting, storage settings, cashier audit and cashier history reads require ADMIN. Cashier token gets 403; anonymous gets 401. | 55 auth/settings/cashier/router tests pass |

### Gate 2 — offline reliability (partial)

| Commit | Change | Verification |
|---|---|---|
| `2508ebb` | Offline checkout blocks a credit sale above the cached `credit_limit` before it enters the outbox | SyncManager tests 13 pass |
| `c3acb55` | A completed offline sale syncs even if its cashier was deactivated later | Sync parity tests 12 pass |
| `1a16537` | Catalogue pull is skipped while the outbox has pending operations, so optimistic wallet/stock state is not overwritten | Pull test + SyncManager 14 pass |
| `7aaff6c` | Unsynced sales cannot print an A4 invoice; no `FAC-OFFLINE` legal number is produced | Invoice modal tests 7 pass |

**Still open in Gate 2:** per-line tax snapshot at queue time, offline close/Z,
offline receipt numbering policy, and the sync review resolution UI.

## Still open

- Read authorization (customer/sale/cost data is still readable by any reachable
  client). Gate 1b.
- Offline close/Z; no dedicated device-bound token yet (7-day cashier session is
  the interim credential).
- Immutable invoice/BL snapshots; invoice numbering by issuance year.
- Z/report tax from frozen breakdowns (19% / `1.19` still hardcoded).
- Wallet/debt POS-vs-backoffice channel model (Gate 4.1).
- CI, installer/appliance, Android release signing, user manual, import,
  legal/compliance sign-off.

## Regression commands

```bash
npx tsc -b
npx vitest run
npx playwright test
npm run test:invariants
npm run ops:restore-drill
```
