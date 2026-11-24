# Fix log — 2026-11-23 audit

Tracks the remediation of `docs/audit-2026-11-23/00_SUMMARY.md`. Every entry is
on `master`; the 2026-11-24 hardening commit `6b1529e` is local until pushed.

## Gate 0 — stop-ship

| Commit | Change | Verification |
|---|---|---|
| `cb25456` | Docs: production audit, exact runbook/README limits, remediation plan | `git diff --check` |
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
| `15f1773` | Customer, sale, refund, register, container, bundle/category and catalogue reads require a session. Product and packaging costs are stripped for cashiers; manufacturing and commercial-paper reads require ADMIN; full customer statements are ADMIN. `REQUIRE_AUTH=0` still works. | Read-auth 4 pass; targeted 124; full suite 204 files / 1,402 tests; E2E 14/14 |

### Gate 2 — offline reliability (partial)

| Commit | Change | Verification |
|---|---|---|
| `2508ebb` | Offline checkout blocks a credit sale above the cached `credit_limit` before it enters the outbox | SyncManager tests 13 pass |
| `c3acb55` | A completed offline sale syncs even if its cashier was deactivated later | Sync parity tests 12 pass |
| `1a16537` | Catalogue pull is skipped while the outbox has pending operations, so optimistic wallet/stock state is not overwritten | Pull test + SyncManager 14 pass |
| `21611e8` | Per-line tax snapshot is captured at checkout and accepted by SYNC; a completed sale survives a later tax/profile change. Invoice/refund breakdowns are frozen from it. | Sync parity + cart/sale-request tests 65 pass; sales/refund/tax sync 118 pass |
| `7aaff6c` | Unsynced sales cannot print an A4 invoice; no `FAC-OFFLINE` legal number is produced | Invoice modal tests 7 pass |
| `265b4a2` | Offline close queues counted cash, marks the local session closed, and syncs a shared close service; the server produces the official Z/tax summary after sync. Duplicate close replays safely. | Sync parity 14 pass; register + SessionModal tests 16 pass |
| `0f6aa43` | Every register close, including an offline sync replay, writes a hash-chained `REGISTER_SESSION_CLOSED` audit entry with the actor | Sync parity + register tests 32 pass |

| `2667746` | Receipt numbers are reserved per device (`REC-<DEVICE>-YYYYMMDD-NNNN`) from an IndexedDB counter and reused by online/offline sales; the server keeps a unique client number. | Device receipt tests 8 pass; sync receipt parity 15 pass |
| `c04cb52` | The client receipt date must match the sale day, so a device clock/date mismatch cannot mint a misleading permanent number. | Receipt parity tests pass |

**Gate 2 review:** the review modal lists failures, retries them and lets an ADMIN void an item with a reason (`SYNC_REVIEW_VOIDED`). Editing a failed payload or force-posting it is still not implemented.

### Gate 3 — legal/tax reporting (partial)

| Commit | Change | Verification |
|---|---|---|
| `c1cd24f` | Invoice numbers use the issuance year (Africa/Tunis), not the sale date; a prior-year sale invoiced now gets the current annual sequence | Document lifecycle 5 pass |
| `9eace01` | Sales-by-customer and sales-by-register use the stored `refunds.refunded_ht`/`refunded_tva`, not `/1.19` | Reports/golden 14 pass |
| `f31f7be` | Z close returns and prints VAT from the frozen session sales/refund breakdown; hardcoded 19% removed | Register + SessionModal 16 pass |
| `84420cc` | Sales freeze customer, product and shop identity/legal mentions; receipt, invoice, BL and legal archive prefer snapshots. Legacy rows fall back to current data | Document lifecycle 6 pass; sales 42 pass; build green |

**Gate 3 review:** `npm run ops:backfill-snapshots` fills historical rows with a
`BACKFILL_CURRENT` marker (dry-run by default); the accountant's legal wording
review remains open.

### Gate 4 — money controls (partial)

| Commit | Change | Verification |
|---|---|---|
| `1d2fc57` | Wallet top-ups and customer debt payments carry `channel`, `payment_method`, session and `cash_movement_id`. POS cash inserts a register `CASH_IN` linked by unique `source_type`/`source_id`; POS non-cash and back-office cash stay in the customer ledger. Retries create one movement. | 6 channel tests pass; 47 customer/register/accounting tests pass |
| `9a2d29e` | Back-office cash wallet/debt entries require an ADMIN session; a CASHIER token gets 403 and writes nothing | Channel test covers payment and top-up denial |
| `8b2fdbd` | `raw_materials.packaging_role` (BOTTLE/CAP/LABEL/PACKAGING) is the double-count source of truth. Startup backfills it from English/French category synonyms; the material form can set it explicitly; costing falls back to category inference for legacy/direct rows. | Packaging 9 pass; costing 8 pass; full suite 204 files / 1,404 tests; build green |
| `f21904f` | A cash refund above the cash actually tendered on the sale requires an ADMIN session; a cashier can still refund a cash sale and can refund non-cash sales to wallet/credit. The refusal writes nothing. | Refunds 44 pass; targeted 92 pass |
| `4442bf8` | Inventory adjustments are reversed, never deleted: a linked negative entry is appended, the original keeps `reversed_at`/`reversed_by`/`reversal_reason`, stock moves once, and double reversal is rejected. | Inventory reversal + fiscal lock + delete guards 23 pass; build green |

| `2667746` | Cheque/traite is a customer debt ticket from the sale until `ENCAISSE`; cash-flow counts it at clearance, a bounce leaves the debt open. Optional POS price/discount approval (`pos_price_approval_enabled`, default off) requires ADMIN and audits the actor. | Cheque receivable 6 pass; approval 3 pass; full suite 208 files / 1,421 tests; E2E 14/14 |

| `c34100a` | A manual customer debt repayment with `payment_method` CHEQUE/TRAITE is rejected (`INSTRUMENT_REQUIRES_PAPER`); a RECEIVED commercial paper linked to the customer settles FIFO debt only at `ENCAISSE`, or becomes wallet credit if the debt was already paid. | Cheque receivable + instruments tests 12 pass; full suite 208 files / 1,421 tests; E2E 14/14 |
| `a4aaf29` | Clearing a RECEIVED paper records the cleared instrument even when the linked debt was already settled; the settlement is not lost. | Cheque receivable tests pass |

**Gate 4 review:** purchase void is implemented as a full supplier return plus
`purchases.voided_at`; free-form purchase editing is still not supported.

### Gate 5 — release engineering (started)

| Commit | Change | Verification |
|---|---|---|
| `9f94871` | GitHub Actions: `npm ci`, `tsc -b`, full Vitest, build, production dependency audit, Playwright with report artifact. | YAML validated; GitHub run pending |

**Still open:** installer/appliance, release-signed Android, Windows decision,
user manual/import and the actual first CI run.

## Gate 6 — 2026-11-24 hardening pass

| Commit | Change | Verification |
|---|---|---|
| `6b1529e` | Blind X report redacts `payments.cash_paid` and `cashiers[].cash_paid`; UI hides the cash row. Master password minimum is 8 with common-value rejection; ADMIN idle timeout and hourly session cleanup. Restore refuses open register sessions (`409 OPEN_SESSIONS`). Device tokens (`device_tokens`, 90-day sliding, revocable, cashier-only) are issued at cashier login and accepted via `X-Device-Token`; the local cashier identity survives bearer expiry. | Auth/session/register tests pass; full suite 211 files / 1,438 tests |
| `6b1529e` | Offline outbox is one IndexedDB transaction (wallet/stock/queue); test/SSR fallback restores the wallet. Shop/customer/product snapshots are frozen in the queued payload. SYNC accepts the tender/credit policy enforced at checkout (`SYNC_DISABLED_TENDER_ACCEPTED`, `SYNC_CREDIT_LIMIT_ACCEPTED`) and late sale/close in a locked month (`SALE_SYNCED_LATE`, `REGISTER_SESSION_CLOSED_LATE`, `sales.late_offline`, `register_sessions.late_close`). `GET /api/reports/late-offline` lists exceptions; ADMIN can void a review item (`SYNC_REVIEW_VOIDED`). | Sync parity + outbox tests pass; full suite 211 files / 1,438 tests |
| `6b1529e` | Invoice/BL/avoir cancellation is period-guarded. The refunding cashier can read/print their own avoir (`GET /api/credit-notes/:id`); ADMIN can read any. Purchase void is a full AVF return plus `purchases.voided_at` and audit, refusing purchases that already have returns or an open issued paper. Supplier invoice numbers are unique per supplier. `npm run ops:backfill-snapshots` fills legacy snapshots with `BACKFILL_CURRENT`. | Document/purchase/refund/backfill tests pass; full suite 211 files / 1,438 tests |
| `6b1529e` | Restore body limit 500 MB; health readiness does `quick_check` + a no-op write; graceful SIGTERM/SIGINT; support bundle; CSP-safe `/theme-boot.js`; versioned PWA cache + persist warning; zoom re-enabled; `HARDWARE_LOCAL_ONLY`; multi-tab flush lock. | Readiness/support/hardware/syncManager tests pass; build exit 0 (main 564.20 kB / 162.76 gzip warning) |

## Final verification — 2026-11-24

| Check | Result |
|---|---|
| `npx tsc -b` | exit 0 |
| `npx vitest run` | **211 files / 1,438 tests passed**, exit 0 |
| `npx playwright test` | **14/14 passed** (latest run) |
| `npm run test:invariants` | **5/5 seeds passed**, 0 failures (latest run) |
| `npm run build` | exit 0 (main 564.20 kB / 162.76 kB gzip warning) |
| CI workflow | added; first GitHub run pending |

## Still open

- A real `MANAGER` role (database/session model remain `ADMIN | CASHIER`).
- Accountant sign-off for the late-offline policy; it is implemented and
  audited but not legally validated.
- Cash rounding, pagination/bundle splitting, broad accessibility cleanup,
  off-machine backup by default and per-counter locking.
- Installer/appliance, Windows decision, Android release signing, compiled
  server artifact, user manual, import, LICENSE/EULA and the CI workflow's first
  GitHub run; no release artifact exists yet.
- Legal/compliance sign-off; the legal register is still unsigned.

## Regression commands

```bash
npx tsc -b
npx vitest run
npx playwright test
npm run test:invariants
npm run ops:restore-drill
```
