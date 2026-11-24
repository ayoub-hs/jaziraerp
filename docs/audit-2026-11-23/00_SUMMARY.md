# Deep Production Audit — Jazira ERP / POS

**Audit date:** 2026-11-23  
**Scope:** server, money/stock paths, offline sync, auth/security, legal documents, Tunisia compliance, operations, UX, tests, and commercial readiness.  
**Method:** full read of the core paths, targeted probes on throwaway databases, full test suite, type-check, build, invariant harness, restore drill, Playwright E2E, production dependency audit.  
**No production data or source files were modified.** Uncommitted `PaymentsSettingsPanel` / `Backoffice` / `adminSession` work was not touched. Probes used `/tmp/opencode/*.sqlite`.

> **Status update — 2026-11-24:** this document is the original audit snapshot.
> The stop-ship items and the 2026-11-24 hardening pass are implemented and
> tested; see `docs/audit-2026-11-23/10_FIX_LOG.md` and `AGENTS.md` for the
> current truth. Remaining work is the `MANAGER` role decision, accountant
> sign-off for the late-offline policy, cash rounding, pagination/bundle and
> accessibility cleanup, off-machine backup by default, installer/Windows/
> Android release/manual/import/LICENSE and the first CI run. The legal register
> is still unsigned; do not claim compliance.

---

## 1. Verdict

**Engineering quality: strong. Production product: not yet.**

This is a serious ERP, not a demo. The money math, frozen tax breakdowns, idempotency, offline outbox, backup/restore drill, fiscal locks, credit notes, TEJ snapshots, module model, and documentation are better than most small-shop ERPs. The full suite is green: **200 test files / 1,370 tests**, **14/14 Playwright**, `tsc -b` exit 0, build exit 0, 5/5 invariant seeds, restore drill passed.

But there are **five stop-ship defects** and several product-level gaps that make “sell this to a Tunisian shop as production-ready” unsafe today.

| Buyer / topology | Verdict |
|---|---|
| You, on the shop PC, loopback only, single owner | **Conditional pilot** after the 5 P0 fixes |
| Shop LAN / tablet / multiple cashiers | **NO-GO** until auth and permissions are fixed |
| Sold as “legal / compliant / certified” | **NO-GO** until the legal register and certification questions are signed |
| Sold as a repeatable product to arbitrary shops | **NO-GO** until installer, CI, release signing, manual and import exist |

The biggest risk is **not missing features**. It is **trust boundaries and legal continuity**: who may open the drawer, who may change a price or refund, whether an offline receipt is a legal receipt, and whether an issued document can be reproduced years later.

---

## 2. What was actually verified

| Check | Command | Result |
|---|---|---|
| Unit/integration | `npx vitest run` | **200 files / 1,370 tests passed**, exit 0 |
| Type-check | `npx tsc -b` | exit 0 |
| Production build | `npm run build` | exit 0; main chunk 554 kB / 160 kB gzip (warning) |
| Invariants | `npm run test:invariants` | 5/5 seeds, 200 steps each, 0 failures |
| Restore drill | `npm run ops:restore-drill` | backup created, restore success, marker/product/supplier restored, integrity OK |
| E2E | `npx playwright test` | **14/14 passed**, 1.3 min |
| Runtime dependency audit | `npm audit --omit=dev` | 0 critical/high, 7 moderate (`qs` via Express, `uuid`, `glob`, etc.) |
| Dev dependency audit | `npm audit` | 2 critical (`vitest`, `tinypool`), 8 moderate; dev-only but should be updated |

The green suite is real. It also **hid a P0**: the E2E global setup logs in as `cashier-admin` with PIN `0000`, which is exactly the credential the production bootstrap seeds.

---

## 3. Scorecard

| Area | Score | Comment |
|---|---:|---|
| Money, tax, refunds, stock math | 8/10 | Thoughtful, frozen breakdowns, good tests |
| Offline architecture | 5/10 | Good outbox, but session expiry and legal numbering break the promise |
| Security / authorization | 3/10 for LAN + multi-staff; 7/10 loopback | Known default PIN and PIN→master escalation are critical |
| Legal document integrity | 4/10 | Good credit-note snapshots; invoices/BLs are live joins |
| Tunisia compliance | 4/10 | Honest register, but nothing is signed; TEJ/TTN/certification unresolved |
| Operations | 5/10 | Good runbook/backups; no CI, no installer, no auto-update |
| POS UX | 7/10 | Strong keyboard, cart durability, print isolation, mobile |
| Commercial readiness | 3/10 | No license, no Windows, no release APK, no manual, no import |
| Test/quality culture | 8/10 | Excellent tests and docs; no CI and some overstated claims |

---

## 4. P0 — Stop-ship

### P0-1. Every fresh install seeds a known ADMIN PIN (`0000`) and cashier PIN (`1234`)

**Where:** `server/db/index.ts:489-494`

```ts
insertCashier.run('cashier-1', 'Caissier Principal', '1234', 'CASHIER', now);
insertCashier.run('cashier-admin', 'Administrateur', '0000', 'ADMIN', now);
```

**Why it is critical:** `POST /api/auth/session` accepts those cashier PINs. After the owner completes setup, anyone who can reach the API can log in as **ADMIN** with `0000`.

Proved on a throwaway database:

```text
setup 200 true
login with default admin cashier PIN 0000: 200
  {"role":"ADMIN","name":"Administrateur","hasToken":true}
GET /api/backups with that token: 200
PUT /api/settings/shop with that token: 200 "Pwned"
```

This is not a legacy artifact. It is the current bootstrap, and `e2e/global-setup.ts` relies on it. The pre-2026-11-23 production runbook said “there are no default production credentials”; that was **false** for a clean install and has been corrected in `docs/operations/production-runbook.md`.

**Fix:**
1. Delete the default cashier seed. Do not create cashiers with PINs in `getDb()`.
2. On `POST /api/auth/setup`, either create the first ADMIN cashier using the PIN the owner just chose, or require the owner to create one explicitly.
3. Add a startup migration for existing installs: if `cashier-admin` / `cashier-1` still has the default PIN or a hash of it, force a reset with the master password or deactivate it.
4. Update E2E to seed its own explicit test cashier in the test DB, never in production bootstrap.
5. Add a fresh-install regression test: empty DB → setup → assert `0000` and `1234` cannot create a session.

---

### P0-2. The 4-digit register PIN can reset the ADMIN master password

**Where:** `server/routes/auth.ts:301-361` (`POST /api/auth/change`)

`current_secret` is accepted if it matches **either** `pin_hash` **or** `master_password_hash`. Then `new_password` writes `master_password_hash`. There is no ADMIN session requirement, and the endpoint is allowlisted while locked (`server/middleware/apiSecurity.ts:16-24`).

Proved:

```text
setup 200
change master using only the 4-digit register PIN: 200
login with attacker master: 200 ADMIN true
admin settings write: 200 "Taken Over"
```

The register PIN is the lower-trust credential used at the lock screen. Any cashier who knows it can take over the install.

**Fix:**
- Split the endpoints. Changing the master password requires an existing **ADMIN session** and the current **master password**.
- Changing the global PIN may require the current PIN/master, but must never set a master password.
- Remove `/api/auth/change` from the lock allowlist except for a narrowly scoped setup/repair path.
- Add a test: setup → change master with only PIN → 401/403.

---

### P0-3. Core money APIs and hardware are unauthenticated

**Where:** `server/index.ts:109-141` mounts everything with no session gate. `requireAdmin` exists only on settings, backups, cashiers, reports, legal docs, tax, fiscal, credit notes, withholding. Products, inventory, customers, suppliers/purchases, sales/refunds, register, sync and hardware are open.

**What a LAN peer can do today:**
- change a retail price or stock quantity (`PUT /api/products/:id`);
- create a cash refund on any sale (`POST /api/sales/:id/refund`);
- create a customer wallet top-up (`POST /api/customers/:id/wallet/top-up`);
- create a purchase or supplier payment;
- adjust inventory;
- open/close any register session;
- push `PRICE_STOCK_EDIT` through `/api/sync/flush`;
- **open the physical cash drawer** (`POST /api/hardware/drawer/kick`) and print (`POST /api/hardware/printer/print`).

The lock guard only blocks while `is_locked=true`. During business hours the register is unlocked, so the API is fully writable. The prior audit’s residual “no per-user identity” is still open.

**Why this is P0 for a sold product:** the documented topology includes LAN/Android/Tailscale. A cashier or a compromised shop-WiFi device is inside the trust boundary.

**Fix (single highest-leverage change):**
1. Require a bearer session on all `/api` routes except an explicit allowlist: `/api/health`, `/api/version`, `/api/auth/status|setup|unlock`, `/api/portal/orders`.
2. Keep `optionalSession` only for truly public reads if you must, and document them.
3. Require at least `requireSession` on hardware; ideally only a local device token or a cashier session tied to the open register.
4. Add a permission matrix: `ADMIN`, `MANAGER`, `CASHIER`. At minimum, price/stock/customer-credit/purchase/settings are ADMIN/MANAGER; sale/refund/register are CASHIER.
5. Add tests that unauthenticated writes return 401 and that a cashier token cannot change prices or open the drawer.

If a loopback-only single-owner install is deliberately supported, add an explicit `REQUIRE_AUTH=0` escape hatch and make the default `1` for any non-loopback binding.

---

### P0-4. The “blind cash count” is cosmetic: the API exposes every input needed to compute expected cash

**Where:** `server/routes/register.ts:21-31`, `server/services/registerService.ts:65-74`, `register.ts:125-134/147-152/182-186`, `report-x` at `register.ts:603-610`.

Only `expected_cash` is removed. The response still contains:

```text
opening_cash, cash_sales, cash_refunds, net_sales_cash, cash_in, cash_out
```

Fetched `/api/register/current` and `/api/register/sessions/:id/report-x` on a fresh session:

```text
GET /api/register/current keys:
cash_in, cash_out, cash_refunds, cash_sales, net_sales_cash, opening_cash, ...
report-x cash_breakdown:
cash_in, cash_out, cash_refunds, cash_sales, net_sales_cash, opening_cash
```

The cashier can compute `opening + cash_sales − cash_refunds + cash_in − cash_out` exactly. The E2E test `02-session-lifecycle-blind-audit.spec.ts` only checks that two labels are not visible, so it passes while the invariant is broken at the API.

This directly violates the AGENTS invariant: “expected cash amount and discrepancy must remain strictly hidden until the cashier enters the physical cash count and clicks confirm/finalize.”

**Fix:**
- For OPEN sessions, return only `session_id`, `counter_name`, `opened_at`, `opening_cash` (the cashier entered it), and non-cash tender totals if needed.
- Hide `cash_sales`, `cash_refunds`, `net_sales_cash`, `cash_in`, `cash_out` and `expected_cash` until close.
- Decide the X-report policy: either it is a pre-count report without cash components, or it is only available to ADMIN after close. It cannot both be a blind count and show the inputs.
- Add a test that sums every numeric field in the response and asserts it is impossible to reconstruct expected cash.

---

### P0-5. Offline-first stops working after the 12-hour session expires, and an offline register cannot be closed

**Where:** `src/services/adminSession.ts:54-57,70-73`, `server/services/sessionService.ts:24`, `src/App.tsx:440-449`, `src/components/shared/SessionModal.tsx:280-321`.

`getAdminSession()` clears the session when `expires_at` passes. `getCashierSession()` then returns `null`. `handleProcessSale()` throws before queuing: “Identifiez le caissier avec son code PIN…” The only cashier login path is `POST /api/auth/session`, which needs the server. After 12 hours offline, the POS is blocked.

Separately, `POST /api/register/close` has no offline queue. A shop that loses internet at closing time cannot perform the Z close; it must keep the session open until connectivity returns. The core promise in `erp-spec.md` — “Checkout must keep working fully offline” — is not met for a full day or for closing.

**Fix:**
- Introduce a device-bound offline credential or a long-lived refresh token issued at cashier login, stored hashed server-side, revocable, and accepted for sync/sales reconciliation. Do not rely on a 12h bearer token for an offline-first POS.
- Alternatively, keep a local cashier identity with a local PIN check and a grace window; never clear the operator’s ability to sell solely because the server clock passed midnight.
- Add an offline close path: queue a `REGISTER_CLOSE` operation with counted cash, or allow a local Z with a clear “provisional, to reconcile” state. The server must reconcile late closes exactly like late sales.
- Add an E2E/unit test: simulate 13h offline, attempt a sale and a close.

---

## 5. P1 — Fix before a paid or broad pilot

### 5.1 Offline sync can permanently reject a sale that already happened

`server/routes/sync.ts:199-245` calls the same `createSale()` as online. In SYNC mode it still enforces:
- active cashier (`saleService.ts:304-316`);
- credit limit (`saleService.ts:519-533`);
- disabled payment methods (`saleService.ts:482-493`);
- current tax profiles (`computeSaleTax`);
- period lock (`ensurePeriodOpen`);
- future-date checks.

If any of these changed while the device was offline, the completed sale is marked `needs_review` (`syncManager.ts:287-296`). The review UI only clears the flag and retries (`retryReviewItems`). There is no “accept as-is”, “edit”, “void” or “post to current period” path. A sale that the customer already paid for may never reach the books.

This is the central contradiction of offline-first: today’s rules cannot be applied to yesterday’s completed sale and then reject it.

**Fix:** freeze the commercial rules at queue time (tax profile/rate, tax breakdown, payment methods, cashier identity, credit decision) and make SYNC mode accept that snapshot; or explicitly allow a manager override to post the sale with an audit entry. Add a reconciliation screen with resolution actions, not just retry.

### 5.2 The offline outbox is not atomic

`src/services/syncManager.ts:156-203`:
1. debits the local wallet,
2. decrements local stock,
3. **then** adds the queue item.

If `pending_sync_queue.add()` fails (quota, private mode, IndexedDB error), the local wallet/stock are changed but no sale is queued. Wrap all three in a Dexie transaction and roll back on failure. Add a fault-injection test.

### 5.3 Offline receipts and invoices use fake legal numbers

`ReceiptPrintModal.tsx:78` prints `REC-OFFLINE-XXXX`; `InvoicePrintModal.tsx:88-89` prints `FAC-OFFLINE-XXXX` and treats it as an invoice number. When the sale syncs, the server assigns a different `REC-...` number. The customer holds a document whose number does not exist in the ledger.

For a **receipt**, a clearly marked “TICKET PROVISOIRE” may be acceptable if the policy is defined and the final ticket is reprinted. For an **invoice**, printing `FAC-OFFLINE` is not acceptable: an invoice number is a legal sequence number.

**Fix:**
- Block A4 invoice issuance while offline; print “BROUILLON” or a proforma, then issue the real invoice when online.
- For receipts, either allocate a device-specific permanent receipt range or print a provisional ticket and provide a reprint/reconciliation path.
- Add a test that an offline invoice print cannot produce a number that is absent from `document_sequences`.

### 5.4 Issued documents are not immutable

`GET /api/sales/:id` (`server/routes/sales.ts:284-335`) joins **current** `customers` and `products`; `InvoicePrintModal` and `ReceiptPrintModal` use **current** shop settings from `getShopInfo()`.

Consequences:
- rename a product → old invoice/receipt reprint changes the product name;
- change a customer address/tax ID → old invoice changes;
- change the shop’s legal name/address/tax ID → every old document reprint changes;
- change a pack label → old receipt changes.

`credit_notes` is the exception: it snapshots customer and shop. That is the right pattern. Invoices and delivery notes should follow it.

**Fix:** snapshot at sale/document time: product name + size label + pack label on `sale_items`; customer name/tax ID/address on `sales` or on the invoice; shop legal identity on the invoice/BL. Make the legal archive read snapshots. Add a test: create sale → rename product/customer/shop → reprint → original values unchanged.

### 5.5 Invoice numbering uses the sale year, not the issuance year

`server/routes/sales.ts:190`:

```ts
const year = Number(String(sale.date).slice(0, 4)) || new Date().getFullYear();
```

A sale dated 2025-12-31, invoiced on 2026-01-02, gets `FAC-2025-....` after `FAC-2026-0001` may already exist. That breaks the annual sequence and legal chronology.

**Fix:** number invoices by the issuance year in Africa/Tunis; confirm the legal rule with the accountant. Add a year-rollover test.

### 5.6 Z-report VAT is hardcoded at 19%, and two reports recompute refund tax at 1.19

- `SessionModal.tsx:1227-1230`: `baseHT = totalTTC / 1.19`; label “VENTILATION TVA (19%)”.
- `server/routes/reports.ts:78-79` and `217-218`: `SUM(ROUND(total_refunded / 1.19, 3))`.

The engine supports 7/13/19% and mixed profiles; the refunds table already stores `refunded_ht` and `refunded_tva`. These reports contradict the AGENTS invariant “never recompute historical tax from current profiles”. A shop with a 13% product gets a wrong Z and wrong customer/register reports.

**Fix:** the register close response should aggregate the frozen `sales.tax_breakdown_json` and `refunds.tax_breakdown_json` into a session tax breakdown; the Z print should render that. The reports should `SUM(refunds.refunded_ht)`/`refunded_tva`, not divide by 1.19. Add a 13% fixture test.

### 5.7 Cashier can refund to cash and cannot print the resulting avoir

Refunds are open to any caller; `RefundModal` is not admin-gated. A refund creates a legal `credit_notes` row. But `creditNotesRouter.use(requireAdmin)` (`server/routes/creditNotes.ts:9`) and `SalesHistoryTab` only shows the avoir print for admins (`:532`). A cashier can issue an avoir but cannot read or print it.

**Fix:** either require an ADMIN session for refunds (consistent with legal document reads), or allow the refunding cashier to print the avoir they just created, with an audit entry. Add a test for the chosen policy.

### 5.8 Wallet top-ups and customer debt payments bypass the cash drawer

`server/services/registerService.ts:17-18` explicitly excludes wallet top-ups from expected cash; `customers.ts:313-390` records a top-up with no payment source and no register movement. `docs/plans/decisions.md` D5 similarly says debt payments are collected outside the store and create no register movement.

If a customer hands **cash** to the cashier for a wallet top-up or a debt payment, the drawer has more cash than the Z expects. The cashier appears over; the blind count becomes noise. If the payment is bank/owner-only, the UI must enforce that and hide “cash”.

**Fix:** add a `payment_source` / `register_session_id` to top-ups and debt payments. For cash, insert a `CASH_IN` movement (or a dedicated `WALLET_TOPUP`/`DEBT_PAYMENT` movement) so the drawer reconciles. For non-cash, label the method. This is a **decision correction**, not just a code fix.

**Owner decision (2026-11-23):** the rule is channel-based, not “never in the
register”. A **POS** cash wallet top-up or debt payment is a register `CASH_IN`
and must be part of the Z. The same operation in the **back-office** is a
money/cash-flow record only, with no register movement (separate owner cashbook).
Non-cash never creates a register movement. Every entry carries channel, method,
actor, session link and a unique source so the economic inflow is counted once.
Implementation and tests are in `docs/plans/remediation-2026-11-23.md` §4.1.

### 5.9 Cheques/traites that bounce do not create a receivable

`commercialPaper.ts` supports `EN_PORTEFEUILLE → DEPOSE → ENCAISSE | IMPAYE`, but marking a customer cheque `IMPAYE` does not reopen the sale’s debt, create a customer ticket, or reverse the sale’s `check_paid`. The cash-flow report counts cheques/traites as money in at sale time (`accounting.ts`, `basis: ALL_TENDERS`).

In a cheque-heavy Tunisian B2B shop, a bounced cheque is a real receivable. Today it is a silent loss.

**Fix:** on `IMPAYE`, create a customer debt ticket for the bounced amount (unless already covered), link it to the commercial paper, and keep the sale’s historical tender unchanged. Cash-flow should count instruments only when `ENCAISSE` (and issued instruments when cleared), with portfolio totals shown separately. Add a golden test.

### 5.10 Credit limit is binding online but not checked offline, so the sale can be stuck at sync

The POS does not validate the cached customer exposure before queueing; `createSale` in SYNC does. A cashier can complete an offline credit sale above the limit, then sync rejects it. The prior audit “fixed” the offline bypass by making sync binding, but that creates an unpostable completed sale.

**Fix:** check the cached exposure at offline checkout and block/warn with a manager override; or accept the sale at sync with an explicit “over-limit accepted offline” audit entry. Do not leave it in retry limbo.

### 5.11 The packaging double-count guard only recognizes English categories

`server/services/costingService.ts:238-242` and `347-351` check:

```ts
['bottle', 'cap', 'label', 'packaging'].includes(i.material_category)
```

Raw material categories are free-form and the UI is French. “Flacon”, “Bouchon”, “Étiquette”, “Emballage” will bypass the guard. If the formulation already contains packaging and the SKU also has `product_packaging_items`, packaging is deducted twice and the unit cost is wrong.

**Fix:** add a stable `raw_materials.packaging_role` enum (`BOTTLE`, `CAP`, `LABEL`, `PACKAGING`, `NONE`) or an `is_packaging` flag, and use that for both the guard and the chemistry/packaging split. Keep category as display only. Add a French-category test.

### 5.12 Price overrides, discounts and cash refunds have no approval or reason

`createSale` accepts any `unit_price` and marks it `overridden` (`saleService.ts:404-422`); a 100% line/global discount is allowed; a cash refund is open. The sale stores the override flag, and there is a report, but no manager approval and no reason. For a multi-staff shop this is the main fraud surface: give away goods or refund cash, and the only trace is an “overridden” flag.

**Fix:** permission `SALE_OVERRIDE` / `REFUND_APPROVAL`, threshold settings, manager PIN or admin session, a reason field, and an audit entry. At minimum, block overrides/refunds for CASHIER tokens above a threshold.

### 5.13 No CI, no installer, no release Android build, no user manual, no import

- **No CI** directory; the 1,370 tests only run when manually invoked. Add GitHub Actions/GitLab CI: `npm ci`, `tsc -b`, `vitest`, `build`, `playwright`, `npm audit --omit=dev`.
- **`npm start` runs `tsx server/index.ts`**; `tsx` is a devDependency. Production installs depend on dev deps and TypeScript runtime. Build/compile the server for release or document `npm ci` including dev.
- **Android is debug-signed** (`android/app/build.gradle` has no `signingConfigs`); README builds `assembleDebug`. There is no Play Store/AAB/release update path.
- **No end-user manual**; the docs are engineering runbooks. A shop owner cannot install this from `production-runbook.md`.
- **No product/customer/supplier import**; only CSV reports export. A shop switching from Excel must type everything.
- **No LICENSE/EULA** in the repo; needed before distribution.

### 5.14 No offsite backup by default, and restore can run while sales are open

`BackupService` writes to `cwd/backups`; external backup is optional and only on Z if configured. A shop that does not configure it has no off-machine copy. The runbook says so, but the product should make it a go-live gate.

`POST /api/backups/restore` can swap the live DB while register sessions are open; in-flight requests can write to a closed handle or race the swap. Require all sessions closed (or a maintenance mode) before restore, and take a pre-restore snapshot (already done). Add a test.

### 5.15 Master password policy and idle lock

- `POST /api/auth/setup` accepts a master password of **4 characters** (`auth.ts:103`). For an admin credential that can restore the DB, this is too weak. Require at least 8–12 characters, or a passphrase, and reject common values.
- No idle auto-lock. An admin session remains on a shared POS until manual logout; a cashier can use the backoffice. Add an inactivity lock (e.g., 10–15 min) and lock on tab hide optionally.
- Bearer tokens live in `localStorage`. Acceptable for a local PWA, but XSS would steal them; no HttpOnly cookie option. Document the risk and keep CSP tight.

### 5.16 Legal/Tunisia blockers are still open

`docs/compliance/tn-2026-legal-register.md` is honest: **no row is signed**. Do not market the product as compliant. In particular:
- **Cash register certification (NACEF)** — unresolved; this can be existential for formal invoicing.
- **TTN e-invoicing** — not implemented; timeline unknown; planned module only.
- **Invoice/ticket mentions, retention, timbre, FODEC/excise on sales** — open.
- **TEJ** — one accepted PM file and a validated XML builder is progress, not a complete legal validation. Rates/codes/bases remain open.

This is not a code criticism. It is the **go-to-market gate**.

---

## 6. P2 — Before scaling to multiple shops

- **Cash-flow semantics:** `basis: ALL_TENDERS` counts cheques/traites/transfers at sale time; no clearance/bounce state, no bank reconciliation. Label it “engagements” or implement instrument clearing. (Partially overlaps 5.9.)
- **Refund by cash for card/transfer/cheque sales:** allowed by design; it is a chargeback/fraud risk. Prefer original-tender refund or a manager approval.
- **Inventory adjustment deletion:** deletes the adjustment row after reversing it. Use a reversal entry instead so the stock journal remains append-only.
- **Purchase edit/cancel:** no endpoint. A wrong supplier or amount requires a return or DB edit. Add void/cancel with audit and period guard.
- **Supplier invoice duplicate guard:** `supplier_invoice_number` is not unique per supplier; duplicate invoices can be entered.
- **Tax catalog stale offline:** `taxCatalog` caches localStorage; if a rate changes and the device is offline, the cart total and server total diverge. Snapshot the tax profile at queue time (already needed for 5.1).
- **`pullMasterCatalog` overwrites optimistic local state:** it clears products/customers even with pending queue items; the queue is not reapplied. Do not pull until the queue is empty, or reapply pending deltas.
- **No offline refunds:** refunds require the server. If offline refunds are in scope, queue them with the same reconciliation model.
- **Session table cleanup:** `cleanupExpiredSessions()` exists but is never called; `auth_sessions` grows.
- **Global lock:** `is_locked` is install-wide, not per counter; one device locking blocks all counters. Decide per-counter lock or document.
- **Health readiness:** `GET /api/health/ready` checks `SELECT 1` and directory write access, not an actual DB write. A read-only/full DB can report `db: ok`. Do a `PRAGMA quick_check`/write probe.
- **Restore body limit:** `express.json({ limit: '10mb' })` caps uploaded backups; a real DB can exceed it. Use a streaming/raw upload for restore.
- **CSP blocks the inline no-flash theme script:** `index.html` has an inline script, but CSP `script-src 'self'` has no hash/nonce. The script is blocked; light-theme users get a dark flash. Add a hash or external file.
- **PWA cache growth:** fixed `SHELL_CACHE = 'erp-shell-v1'`; old hashed assets are never purged. Use a build-versioned cache and cleanup.
- **No storage quota/persistence check:** `navigator.storage.persist()` is requested but not verified; a denied request should warn the operator.
- **Multi-tab:** no BroadcastChannel/lock; two tabs can flush the same queue and overwrite the same cart draft.
- **No pagination/N+1:** `GET /api/products/families` and catalog loads are N+1/all-rows; fine for one shop, slow at 10k+ SKUs.
- **Bundle size:** main 554 kB / 160 kB gzip; warning. Lazy backoffice is good; further split icons/print.
- **Accessibility:** 302 sub-12px occurrences in backoffice, 41 backoffice overlays without `role="dialog"`; no focus trap in most. `index.html` disables zoom (`maximum-scale=1, user-scalable=no`). POS typography is now good.
- **Arabic/RTL:** not supported. French-only is fine for a pilot; Arabic is a market expansion decision.
- **Cash rounding:** TND has millime prices but no 1-millime coin; cash totals/change can be unpayable. Add a cash-rounding setting and record the rounding difference.
- **No lot/expiry:** per spec; revisit for detergents/cosmetics if shelf life matters.
- **No bank reconciliation / supplier invoice matching:** accountants will ask.
- **No telemetry/support bundle:** error boundary stores the last error locally; no upload. A “download diagnostic bundle” would reduce support cost.
- **No graceful shutdown:** no SIGTERM handler to close SQLite; WAL recovers, but in-flight requests can fail. Add a shutdown hook.

---

## 7. Decision review — where the owner’s choices are right or wrong

| Decision | Verdict | Why |
|---|---|---|
| One install per business, no multi-tenancy (`multi-business-notes.md`) | **Right for v1** | Matches how the target shops want to run it; avoids touching every query. But support/updates/installer become the product. |
| Presets onboard, modules are runtime truth | **Right** | Good split; the module matrix and fail-closed behavior are solid. |
| Loopback by default, Tailscale for remote | **Right security posture** | But there is no LAN TLS/installer; a shop that sets `HOST=0.0.0.0` is plain HTTP. |
| Bearer tokens in localStorage, 12h sliding | **Acceptable, but incompatible with offline-first** | Offline after 12h blocks sales; use a device credential/refresh token. |
| “Admin areas first (settings, cashiers, backups)” | **Wrong priority** | The fraud surface is price/refund/stock/drawer, not settings. Secure the money APIs first. |
| “Single user, no roles; one login is enough” (`erp-spec.md`) | **Wrong for the market** | ADMIN/CASHIER already exists and the target shops have staff. Finish a permission matrix. |
| Negative stock allowed by default | **Right** | Good for bulk liquids/offline; keep the discrepancy report. Do not add a global BLOCK guard. |
| Blind cash count | **Right principle, incomplete implementation** | The API leaks the inputs; the UI test only checks labels. |
| Offline-first checkout | **Right for Tunisia, incomplete** | Session expiry, offline close, receipt/invoice numbering and sync rejection are unsolved. |
| Wallet/debt cash | **Channel-based (owner, 2026-11-23)** | POS cash must hit the register; back-office cash is a separate money record/owner cashbook; non-cash is money-only. Add source/channel and prevent double counting. |
| Credit limit advisory → binding | **Right direction, inconsistent offline** | Binding at sync after the sale is too late. Enforce or accept at checkout. |
| TEJ/legal values left DRAFT | **Right** | Do not invent rates/mentions. Keep the register as the gate. |
| 19% default tax | **Fine as a draft** | But remove hardcoded 1.19 from reports/Z; use frozen breakdowns. |
| Separate portal node | **Good security, high ops** | Keep it optional; a second service increases install/support burden. |
| No container deposits / no credit limits originally | **Fine for v1** | Credit limits were later added; update the spec so it does not contradict the code. |
| Linux + Android only | **Commercial limitation** | Most Tunisian shops have Windows PCs. Ship a preconfigured appliance or a Windows path. |
| French only | **Pilot-ok** | Arabic is a later market expansion, not a v1 blocker. |
| No lot/expiry | **Pilot-ok** | Revisit if you sell cosmetics/food with shelf life. |
| No purchase orders / single-step purchases | **Fine for small shops** | Add purchase cancel/edit before scale. |

**Three claims in the docs are overstated** — fix the docs as well as the code:
1. “There are no default production credentials” — false; `0000`/`1234` are seeded.
2. “P3-G-01 blind count fixed (strict)” — only `expected_cash` is hidden; the inputs are exposed.
3. “P1-S-03 cashier attribution fixed” — it resolves a real cashier when a session exists, but still falls back to a client-supplied ID when no session is present.

---

## 8. What is genuinely strong

- **Money math:** millime rounding, TTC tax extraction, pro-rata discount allocation, frozen `tax_breakdown_json`, refund tax reversal, purchase landed cost.
- **Idempotency:** `processed_requests` with payload hash, cross-path replay detection, `synced_from_client_id`, order idempotency keys.
- **Offline outbox design:** Dexie queue, optimistic stock/wallet, review items, late-sale session adjustment, scan-safe number input.
- **Backups:** online SQLite backup, validation, pre-restore snapshot, atomic swap, rollback, restore drill.
- **Fiscal controls:** period locks, write-path matrix, hash-chained audit log, legal archive manifest + SHA.
- **Documents:** credit notes with customer/shop snapshots, invoice/BL/avoir cancellation with reason/actor, annual invoice sequence (modulo the year bug), TEJ declaration snapshots.
- **Modules:** presets, fail-closed server gates, read-only history for disabled modules, compliance-locked TEJ.
- **POS UX:** keyboard-first desktop, mobile 44px targets, cart draft by view/session, held carts, fast cash exact, detail checkout, print isolation, dark/light tokens.
- **Documentation:** AGENTS, runbook, module matrix, legal register, handoff decisions, audit trails.
- **Tests:** 200 files / 1,370 tests, 5-seed invariant harness, 14 E2E, golden fixtures for VAT/aging/TEJ.

---

## 9. Tunisia market / compliance gate

Do these **before** calling the product “Tunisian-market ready”:

1. **Certification:** resolve whether a certified fiscal cash register / software (NACEF) is required. If yes, this product cannot be the legal till without certification or integration.
2. **TTN e-invoicing:** confirm the mandate/timeline. If in scope, the planned `einvoicing` module is a release blocker, not a later feature.
3. **Legal mentions:** invoice/ticket/BL/avoir wording, RC/capital/bank, timbre, retention period. Fill the register rows and make the UI block/warn when they are blank.
4. **Tax rates/bases:** 7/13/19, FODEC, excise, timbre, VAT retention, discounts, rounding. Get the accountant’s signed rules, then make the reports use them—not 1.19.
5. **TEJ:** complete the rate/code/base table and portal acceptance; keep the XML `BROUILLON` until signed.
6. **Retention:** decide the legal retention period and storage; backups alone are not an archive.
7. **Language:** French is acceptable for a pilot; plan Arabic/RTL for broader retail.
8. **Cash habits:** cash rounding, cheques/traites, wallet/debt at the counter. These are day-one workflows in Tunisia, not edge cases.
9. **Hardware:** verify the actual printers/drawers/scanners sold in Tunisia; the repo supports several paths but only physical testing proves them.
10. **Support:** a shop without internet or a Linux admin needs a local installer, a support phone number, and a remote-assistance path (Tailscale is a good start).

---

## 10. Commercial/productization gate

If the goal is to **sell** this, the code is only half the product:

- **Installer/appliance:** a preconfigured mini-PC or a one-file installer. Do not hand a shop owner `git clone` + `npm ci` + systemd.
- **Windows:** either support it or sell the appliance. Most shop PCs are Windows.
- **Android release:** signed APK/AAB, versioning, update path. Debug APK is not a product.
- **Updates:** a safe update channel with pre-update backup and rollback; the PWA banner only updates the client.
- **License/EULA:** add a license, third-party notices, and a support policy.
- **User manual:** French, with a one-page cashier cheat sheet (open/close, blind count, refund, offline, backup).
- **Import:** CSV/Excel import for products, customers, suppliers and opening balances.
- **Diagnostics:** a support bundle (version, build ID, last error, counts, health, audit head) with no secrets.
- **Pricing/edition:** decide whether modules are a la carte or presets; enforce only if you must, but document it.
- **Positioning:** “ERP for detergent manufacturing” vs “POS for a bookshop” are different sales. Use the presets, but do not claim all modules are mature.

---

## 11. Recommended sequence

### Gate 0 — this week, before anyone else uses it
1. Remove seeded cashiers; create the first ADMIN cashier from setup; migrate existing `0000`/`1234`.
2. Fix `POST /api/auth/change`: ADMIN session + master password for master changes; remove from lock allowlist.
3. Require a session on hardware, and on all business writes (or explicitly lock the install to loopback).
4. Redact all blind-count inputs for OPEN sessions; add an API-level test.
5. Add a fresh-install regression test and update E2E to use an explicit test cashier.
6. Add a `REQUIRE_AUTH` default and a clear “loopback-only, single-owner” mode if you need a fallback.

**Acceptance:** a fresh install with a strong master password cannot be accessed with `0000`/`1234`; a cashier cannot change the master; an unauthenticated LAN client cannot open the drawer or change a price; the API cannot reconstruct expected cash before close.

### Gate 1 — before a paid pilot
1. Offline device credential / no 12h cutoff; offline close and Z policy.
2. Freeze commercial rules at queue time; add a sync reconciliation screen with accept/edit/void.
3. Make the queue atomic; stop `pullMasterCatalog` from overwriting pending state.
4. Snapshot product/customer/shop identity on invoices/BLs; fix invoice year; fix Z/report tax.
5. Decide credit-note print policy for cashiers.
6. Add CI (unit + E2E + build + audit), release Android signing, restore-while-open guard, offsite backup default.
7. Add manager approvals for price overrides, discounts, cash refunds and wallet top-ups.

**Acceptance:** 24h offline test passes; a 13% sale produces correct Z/report VAT; an old invoice reprints identically after a product/customer/shop rename; a failed queue write leaves wallet/stock unchanged; CI runs green on a clean clone.

### Gate 2 — before selling to a second shop
1. Installer/appliance + Windows decision.
2. User manual + cashier training + import.
3. License/EULA + support bundle.
4. Legal sign-off, TEJ acceptance, TTN/certification decision, invoice mentions/retention.
5. Cash rounding, cheque/traite bounce lifecycle, bank/cash reconciliation.
6. Arabic/RTL if the target segment needs it.

**Acceptance:** a non-technical shop can install/restore without a developer; the accountant signs the sample VAT/invoice/TEJ set; a bounced cheque creates a receivable; the support bundle resolves a simulated incident.

### Gate 3 — scale
Permissions/roles, multi-branch/warehouse, payroll, restaurant/grocery, loyalty, e-invoicing, cloud backup, telemetry, load tests.

---

## 12. Final recommendation

**Do not sell this today as “production-ready, compliant ERP.”**  
**Do sell a controlled pilot** to one or two owner-operated shops after Gate 0 and most of Gate 1, with:
- loopback-only or a trusted Tailscale/LAN topology;
- a signed pilot agreement that the tax documents are draft;
- daily off-machine backups and a restore drill;
- no TEJ filing and no claim of certification until the legal register is signed.

The codebase is close enough that the P0s are fixable in days, not months. The harder work is the **product**: installers, Windows/appliance, offline legal continuity, permissioned money actions, and the Tunisian compliance sign-off. Those are what separate “a very good internal ERP” from “a product you can sell with confidence.”

The strongest asset is the engineering discipline: tests, runbooks, legal register, audit trail, handoff decisions. Keep that. Fix the five P0s, then let the legal register—not the feature list—decide when the product can be called production-ready.

---

## 13. Documentation corrections applied with this audit

- `README.md` rewritten with the current production status, exact install/dev/test
  commands, seeded-cashier mitigation, offline limits, Android debug-only
  warning and hardware security warning.
- `docs/operations/production-runbook.md` corrected: no “no default credentials”
  claim, seeded-cashier mitigation, full `npm ci` requirement, update/release
  gate, readiness-probe caveat, security checklist, go-live gate and a known-
  limitations table.
- `AGENTS.md` now opens with the 2026-11-23 production status and the list of
  invariant deviations, so future agents do not treat the target invariants as
  already satisfied.
- `docs/audit-2026-11-21-modular/00_SUMMARY.md` and
  `docs/audit-2026-11-15/90_VERIFICATION.md` carry correction notes: the
  “no default production credentials” claim is false, the blind-count fix only
  redacts `expected_cash`, and cashier attribution still falls back to the
  client-supplied ID without a session.
- `docs/operations/handoff-decisions.md` records that several decisions are not
  yet delivered as written.
- `docs/erp-spec.md` is marked historical (it still says single-user/no-roles).
- `docs/plans/decisions.md` records the 2026-11-23 channel-based wallet/debt
  cash decision; `docs/plans/remediation-2026-11-23.md` §4.1.1 contains the
  implementation model and tests.
- `deploy/README.md` warns against LAN exposure, seeded PINs and
  `npm ci --omit=dev`; `.env.example` branding is neutral.

No production data was modified. No code fix is implied by these documentation
changes; the P0/P1 items still require code and tests.

