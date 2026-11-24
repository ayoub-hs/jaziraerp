# Remediation plan — 2026-11-23 audit

**Source:** `docs/audit-2026-11-23/00_SUMMARY.md`  
**Revision:** 2 — 2026-11-23, channel-based wallet/debt cash decision integrated.  
**Goal:** move from “strong internal ERP” to a defensible paid pilot, then a
sellable product, without a rewrite and without weakening the existing money,
tax or stock invariants.

**Assumptions**

- One senior full-stack engineer, part-time QA/accountant review.
- One Linux shop PC per install; SQLite and the current architecture stay.
- No multi-tenancy, no rewrite, no Postgres, no cloud-only pivot.
- Legal/certification work (NACEF, TTN, TEJ, invoice mentions) runs in parallel
  and is not assumed to be solved by code.

## Progress — 2026-11-24 hardening pass

- **Gate 0 complete:** no seeded cashiers, ADMIN+master change, hardware
  session, upgraded-install migration. The interim X report now redacts
  `payments.cash_paid` and `cashiers[].cash_paid` too; the blind-count invariant
  is enforced on every open-session payload.
- **Gate 1 complete for the pilot:** app-wide write gate, ADMIN management
  reads, 7-day cashier bearer, 90-day revocable cashier-only device tokens,
  ADMIN idle timeout and hourly session cleanup, session-bound attribution and
  `HARDWARE_LOCAL_ONLY`. The `MANAGER` role remains a product decision.
- **Gate 2 complete for the pilot (72-hour field test still recommended):** atomic outbox, frozen tax + shop/customer/
  product snapshots, cart/credit decision acceptance at sync with audit, late
  offline sale/close in a locked month with `SALE_SYNCED_LATE` /
  `REGISTER_SESSION_CLOSED_LATE` and `GET /api/reports/late-offline`, offline A4
  block, offline close/Z after sync, per-device receipts, catalogue-pull guard.
  The review modal retries and lets an ADMIN void an item; free-form edit and
  force-post are not implemented. The late-offline policy still needs the
  accountant's written sign-off.
- **Gate 3 complete for the pilot:** issuance-year invoices, frozen Z/report
  VAT, refund/customer/report tax, customer/product/shop snapshots (including
  offline payloads), period-guarded invoice/BL/avoir cancellation, scoped avoir
  printing for the refunding cashier, reproducible legal archive and the
  `ops:backfill-snapshots` marked backfill. Accountant legal wording remains
  open.
- **Gate 4 complete for the pilot:** channel-aware wallet/debt cash, packaging
  role guard, cash-refund cap, inventory reversal, cheque/traite receivables,
  optional POS price/discount approval, purchase void via a full `AVF` return,
  and unique supplier invoice numbers. Free-form purchase editing remains out.
- **Gate 5 started:** CI covers type-check, full Vitest, build, production
  dependency audit and Playwright; support bundle, health write probe, restore
  open-session guard, CSP-safe theme bootstrap and versioned PWA cache exist.
  Installer/Windows/Android release/manual/import/LICENSE and the first GitHub
  run remain.
- **Gate 6 external:** legal register/TEJ/TTN/NACEF and the late-offline policy
  still need accountant/lawyer sign-off.
- **Verification:** 211 files / 1,438 tests, 14/14 E2E, 5/5 invariant seeds,
  `tsc -b` and build green. Code commit: `6b1529e`.
- **Next:** `MANAGER` role decision, accountant sign-off, then Gate 5 release.

---

## 1. Success criteria

| Level | Must be true |
|---|---|
| **Stop-ship fixed** | No known default credential; a cashier cannot become admin; unauthenticated writes/hardware are blocked; blind-count components are hidden; a fresh-install test proves all of it. |
| **Pilot-ready** | Auth/permissions, offline continuity, legal document snapshots and tax-report integrity are fixed; CI is green; a 72-hour offline test passes; restore drill passes on a copy. |
| **Sale-ready** | Installer/appliance, Windows decision, release-signed Android, user manual, import, off-machine backup, support bundle and a signed pilot UAT exist. |
| **Compliant** | Accountant/lawyer signed the legal register; TEJ/TTN/NACEF and invoice/retention rules are resolved; no document is labeled compliant before that. |

**Hard rule:** no new feature work starts while a P0 is open.

---

## 2. Workstreams

| Stream | Scope | Primary gate |
|---|---|---|
| A. Identity & access | Default PINs, master escalation, sessions, roles, permissions, hardware auth | Gate 0/1 |
| B. Blind count | Hide expected-cash inputs, X-report policy, API tests | Gate 0 |
| C. Offline continuity | Device credential, queue atomicity, snapshot sync, offline close, legal numbering | Gate 1/2 |
| D. Legal documents & tax | Customer/product/shop snapshots, invoice year, Z/report tax, archive | Gate 3 |
| E. Money controls | Channel-aware wallet/debt cash, cheque/traite receivables, POS approvals, purchase void; inventory reversal done | Gate 4 |
| F. Manufacturing | Packaging role, double-count guard, costing tests | Gate 4 |
| G. Release engineering | CI, build/installer, Windows/appliance, Android signing, backups, health | Gate 5 |
| H. Commercial/compliance | Legal register, TEJ/TTN/NACEF, manual, import, license, Arabic/cash rounding decisions | Gate 6 |

---

> **Status note (2026-11-24):** the progress block above and
> `docs/audit-2026-11-23/10_FIX_LOG.md` are the current status. The task table
> below is the original plan; completed rows were not all re-marked.

## 3. Phase gates

### Gate 0 — Stop-ship hotfix (3–5 days)

No architecture change; close the five P0s with the smallest safe diff.

| ID | Task | Files | Tests / acceptance |
|---|---|---|---|
| 0.1 | Remove seeded cashiers. `getDb()` must never create PIN-bearing profiles. `POST /api/auth/setup` creates the first ADMIN cashier from the setup PIN, or leaves the list empty and requires explicit creation. | `server/db/index.ts`, `server/routes/auth.ts`, `e2e/global-setup.ts`, `scripts/seed_e2e.ts` | Fresh empty DB → setup → `0000`/`1234` both 401; master and chosen PIN work. Add a fresh-install Vitest + one Playwright test. |
| 0.2 | Split credential changes. Master change requires an ADMIN bearer session **and** the current master password. PIN change may accept current PIN/master but can never set a master. Remove `/api/auth/change` from the locked allowlist except a scoped repair path. | `server/routes/auth.ts`, `server/middleware/apiSecurity.ts`, UI credentials modal | Setup → `change` with only PIN → 401/403; `change` master with master + ADMIN → 200. |
| 0.3 | Require a session on hardware. At minimum `POST /api/hardware/drawer/kick` and `/printer/print`; prefer a local device token or a cashier session tied to the open register. | `server/routes/hardware.ts`, `server/middleware/adminGuard.ts`, `server/index.ts` | Unauthenticated hardware POST → 401; authenticated cashier works; printer still builds bytes from `sale_id`, not raw bytes. |
| 0.4 | Redact the blind-count inputs for OPEN sessions. Remove `cash_sales`, `cash_refunds`, `net_sales_cash`, `cash_in`, `cash_out` from `/current`, `/open-sessions`, `/active`, `/sessions/:id` and `/report-x` while OPEN. | `server/routes/register.ts`, `server/services/registerService.ts`, `src/components/shared/SessionModal.tsx` | Test sums every numeric field and cannot reconstruct expected cash. Close still reveals expected/difference. |
| 0.5 | Migration for existing installs: if `cashier-admin`/`cashier-1` still has the seeded PIN or its hash, force a reset with the master password or deactivate it. Mark the migration once. | `server/db/index.ts` or a new migration module | Copy of a seeded DB → migration → default PINs 401; operator can set new PIN with master. |
| 0.6 | Update docs/AGENTS status; keep README/runbook accurate. | `README.md`, `docs/operations/production-runbook.md`, `AGENTS.md` | `git diff --check`; no “no default credentials” claim. |

**Exit criteria:** fresh install cannot be accessed with `0000`/`1234`; a cashier
cannot change the master; unauthenticated hardware is blocked; blind-count API
test passes; full suite and build green.

---

### Gate 1 — Identity, permissions and offline credential (1.5–2 weeks)

This is the foundation that makes LAN/tablet use defensible.

| ID | Task | Files | Tests / acceptance |
|---|---|---|---|
| 1.1 | Add a central `requireSession` for all `/api` routes with a minimal allowlist: health, version, auth status/setup/unlock, portal ingest. Keep `/api-docs` local-only or admin. | new `server/middleware/authz.ts`, `server/index.ts` | A route-enumeration test hits every mutating route unauthenticated and expects 401. Add a temporary `REQUIRE_AUTH=0` only for loopback single-owner installs. |
| 1.2 | Define roles and permission map: `ADMIN`, `MANAGER`, `CASHIER`. ADMIN: settings, backups, legal, tax, fiscal, cashiers, reports. MANAGER: products/prices, inventory, suppliers/purchases, approvals. CASHIER: sales, register, refunds within limits, customer read. | `shared/permissions.ts` (new), `server/middleware/authz.ts`, route mounts | Table-driven role matrix test: each route × each role = expected 200/403. |
| 1.3 | Stop trusting client-supplied cashier identity. `req.auth.cashier_id` is the only attribution; reject `cashier_id` body mismatches; sales/register/audit use the session actor. | `server/routes/sales.ts`, `server/services/saleService.ts`, register/audit call sites | Unauthenticated sale → 401; body `cashier_id` cannot impersonate; audit actor equals session. |
| 1.4 | Device credential for offline use. Issue a long-lived, revocable, device-bound token at cashier login (hashed server-side). It authenticates sync/refresh while the 12-hour bearer is expired; it cannot perform admin actions. | new `server/services/deviceTokenService.ts`, `auth_sessions`/new table, `src/services/adminSession.ts`, `src/db/clientDb.ts` | 13h/72h offline → local sale and sync continue; revoked device token → 401; device token cannot call ADMIN routes. |
| 1.5 | Session hardening: absolute + idle expiry, revoke-all on restore, cleanup job, no token in logs, optional idle auto-lock in the UI. | `sessionService.ts`, `src/services/adminSession.ts`, `src/App.tsx` | Expired/revoked token → 401; idle lock after configured minutes; cleanup removes expired rows. |
| 1.6 | **Done (`08fd992`, `15f1773`).** Read authorization for sensitive data: supplier costs/purchases, customer phone/debt, sales history. Cashier gets operational reads only. | route guards + UI tabs | Cashier cannot read supplier cost/purchase list, manufacturing costs, commercial paper or the full customer ledger; admin can. |
| 1.7 | Hardware local binding: require session + optionally `HARDWARE_LOCAL_ONLY=1` checking loopback/pipe; document. | `server/routes/hardware.ts`, env docs | Non-local hardware call → 403 when flag set; UI still works on the shop PC. |
| 1.8 | Migration/rollout: revoke all sessions on deploy; force re-login; update E2E auth setup to use a test-only seed. | migration, `e2e/global-setup.ts` | Existing tokens invalid; E2E logs in with test credentials only. |

**Exit criteria:** every mutating route is authenticated and authorized; a cashier
token cannot change prices, refunds above threshold, open the drawer from a
remote device, change settings or read legal/cost data; 72h offline credential
test passes.

**Decision required:** is `MANAGER` a real role or just `ADMIN` for v1? Recommended:
add `MANAGER` now; it is the difference between a sellable multi-staff shop and a
single-owner tool.

---

### Gate 2 — Offline continuity and legal numbering (2–3 weeks)

The core promise: a completed sale is never rejected because the server changed
its mind.

| ID | Task | Files | Tests / acceptance |
|---|---|---|---|
| 2.1 | Freeze a sale snapshot at offline queue time: items, prices, tax profile/rate/breakdown, payment methods, credit decision, cashier identity, shop identity, requested receipt policy. | `src/services/syncManager.ts`, `server/routes/sync.ts`, `saleService.ts` | Offline sale → change tax/profile/payment settings → sync still posts with the snapshot; audit records `SYNC_SNAPSHOT`. |
| 2.2 | Define the period-lock policy for late offline sales. Recommended: a completed offline sale is a `LATE_OFFLINE` replay, accepted into its real date even if the month was locked, with an adjustment + audit + reconciliation report. Get accountant sign-off. Alternative: block period close while the device has pending sales (not reliable). | `fiscalPeriodService.ts`, `sync.ts`, `register_session_adjustments` | Locked month + queued offline sale → posts with `LATE_OFFLINE`; report shows it; manual new sale in the locked month still 409. |
| 2.3 | Make the outbox atomic. Wrap local wallet/stock mutation and queue insert in one Dexie transaction; roll back on failure. | `syncManager.ts`, `clientDb.ts` | Fault-inject queue add failure → wallet/stock unchanged, operator sees an error; no orphan queue. |
| 2.4 | Stop `pullMasterCatalog` from overwriting pending state. Do not clear tables while pending > 0, or reapply pending deltas and expose a “pending” badge. | `syncManager.ts`, `App.tsx` | Offline sale pending → reconnect → pull → local wallet/stock still reflect the sale; no overspend. |
| 2.5 | Reconciliation UI: failed items can be retried, edited, voided or force-posted by a MANAGER with a reason. No silent limbo. | `src/components/shared/Header.tsx` or new `SyncReviewModal`, `server/routes/sync.ts` | A tax/credit/payment rejection shows the reason and offers manager resolution; every action is audited. |
| 2.6 | Offline register close/Z. Queue `REGISTER_CLOSE` with counted cash, or allow a local provisional Z; server reconciles late close and records `register_session_adjustments`. | `SessionModal.tsx`, `syncManager.ts`, `sync.ts`, `register.ts` | Shop offline at closing → counted cash saved, provisional Z printed, close syncs later; original close event is not deleted. |
| 2.7 | **Done (`2667746`).** Offline receipt/invoice policy. Receipt: device-prefixed permanent range. Invoice: block A4 issuance offline. | `ReceiptPrintModal.tsx`, `InvoicePrintModal.tsx`, `documentNumbering.ts` | Offline invoice cannot produce a number absent from `document_sequences`; receipt reprint resolves to the final number; test both. |
| 2.8 | Credit limit offline: check cached exposure at checkout, block or require manager override; server accepts the recorded decision in SYNC. | `src/utils/cart.ts`, checkout components, `saleService.ts` | Over-limit offline sale is blocked or explicitly accepted; sync never leaves it in retry limbo. |
| 2.9 | Multi-device/multi-tab: per-device queue id, BroadcastChannel or storage lock, idempotent flush; server dedupe by device + request id. | `syncManager.ts`, `clientDb.ts`, `sync.ts` | Two tabs flush the same queue → one sale; two devices offline → both sync without duplicate receipts. |
| 2.10 | PWA durability: verify/request persistent storage, warn when denied, show queue age and last sync. | `main.tsx`, `Header.tsx` | Denied persistence shows a warning; queue age visible. |

**Exit criteria:** 72-hour offline scenario passes end-to-end (sale, wallet,
credit, container, cash movement, close, sync); a completed sale is not rejected
by later settings; offline legal documents are either permanent or clearly
provisional.

**Decision recorded 2026-11-24:** offline receipts use a permanent per-device
sequence (`REC-<DEVICE>-YYYYMMDD-NNNN`). Late-sale period-lock policy still needs
accountant sign-off.

---

### Gate 3 — Legal document integrity and tax reporting (1–1.5 weeks)

| ID | Task | Files | Tests / acceptance |
|---|---|---|---|
| 3.1 | Snapshot customer and shop identity at sale/document time: name, tax ID, address, phone; store on `sales` or a `document_snapshots` table. | schema + `saleService.ts`, `sales.ts`, print modals | Rename customer/shop after sale → reprint invoice/receipt unchanged. |
| 3.2 | Snapshot product identity per sale line: product name, size label, pack label, barcode. | `sale_items` + `saleService.ts` | Rename product/pack → old receipt/invoice unchanged. |
| 3.3 | Invoice numbering by issuance year (Africa/Tunis), not sale year. | `sales.ts`, `documentNumbering.ts` | Dec 31 sale invoiced Jan 2 → `FAC-<current-year>-...`; sequence has no cross-year gap. |
| 3.4 | Z report tax from frozen sale/refund breakdowns; remove 19% constant. | `register.ts`/`registerService.ts`, `SessionModal.tsx` | 13% and mixed-rate session prints correct Z VAT. |
| 3.5 | Customer/register reports use `refunds.refunded_ht`/`refunded_tva`, not `/1.19`. | `reports.ts` | 13% refund fixture matches; no 1.19 in SQL. |
| 3.6 | Legal archive reads snapshots; re-running it later produces the same payload/hash for the same period. | `exports.ts` | Golden archive test: rename data after period, archive hash unchanged. |
| 3.7 | Credit-note print policy: either refunds require ADMIN, or the refunding cashier can print the avoir they created; audit. | `creditNotes.ts`, `RefundModal.tsx`, `SalesHistoryTab.tsx` | Chosen policy test: cashier allowed/denied; avoir printable. |
| 3.8 | Period-lock guard for invoice/credit-note/BL cancellation and other legal status changes. | `sales.ts`, `creditNotes.ts` | Cancel a legal document in a locked month → 409 unless explicitly reopened. |

**Exit criteria:** an issued document can be reproduced byte-for-byte from
snapshots; tax reports are correct for 7/13/19/mixed; the archive is reproducible.

---

### Gate 4 — Money controls, treasury and manufacturing (1–2 weeks)

| ID | Task | Files | Tests / acceptance |
|---|---|---|---|
| 4.1 | **Done (`1d2fc57`, `9a2d29e`).** Channel-aware wallet/debt cash. POS cash creates a register `CASH_IN` linked to the open session; back-office cash is a money/cash-flow record with no register movement; non-cash is a money record only. Back-office entries are ADMIN only. | `customers.ts`, `registerService.ts`, `accounting.ts`, UI modals, schema | POS cash reconciles in Z; back-office cash does not; each economic inflow is counted once; source/channel/link present; duplicate retry creates one row. |
| 4.2 | **Done (`2667746`, `c34100a`).** Cheque/traite is a customer receivable from the sale until `ENCAISSE`; a bounce leaves the debt open. Manual debt repayments by cheque require a RECEIVED paper. Cash-flow counts instruments only at clearance. | `commercialPaper.ts`, `debtService.ts`, `accounting.ts` | Bounce keeps the receivable; re-deposit/clear settles it; cash-flow report matches. |
| 4.3 | **Done (`2667746`).** Optional POS price/discount approval (`pos_price_approval_enabled`, default off) requires ADMIN; overrides are audited. | `saleService.ts`, `sales.ts`, `settings.ts`, checkout UI | CASHIER blocked when enabled; ADMIN succeeds; audit row. |
| 4.4 | **Done (`f21904f`).** Refund tender policy: original tender or manager override; no cash refund of card/transfer without approval. | `sales.ts`, `RefundModal.tsx` | Card sale cash refund requires approval; cash sale unchanged. |
| 4.5 | Purchase edit/cancel: void with reason, period guard, stock/debt reversal, audit; never delete. | `suppliers.ts` | Wrong supplier/amount can be voided; stock/debt reconcile; row remains. |
| 4.6 | **Done (`4442bf8`).** Inventory adjustment reversal instead of delete; keep the journal append-only. | `inventory.ts` | Delete endpoint becomes reverse; movement ledger contains both rows. |
| 4.7 | **Done (`8b2fdbd`).** Packaging role enum/flag; backfill from categories (English + French synonyms); double-count guard uses the flag. | `raw_materials` schema, `costingService.ts`, migration | “Flacon/Bouchon/Étiquette” + packaging BOM → 400; costing table unchanged for valid cases. |

#### 4.1.1 Channel model (owner decision, 2026-11-23)

Every wallet top-up and customer debt payment must carry:

- `channel`: `POS` or `BACKOFFICE`.
- `payment_method`: `CASH`, `CARD`, `TRANSFER`, `CHEQUE`, `WALLET` (as applicable).
- `register_session_id`: required when `channel=POS` and `payment_method=CASH`; null otherwise.
- `cash_movement_id`: the linked `register_cash_movements` row when POS cash; null otherwise.
- `source_type`/`source_id`: unique link to the wallet transaction/payment; one economic
  inflow per source.
- `actor`: the authenticated cashier/manager; no client-supplied actor.

Rules:

1. **POS + CASH** → insert `register_cash_movements` `CASH_IN` with a dedicated
   `movement_type` (`WALLET_TOPUP` / `DEBT_PAYMENT`) in the same transaction as the
   wallet/payment row. The Z expected cash includes it.
2. **POS + non-cash** → no register movement; money record only.
3. **BACKOFFICE + CASH** → no register movement; money record with
   `channel=BACKOFFICE` / `source=BACKOFFICE_CASH`. The back-office cash is an
   owner cashbook entry, not drawer cash; show a separate “back-office cash
   received” total. A dedicated cash-location ledger (drawer/safe/bank) is
   optional until the owner needs to reconcile the safe physically.
4. **BACKOFFICE + non-cash** → no register movement; money record only.
5. **Supplier debt paid in cash from the back-office** → same as 3 (money record,
   no drawer movement); there is no POS supplier-payment path.
6. The cash-flow report counts the wallet/payment record once; it must **not** also
   count the linked `register_cash_movements` row. Add a reconciliation test:
   `sum(money records) == cash-flow inflow for these categories`.
7. Back-office cash entries require ADMIN/MANAGER; a CASHIER token must not create
   them.
8. If POS wallet/debt actions are offered offline, queue `WALLET_TOP_UP` /
   `CUSTOMER_PAYMENT` with `channel=POS` and the session, and reconcile the drawer
   when the queue flushes. If that is not implemented in this gate, hide the
   actions offline rather than recording cash with no drawer trace.
9. Legacy rows get `channel=LEGACY_UNKNOWN` and no movement; report them so they
   are not mistaken for reconciled cash.

**Exit criteria:** no cash leaves the drawer without a movement; back-office cash
is deliberately outside the drawer and visible as such; the same economic inflow
is never counted twice; a cashier cannot create back-office cash entries.

---

### Gate 5 — Release engineering and productization (2–3 weeks)

| ID | Task | Files | Tests / acceptance |
|---|---|---|---|
| 5.1 | CI pipeline: `npm ci`, `tsc -b`, `vitest`, `playwright`, `build`, `npm audit --omit=dev`; per-job isolated DB; fail on P0 tests. | `.github/workflows/ci.yml` | Green on a clean clone; concurrent jobs do not share a DB. |
| 5.2 | Server release artifact or explicit runtime contract. Preferred: compile/package the server and run `node dist/server/index.js`; if keeping `tsx`, pin Node and install dev deps explicitly. | `package.json`, `scripts/build-server.ts` or docs | `npm ci --omit=dev` either works or fails with a clear preflight; no surprise runtime. |
| 5.3 | Installer/appliance: preconfigured Linux mini-PC image or one-file installer (Node, service, dirs, backup mount, TLS/tunnel). | `installer/` or `deploy/` | Non-technical operator installs from scratch in <30 min; docs verified on a clean VM. |
| 5.4 | Windows decision: support it or sell the appliance. Do not half-support. | docs + scripts | Decision recorded; no unsupported Windows claim. |
| 5.5 | Android release: keystore, `signingConfigs`, AAB, versioning, update path; remove `allowBackup` or exclude tokens. | `android/app/build.gradle`, `AndroidManifest.xml`, docs | Signed release installs; upgrade preserves data; backup does not expose tokens. |
| 5.6 | Backup/restore hardening: off-machine copy required for go-live, restore blocked with open sessions, pre-restore snapshot, optional encryption. | `backupService.ts`, `backup.ts`, runbook | Restore with open session → 409; offsite copy verified; encrypted archive documented. |
| 5.7 | Health readiness: actual DB write/`quick_check`, backup age, disk; no host path leakage. | `server/index.ts` | Read-only/full DB → 503; healthy → 200. |
| 5.8 | Support bundle: build ID, counts, health, last UI error, audit head, no secrets. | scripts/UI | Bundle generated and reviewed for leaks. |
| 5.9 | Performance/scale: pagination for products/customers/sales, remove N+1, split main bundle. | routes/UI | 10k SKU fixture loads within target; main chunk <400 kB gzip goal. |
| 5.10 | Accessibility: focus trap/dialog roles for checkout/session/refund/security modals; enable zoom; reduce sub-12px backoffice text. | shared modals, `index.html` | Keyboard-only E2E; axe/manual check; no zoom block. |
| 5.11 | Import/user manual/license: CSV/Excel import for products/customers/suppliers/opening balances; French cashier cheat sheet; LICENSE/EULA/third-party notices. | new import UI/API, `docs/manual/`, `LICENSE` | A shop can migrate a sample Excel; a new cashier completes a sale from the cheat sheet. |

**Exit criteria:** one command/CI gate; a non-technical operator installs; Android
is release-signed; backups are offsite by default; a support bundle exists.

---

### Gate 6 — Legal/compliance and market decisions (parallel, external)

| Item | Owner | Exit criterion |
|---|---|---|
| Legal register rows | Accountant/lawyer | Signed with name/date/source |
| TEJ rates/codes/base/period | Accountant + DGI portal | Accepted test declaration + reference |
| TTN e-invoicing scope/timeline | Accountant/lawyer | Written decision: in scope / not in scope / date |
| NACEF cash-register certification | Accountant/lawyer | Written decision: required / not required |
| Invoice/ticket/BL/avoir mentions and retention | Accountant/lawyer | Configured, printed sample approved |
| Cash rounding policy | Owner + accountant | Setting + receipt behavior approved |
| Arabic/RTL | Owner | In/out of target segment |
| Lot/expiry | Owner | Required for target goods or explicitly out |

No marketing claim of “compliant”, “certified” or “legal” until this gate is
signed.

---

## 4. Sequencing and dependencies

```
Gate 0 (stop-ship)
   ├─ 0.1 default PINs
   ├─ 0.2 auth change
   ├─ 0.3 hardware auth
   └─ 0.4 blind count
        ↓
Gate 1 (identity/permissions/device credential)
        ↓
Gate 2 (offline continuity) ── depends on device credential + auth
        ↓
Gate 3 (legal docs/tax) ────── can start after 0.1/0.2, parallel with Gate 2
        ↓
Gate 4 (money controls/manufacturing) ── after Gate 1 (approvals need roles)
        ↓
Gate 5 (release engineering) ── CI can start immediately; installer after Gate 2
        ↓
Gate 6 (legal) ── external, parallel from day 1
```

**Do not reorder Gate 1 before Gate 0.** The default PIN and master escalation
make every other permission meaningless.

---

## 5. Migration and rollback strategy

1. **Every schema change is additive** (`ensureColumn`/new tables/backfills).
   No table rebuild unless unavoidable; if used, copy + rename with FK off in a
   transaction and a post-check.
2. Add a small `app_migrations` table (or `PRAGMA user_version`) and a migration
   runner; stop relying only on `ensureColumn` silent catches.
3. **Take a pre-migration snapshot automatically** before any startup migration
   that is not a pure `CREATE TABLE IF NOT EXISTS`; keep the last 5.
4. Run every migration on a copy of the production DB first (`ops:preflight`),
   compare core row counts and a smoke sale.
5. Backfill new snapshot/role/package columns with a marker:
   `snapshot_source = 'BACKFILL_CURRENT'` for old rows, so an auditor knows which
   documents are reconstructed and which are frozen at issuance.
6. Rollback: code rollback is preferred; schema additions are backward-compatible.
   If a migration must be reversed, restore the pre-migration snapshot after all
   sessions are closed.
7. Revoke all sessions on any auth migration; force re-login.
8. Feature flags only for rollout, not for correctness: `REQUIRE_AUTH`,
   `HARDWARE_LOCAL_ONLY`, `OFFLINE_SNAPSHOT`. Remove flags after one release.

---

## 6. Test strategy

### Security test matrix
- Every mutating route unauthenticated → 401 (enumerate routers).
- Role matrix: ADMIN/MANAGER/CASHIER × each route → expected.
- `0000`/`1234` → 401 on a fresh install and after migration.
- PIN→master change → 403.
- Expired/revoked/device token → 401.
- Hardware from non-local/unauth → 401/403.
- Blind-count response cannot reconstruct expected.
- CSRF/origin and lock behavior after the auth gate.

### Money/tax golden matrix
- TTC sale at 19%, 13%, 7%, 0%, mixed lines.
- Global discount + partial/full refund.
- Split tender: cash/card/cheque/traite/transfer/wallet/credit.
- Z report, VAT return, sales-by-customer/register.
- Wallet top-up/debt payment: POS cash → register CASH_IN + Z; back-office cash →
  money record only; non-cash → money record only; one inflow per source; cashier
  forbidden from back-office cash.
- Bounced cheque/traite → receivable → re-clear.
- Price override/refund approval thresholds.

### Offline scenario matrix
- 1h, 13h, 24h, 72h offline.
- Tax rate/profile changed while offline.
- Payment method disabled while offline.
- Cashier deactivated while offline.
- Credit limit reduced/exceeded while offline.
- Session closed/period locked while offline.
- Queue insert failure / quota exhaustion.
- Duplicate flush / two tabs / two devices.
- Clock skew and midnight rollover.
- Late close + late sale + reprint.

### Legal document matrix
- Product rename, customer rename, shop legal identity change.
- Pack label change.
- Invoice issued in a different year than the sale.
- Invoice/BL/avoir cancellation in a locked period.
- Archive regenerated after data changes.
- Credit-note print by cashier vs admin.

### Ops
- Clean clone → `npm ci` → `tsc` → tests → build.
- Restore drill on a copy.
- Offsite backup + checksum.
- Installer on a clean VM.
- Android release upgrade.
- Health ready with read-only DB/full disk.

---

## 7. Rollout plan

1. **Branch:** `hardening/2026-11` (one PR per gate, small commits).
2. **Staging:** copy of the production DB, same OS/Node; run migrations and the
   full gate.
3. **Pilot:** one owner-operated shop, loopback-only, daily offsite backup,
   written “no legal compliance” pilot agreement.
4. **Canary week:** monitor health, sync review count, negative stock, cash
   variance, backup success, support tickets.
5. **Second shop:** only after Gate 5 installer/manual/import and a signed UAT.
6. **Rollback:** previous commit + pre-migration snapshot; keep the previous
   systemd unit and build ID.

**Do not** deploy Gate 1 auth to a shop without first setting a master password
and testing the device credential; a lockout is worse than an insecure pilot.

---

## 8. Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Removing default PINs locks out an existing shop | High | Migration preserves master login; force a PIN reset; test on a DB copy |
| Global auth gate breaks PWA/Android/offline sync | High | Device credential first; staged `REQUIRE_AUTH`; E2E on real device |
| Late offline sale in a locked period violates accounting policy | High | Accountant decision + `LATE_OFFLINE` audit/report; no silent bypass |
| Snapshot sync creates wrong tax/total | High | Golden matrix, freeze at queue, compare client/server totals |
| Offline close/Z complexity | High | Provisional close + server reconciliation; keep original close event |
| Document snapshots increase storage | Low | Text columns only; monitor DB size |
| POS/back-office cash double counting | High | One unique source link; cash-flow excludes linked register movements; reconciliation test |
| Back-office cash not physically located | High | Separate owner cashbook/location; never include in Z; report it separately |
| CI flakiness slows delivery | Medium | Isolated DB per job, serialize SQLite, retries only for infra |
| Installer/Windows scope creep | High | Appliance-first decision; Windows only if a paying segment requires it |
| Legal sign-off delays | High | Start Gate 6 now; do not block engineering, but do not sell as compliant |
| Owner pressure to add features | High | Gate rule: no new features while P0/P1 open |

---

## 9. Effort estimate

Assumes one senior full-stack engineer + part-time QA/accountant.

| Gate | Effort | Calendar |
|---|---|---|
| 0. Stop-ship | 3–5 days | week 1 |
| 1. Identity/permissions/device credential | 8–10 days | weeks 1–3 |
| 2. Offline continuity | 10–15 days | weeks 3–5 |
| 3. Legal documents/tax | 7–10 days | weeks 3–6 (parallel) |
| 4. Money controls/manufacturing | 7–10 days | weeks 5–7 |
| 5. Release engineering | 10–15 days | weeks 6–10 |
| 6. Legal/compliance | external | weeks 1–12+ |

**Pilot-ready:** Gate 0 + 1 + 2 + 3 ≈ **5–8 weeks** for one engineer.
**Sale-ready:** + Gate 4 + 5 + signed Gate 6 ≈ **10–14 weeks**.
**Compliant:** not a date until the legal register is signed.

With two engineers and a QA, compress the engineering gates by ~35–45%; legal
does not compress.

---

## 10. Decisions needed before starting

1. **Auth model:** resolved 2026-11-24 — 7-day cashier bearer plus a 90-day revocable cashier-only device token; ADMIN/master remains 12h with a 15-minute idle cutoff.
2. **Manager role:** add `MANAGER` now (recommended) vs ADMIN/CASHIER only.
3. **Late offline sale in a locked period:** implemented 2026-11-24 as a marked
   `SALE_SYNCED_LATE`/`late_offline` exception with an audit entry and
   `GET /api/reports/late-offline`; accountant sign-off is still required.
4. **Offline receipt numbering:** **resolved 2026-11-24** — permanent per-device prefix (`REC-<DEVICE>-YYYYMMDD-NNNN`) shared by online/offline sales.
5. **Wallet/debt cash:** **resolved 2026-11-23** — POS cash → register `CASH_IN`; back-office cash → money records only; non-cash → money records only.
6. **Refund tender:** **resolved** — cash refunds above the cash tendered require ADMIN; non-cash refunds can go to wallet/credit.
7. **Windows:** appliance first (recommended) vs native Windows support.
8. **Multi-tenancy:** defer (recommended); no `business_id`.
9. **Lot/expiry and Arabic:** defer unless a target segment requires them.
10. **Legal certification:** NACEF/TTN scope must be answered before any
    “compliant” sale.

**Recorded decision (2026-11-23):** wallet/debt cash is channel-based. POS cash
is a register `CASH_IN` and part of the Z; back-office cash is a money record
only (separate owner cashbook, not drawer); non-cash is money-only. This is
implemented in Gate 4.1 and tested for POS/back-office and double-counting.

---

## 11. Definition of done for every fix

- A failing test exists first (or a documented manual reproduction if the test
  harness cannot express it).
- The fix is the root cause, not a UI-only guard.
- Existing money/tax/stock invariants still pass.
- A migration/backfill is tested on a copy and has a rollback path.
- The audit/AGENTS/runbook/README claim is updated; remove the limitation only
  when the test is green.
- CI is green; no P0/P1 regression.
- The owner-facing behavior is documented (what changed, what to do).

---

## 12. Explicitly out of scope (for this remediation)

- Multi-tenant SaaS, central control plane, shared database.
- Postgres/MySQL migration.
- Full double-entry accounting.
- Payroll, restaurant tables, grocery weighing, loyalty.
- Bank API integration, payment-terminal integration.
- Cloud-only architecture.
- Rewriting the POS/back-office UI.

Those are product decisions after the pilot, not blockers for fixing the audit.
