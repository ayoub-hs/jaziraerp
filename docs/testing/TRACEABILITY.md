# Traceability — AGENTS.md gotchas and 2026-11-23 fix log

Each row is a claim from `AGENTS.md` ("Verified gotchas") or
`docs/audit-2026-11-23/10_FIX_LOG.md`, tagged with the test that proves it in
this repo. `PARTIAL` means the test proves the core path but not every branch
listed in the bullet; `NONE` means no executable proof exists (policy, legal
sign-off, physical hardware or an operational script).

## AGENTS.md verified gotchas (52)

| # | Claim | Proving test(s) | Status |
|---|---|---|---|
| 1 | Settings is a sub-railed page, each section saves its own keys, `?section=` survives reload | `SettingsTab.test.tsx`, `settings.test.ts`, e2e `04` | PROVEN |
| 2 | Z close commits before external backup; `OK/FAILED/DISABLED`; failure never rolls back | `registerBackup.test.ts`, `backup.test.ts` | PROVEN |
| 3 | `/backoffice` shell loads v2 data and renders lazy tabs | `Backoffice.moduleGating.test.tsx`, `Backoffice*.test.tsx`, e2e `04` | PROVEN |
| 4 | `/` mounts PosV2/PosApp; bootstrap or sync pull; sales to `/api/sales` or sync flush | `PosV2.test.tsx`, e2e `03`/`08`/`09`/`11` | PROVEN |
| 5 | Theme tokens, `jazira_theme` dark default, no-flash boot | `theme.test.ts`, `AppearanceSettingsPanel.test.tsx` | PROVEN |
| 6 | Portal is separate; only write is `POST /api/portal/orders`, hashed rotating token, idempotent | `portalIngest.test.ts`, `orders.auth.test.ts`, `modules.registry.test.ts` | PROVEN |
| 7 | Back-office tabs addressable at `/backoffice/<tab>`; reload catch-all | e2e `04` | PROVEN |
| 8 | Per-SKU stock policy; `BLOCK` only online; negative sale flagged/audited | `stockPolicy.test.ts`, new P12 | PROVEN |
| 9 | `getDb(customPath)` never replaces the singleton; tests must use `getDb()` | `server/db/index.test.ts` | PROVEN |
| 10 | `BackupService` writes `cwd/backups`; `DATABASE_PATH` drives restore | `backup.test.ts`, `registerBackup.test.ts`, e2e E13 | PROVEN |
| 11 | Vite `changeOrigin` origin check | `cors.test.ts` | PROVEN |
| 12 | API-wide write lock, cross-site rejection, `no-store`, allowlist | `apiSecurity.test.ts`, `apiAuth.test.ts` | PROVEN |
| 13 | Per-install modules; `enabled_modules=[]` core-only; missing fails closed; UI-only bookshop/reseller | `modules.test.ts`, `coreOnlyRoutes.test.ts`, `moduleGuard.test.ts`, new E11 | PROVEN |
| 14 | Module gates are surface/write gates, not data-path gates | `moduleGateAudit.test.ts` | PROVEN |
| 15 | Cheque/traite are receivables until clearance; one ticket; cash-flow at clearance | `chequeReceivable.test.ts`, `instruments.hardening.test.ts`, new P06 | PROVEN |
| 16 | Receipt numbers per device; server keeps valid unique client number | `sync.parity.test.ts`, `deviceIdentity.test.ts`, `PosV2.test.tsx`, new e2e `12` | PROVEN |
| 17 | Pre-v2 bootstrap/payload fails safely and never wipes the SKU mirror | `syncManager.test.ts`, `PosV2.test.tsx` | PROVEN |
| 18 | Offline DB v6 mirrors/outbox/receipt counter; optimistic stock preserved | `syncManager.test.ts` | PROVEN |
| 19 | `pos_price_approval_enabled` blocks cashier override/discount; ADMIN audited | `saleApproval.test.ts`, new P07 | PROVEN |
| 20 | Tender policy, cash always on, invalid fails closed, sync accepts device policy | `paymentMethods.test.ts`, `sales.hardening.test.ts`, `sync.parity.test.ts` | PROVEN |
| 21 | Wallet/debt cash channel-scoped; POS cash is one CASH_IN; back-office cash not in drawer | `walletCashChannel.test.ts`, new P04 | PROVEN |
| 22 | Admin writes/reads require the role matrix; sensitive reads stripped for cashiers | `apiAuth.test.ts`, `readAuth.test.ts`, `securityBusinessLogic.test.ts`, new E12 | PROVEN |
| 23 | Phase B legal values gated by the unsigned legal register | docs only (no executable proof) | OUT-OF-SCOPE |
| 24 | Tax tables + `products.tax_profile_id` ensureColumn order | `schema.test.ts`, `tax.test.ts` | PROVEN |
| 25 | Sale prices TTC; VAT per line after pro-rata discount; frozen at checkout | `sales.test.ts`, `goldenFixtures.test.ts`, new P02/P11, oracle | PROVEN |
| 26 | Purchase costs HT; TTC payable; recoverable not landed; non-recoverable landed; timbre payable only | `tax.test.ts`, `batchCost.test.ts`, new E02 | PROVEN |
| 27 | `skus.packaging_role`; packaging is a BOM component, no double count | `packaging.test.ts`, `costingService.test.ts` | PROVEN |
| 28 | AVF immutable atomic sequence; proportional reversal; debt first then credit | `purchaseReturns.test.ts`, new E03 | PROVEN |
| 29 | Cash refund cap; beyond it ADMIN required | `refunds.test.ts`, new P09 | PROVEN |
| 30 | Every refund inserts one avoir with snapshots/reference/tax | `refunds.test.ts`, `documentLifecycle.test.ts`, new P09 | PROVEN |
| 31 | Invoice `FAC-YYYY-NNNN` on demand, atomic, preview does not issue | `documentLifecycle.test.ts`, new P13 | PROVEN |
| 32 | Legal documents never deleted/renumbered; admin cancel with reason and fiscal guard | `documentLifecycle.test.ts`, new P13 | PROVEN |
| 33 | BL numbers via `document_sequences`; seeded from existing BLs | `deliveryNotes.test.ts`, new P13 | PROVEN |
| 34 | Adjustment DELETE is a linked reversal, double reversal refused | `inventoryReversal.test.ts`, new E05 | PROVEN |
| 35 | Fiscal locks per `YYYY-MM`, every write guarded, offline replay exception | `fiscalLockMatrix.test.ts`, new E10 | PROVEN |
| 36 | Legal document reads ADMIN-only, scoped avoir read for the refunding cashier | `readAuth.test.ts`, `documentLifecycle.test.ts`, new E12 | PROVEN |
| 37 | TEJ files immutable (SHA-256), pending action, rectificative | `tejLifecycle.test.ts`, `withholding.test.ts` | PROVEN |
| 38 | RS7 code/rate binding; checked at export | `withholding.test.ts`, new E09, oracle `RS7_RATES` | PROVEN |
| 39 | Withholding reference explicit/unique, MF category, CRS fallback | `withholding.test.ts`, `tunisianMf.test.ts`, `WithholdingView.test.tsx` | PROVEN |
| 40 | Supplier credit FIFO, no cash, carried forward, statement reconciliation | `supplierCredit.test.ts`, new E03 | PROVEN |
| 41 | Supplier TEJ defaults and RS certificate from purchase | `suppliers.test.ts`, `withholding.test.ts`, new E09 | PROVEN |
| 42 | `ops:preflight`, `ops:restore-drill`, runbook | `npm run ops:restore-drill` now green (fixed); preflight not run in this campaign | PARTIAL |
| 43 | `BACKUP_DIR`, `/health`, `/health/ready` write probe/backup age/disk | `readiness.test.ts`, `backup.test.ts` | PROVEN |
| 44 | E2E dedicated seeded DB 3012 + Vite 5176, never live | `playwright.config.ts`, `e2e/global-setup.ts`; this campaign ran it | PROVEN |
| 45 | No legacy compatibility shims for pre-B3 sales/TEJ | code review; no test (policy) | OUT-OF-SCOPE |
| 46 | `device_tokens` 90-day sliding, revocable, cashier-only; survives bearer expiry | `adminSession.device.test.ts`, `authSession.test.ts`, new P10/E12 | PROVEN |
| 47 | Offline late sale/close in a locked month marked/audited; online backdating refused | `sync.parity.test.ts`, new P11/E10 | PROVEN |
| 48 | Outbox is one IndexedDB transaction; fallback restores wallet | `syncManager.test.ts` | PROVEN |
| 49 | Purchase void = full AVF + `voided_at`, never delete | `purchaseReturns.test.ts`, new E03 | PROVEN |
| 50 | `ops:backfill-snapshots` dry-run default, `BACKFILL_CURRENT` marker | `documentSnapshotBackfill.test.ts` | PROVEN |
| 51 | Support bundle ADMIN-only and path/token free; health ready write probe | `support.test.ts`, `readiness.test.ts` | PROVEN |
| 52 | Restore refuses open sessions; tokens/sessions revoked after restore | `backup.test.ts`, new E13 | PROVEN |

## 2026-11-23 fix log (Gate 0 → Gate 6)

| Commit / row | Proving test(s) in this repo | Status |
|---|---|---|
| `bc86ebd` no seeded cashiers; first-run ADMIN | `auth.test.ts`, `authSession.test.ts`, `seed.test.ts` | PROVEN |
| `915aba6` master change requires ADMIN + current master | `auth.test.ts` | PROVEN |
| `8b3f3f6` hardware session guard | `hardware.test.ts`, `apiAuth.test.ts` | PROVEN |
| `6b7c92c` blind count on every open payload | `register.hardening.test.ts`, new P01 | PROVEN |
| `daa16ae` interim X redaction | `register.hardening.test.ts` | PROVEN |
| `c2ef2f1` app-wide write gate | `apiSecurity.test.ts`, `apiAuth.test.ts` | PROVEN |
| `be7b3dd` role TTLs | `authSession.test.ts` | PROVEN |
| `1614239` sale attribution | `sales.test.ts`, new P10 | PROVEN |
| `e9df128` public order creation | `orders.auth.test.ts` | PROVEN |
| `08fd992`/`15f1773` read authorization | `readAuth.test.ts`, `securityBusinessLogic.test.ts` | PROVEN |
| `2508ebb` offline credit limit | `syncManager.test.ts` | PROVEN |
| `c3acb55` deactivated cashier sync | `sync.parity.test.ts` | PROVEN |
| `1a16537` no catalogue pull with pending outbox | `syncManager.test.ts` | PROVEN |
| `21611e8` frozen line tax snapshot | `sync.parity.test.ts`, new P11 | PROVEN |
| `7aaff6c` no A4 invoice for unsynced sale | `InvoicePrintModal.test.tsx`, `PosV2.test.tsx` | PROVEN |
| `265b4a2` offline close replay | `sync.parity.test.ts`, new P11 | PROVEN |
| `0f6aa43` close audit hash | `register.hardening.test.ts` | PROVEN |
| `2667746` per-device receipts | `sync.parity.test.ts`, `deviceIdentity.test.ts` | PROVEN |
| `c04cb52` client receipt date match | `sync.parity.test.ts` | PROVEN |
| `c1cd24f` invoice issuance year | `documentLifecycle.test.ts` | PROVEN |
| `9eace01` reports use frozen refund tax | `reports.test.ts`, `goldenFixtures.test.ts` | PROVEN |
| `f31f7be` Z uses frozen VAT | `register.hardening.test.ts` | PROVEN |
| `84420cc` document snapshots | `documentLifecycle.test.ts`, new P11 | PROVEN |
| `1d2fc57` wallet/debt cash channel | `walletCashChannel.test.ts`, new P04 | PROVEN |
| `9a2d29e` back-office cash ADMIN | `walletCashChannel.test.ts`, new E12 | PROVEN |
| `8b2fdbd` packaging role | `packaging.test.ts` | PROVEN |
| `f21904f` cash refund cap | `refunds.test.ts`, new P09 | PROVEN |
| `4442bf8` adjustment reversal | `inventoryReversal.test.ts`, new E05 | PROVEN |
| `2667746` cheque/traite receivable, approval | `chequeReceivable.test.ts`, `saleApproval.test.ts` | PROVEN |
| `c34100a` INSTRUMENT_REQUIRES_PAPER | `instruments.hardening.test.ts`, new P06 | PROVEN |
| `a4aaf29` cleared instrument when debt paid | `chequeReceivable.test.ts`, new P06 | PROVEN |
| `6b1529e` blind X, master min, idle timeout, restore OPEN_SESSIONS | `register.hardening.test.ts`, `authSession.test.ts`, `backup.test.ts` | PROVEN |
| `6b1529e` outbox one transaction, late offline, review void | `syncManager.test.ts`, `sync.parity.test.ts` | PROVEN |
| `6b1529e` cancellation period guard, scoped avoir read, AVF void, unique supplier invoice, backfill | `documentLifecycle.test.ts`, `purchaseReturns.test.ts`, `documentSnapshotBackfill.test.ts` | PROVEN |
| `6b1529e` roomy restore, readiness probe, support bundle, CSP theme boot, PWA cache, hardware local only | `backup.test.ts`, `readiness.test.ts`, `support.test.ts`, `pwa.test.ts`, `hardware.test.ts` | PROVEN |
| `9f94871` CI workflow | workflow file only; first GitHub run still pending | NONE (CI) |

## NONE backlog closed by this campaign

- POS sale and purchase audit rows: D-02.
- Bundle component stock and bundle refund: D-01.
- Full supplier credit application: D-03.
- Production value conservation: D-04.
- Half-millime rounding: D-05.
- Stock cache/ledger drift: D-06.
- Refund/AVF stock valuation: D-07.
- Restore drill script: D-08.
- Double-submit checkout: D-09.

## Remaining NONE / manual

- Legal register sign-off, TEJ legal correctness and accountant sign-off:
  the tests prove the implemented rules, not legal compliance.
- Physical printer, drawer, USB/Bluetooth scanner, camera decoding, Android
  release signing: manual verification by the owner.
- `ops:preflight` was not exercised against the live DB in this campaign.
- CI's first GitHub run is still pending.
