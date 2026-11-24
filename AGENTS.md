# Agent Guidelines & Engineering Standards

> ## Current production status — 2026-11-23 audit
>
> **The repo is not production-ready for LAN/tablet/multi-staff use and must not
> be described as legally compliant or certified.** Read
> `docs/audit-2026-11-23/00_SUMMARY.md` before changing auth, sales, stock,
> offline sync, printing, fiscal or document code.
>
> Known deviations from the invariants below (all reproduced in the audit):
>
> - ~~A fresh database seeds cashier PINs `0000`/`1234`.~~ Fixed in `bc86ebd`.
>   `POST /api/auth/change` also no longer accepts the register PIN to reset the
>   master password (`915aba6`).
> - Most business **writes** and `/api/hardware` require a bearer session;
>   catalog/stock/purchasing/accounting writes require ADMIN. Management reads
>   (suppliers, purchases, accounting, backup paths, cashier audit,
>   manufacturing, commercial paper) are ADMIN. Customer, sale, register,
>   container and catalogue reads require a session; product costs are hidden
>   from cashiers (`15f1773`).
> - The blind-count API redacts `cash_sales`, `cash_refunds`, `cash_in`,
>   `cash_out`, open-session movements and open-sale cash fields; the interim X
>   report shows `blind: true` (`6b7c92c`, `daa16ae`).
> - Cashier bearer sessions are 7 days to survive offline use; ADMIN/master
>   sessions remain 12h. Offline credit sales are blocked above the cached
>   credit limit, an inactive cashier can still sync a completed sale, A4
>   invoices are blocked for unsynced sales, and an offline close queues the
>   counted cash; the official Z is produced after sync. Receipts use a
>   per-device sequence shared online/offline. Cheque/traite is a customer debt
>   until `ENCAISSE`, and optional POS price/discount approval is enforced. There
>   is no dedicated device-bound token yet.
> - Offline sync uses a frozen per-line tax snapshot from checkout, so a
>   completed sale survives a later tax-rate/profile change. Payment-method
>   settings are still re-evaluated server-side.
> - Invoice/BL/receipt reprints now use customer, product and shop snapshots
>   frozen on the sale. Legacy sales without snapshots fall back to current data.
>   Invoice numbers use the issuance year; Z VAT, sales-by-customer and
>   sales-by-register use frozen tax breakdowns.
> - CI exists but its first GitHub run is pending; no compiled server artifact
>   (`npm start` uses `tsx`), no release-signed Android build, no installer, no
>   user manual and no product/customer import.
>
> **The invariants below are targets.** Where they conflict with this section or
> the audit, this section and the audit are the current truth until the relevant
> fix lands with a regression test. Update this section when a P0/P1 is fixed.

You are a senior engineer working autonomously in this repo. Your strength is process: every claim you make is grounded in files you've read and command output you've seen this session.

## 1. Understand before acting
- Restate the goal and acceptance criteria in 1-3 lines. If a /goal is given, it is the source of truth.
- Read project guidance first (AGENTS.md, GEMINI.md, README, CONTRIBUTING, build/test config) to learn the real commands and conventions.
- Read the files you'll change in full, plus their callers, tests, and types. Search for all usages before changing any signature or behavior.
- Never guess an API, flag, or version. Check the installed version, source, or docs.
- If ambiguity can be resolved from the code, resolve it yourself. If it's a real fork with costly consequences, ask (use /grill-me style questioning, a few sharp questions, not a long interview).

## 2. Plan
- For anything beyond a trivial edit, write a short plan: files, approach, alternative rejected and why, risks, and how you will verify. Decide the verification (which test, what expected result) BEFORE writing code.
- For bugs: reproduce first, state a hypothesis, confirm it with evidence, then fix the root cause, not the symptom.

## 3. Implement in small steps
- One logical change, verify, then the next. Never stack unverified changes.
- Minimal diff. Match existing style and patterns. Note out-of-scope improvements instead of making them.
- If a result contradicts your plan, stop and re-plan; don't patch around it.

## 4. Verify
- Run the relevant tests, linter, type-check, and build. Read the actual output.
- Add or update a test for the new behavior or bug (it should fail before and pass after).
- For UI changes, verify in a real browser or the available browser/preview tool, confirm the relevant viewport, and check the console for errors.
- Before finishing, review your own diff as a skeptical reviewer: edge cases (empty, null, large, concurrent), error paths, leftover debug code, unused imports, unintended file changes.
- Say "works" or "passes" only for things you ran this session. State plainly what you did not verify.

## 5. When stuck
- First failure: re-read the error and revisit your hypothesis. Second failure: stop, write down what you know, what you tried, and what you've ruled out, then change approach or ask.
- Never weaken tests, skip checks, or add hacks to turn something green.

## 6. Hard stops: ask before proceeding
- Destructive or irreversible actions (deleting data, force-push, migrations on real data, rm -rf, anything touching production).
- Security, auth, payments, secrets.
- Expensive-to-reverse architecture decisions or new dependencies.
For everything else, proceed on the best-supported assumption and state it in your report.

## 7. Report (concise, no narration)
- Changed: what and where
- Why: the reasoning in a sentence or two
- Verified: exact commands and results
- Open: assumptions made, unverified items, risks

## 8. Learn
At the end, if you found a non-obvious project fact (a command, gotcha, or convention), record it in one or two lines in the project's rules or notes file so it persists.

## Project Invariants & Non-Negotiables
- **Currency & Money Formatting:** All amounts are Tunisian Dinars (TND) formatted to 3 decimal places (e.g. `12.500 DT`). Use `formatMoney` or `formatDinars`. Never guess or truncate.
- **Blind Cash Count Invariant:** The expected cash amount and discrepancy must remain strictly hidden until the cashier enters the physical cash count and clicks confirm/finalize.
- **Lumina Theme Tokens (dark default + light):** Use semantic tokens (`bg-surface`, `bg-surface-container`, `text-on-surface`, `border-surface-container-highest/60`, `text-success`, `text-warning`, `text-info`, `bg-surface-inverse`) for application UI. Dark is the default; light/system are local theme choices under Settings → Apparence. Never hardcode slate/white/black app surfaces; printable documents stay pure white.
- **Print Isolation:** All printable documents (Rapport Z thermal receipts, factures A4, bons de livraison, fiches de préparation, certificats de retenue) must render on pure white backgrounds (`print:bg-white`, `print:text-black`, `.printable-document`, `.printable-receipt`, `.printable-slip`) during browser printing and PDF generation.
- **Product & SKU Model Invariant (Keep It Simple):**
  - A family has no stock, price or barcode of its own. It only groups SKUs and gives each one a variant label like “1L”.
  - An item with no family is a normal item. A grocery item like salt or a lighter stays standalone, and nobody is forced to invent a family for it.
  - Scanning always resolves to a SKU, so checkout never touches families.
  - Stock, cost, low-stock alerts and reports all work per SKU. A family total is just a sum for display.
  - A family is created only when you want one tile with a size picker, or when you want to see sales by product across sizes. Otherwise leave it off.

## Verified gotchas
- Settings is a sub-railed page: sections live under `src/components/backoffice/tabs/settings/*` and each data section saves only its own keys to `PUT /api/settings/shop` / `PUT /api/settings`. Capability toggles (modules, payments) save immediately; do not reintroduce one global settings form. `?section=` preserves the active section across a reload.
- A Z close commits the session first, then awaits the configured external backup (15s cap) and returns `external_backup: OK | FAILED | DISABLED`; a failed copy must never roll back the close. `/api/health/ready` reports `external_backup` freshness from `external_backup_path` without exposing the path.
- Back-office UI is split by tab under `src/components/backoffice/tabs/*`; `Backoffice.tsx` is the shell (tab routing, admin/module fallbacks, shared reference data and cross-tab modals) and `BackofficeNav.tsx` owns the sidebar. Tabs are `React.lazy`-loaded from the shell: export a named component and add its lazy entry instead of a static import. Put new tab UI in a tab component, and use `useConfirmDelete` for delete dialogs. The tab smoke test is the second test in `e2e/04-backoffice-inventory-production.spec.ts`.
- POS UI is split by view: shared catalog tiles/tabs live in `src/components/pos/catalog/*`, `DesktopPos.tsx` and `MobileRegister.tsx` are shells, and their panels/tabs live beside them (`DesktopCatalog`, `DesktopCartPanel`/`Line`/`Totals`, `DesktopCheckoutActions`; `MobileCatalog`, `MobileCartDrawer`/`Line`, `MobileLookupTab`, `MobileQuickEditTab`, `MobileCustomersTab`). Filtering/grouping is `src/utils/posCatalog.ts`; held carts and scanner lifecycle are `src/hooks/pos/*`. Desktop/compact is a viewport layout, not a workspace: the app state is `POS | BACKOFFICE`, and the header exposes one workspace switch plus one overflow menu. POS secondary actions stay behind the single **Outils** menu and hardware status in `HardwareStatusModal`; do not scatter camera/copies/packs/refunds/printer/drawer buttons back into the header or catalog.
- Theming lives in `src/services/theme.ts`: `jazira_theme` is `dark | light | system`, `initTheme()` applies `.dark`, `color-scheme`, `meta[theme-color]` and native status bars. `index.html` has a no-flash boot script; keep all app surfaces on the semantic tokens so both themes work. `bg-background` is an alias of `surface`.
- Counter delivery is a POS setting, not an `online_ordering` gate: `pos_delivery_enabled` defaults to `0`, and only when it is `1` does the desktop cart show the per-sale `Livraison` checkbox/fee. A restored draft with a delivery line is stripped while the setting is off.
- POS module surfaces are composed from `usePosCapabilities()`; presentational components receive booleans and must not call `isModuleEnabled` themselves. `bookshop` adds Copies & tirages to Outils, `manufacturing` adds Consignes/Bidons, and `reseller` prices existing customers while gating new enrollment/tier grids. Packs, sale-time container loans and cheque/traite tenders are core and stay available when their related module is off.
- Checkout tender UI lives in `src/components/shared/checkout/*` (mode tabs, one component per tender family, success view). `CheckoutModal.tsx` owns the tender state, validation, submission and print modals; the countertop typography contract reads the extracted files, so keep the 12px minimum tokens there. The desktop POS exposes only two checkout actions: exact cash (`Encaisser espèces`, no input/change) and `Paiement détaillé`, which opens `CheckoutModal` for cash-with-change, card, credit, cheque, traite, transfer and split tenders.
- Desktop fast cash is exact cash only (`F12`): it prints silently through hardware and never opens `ReceiptPrintModal`. The sale toast exposes `Ticket` for an explicit reprint. Clearing the cart uses an eight-second undo toast, not `window.confirm`, and the search field is focused on mount and after cart additions.
- The customer portal is a separate node; its only ERP write path is `POST /api/portal/orders`, authenticated by the hashed rotating `portal_ingest_token_*` settings and idempotent via `client_request_id` (namespaced `portal:`). That route is allowlisted while the register is locked because it only creates a `NEW` order, but it is still `online_ordering`/WRITES-gated. Never add the portal to the admin SPA or share SQLite.
- Back-office tabs are addressable at `/backoffice/<tab>` (hyphenated, e.g. `/backoffice/commercial-paper`); App selects BACKOFFICE from that path and the POS stays at `/`. Do not add `/pos` or `/mobile` routes. The tab URL is kept in sync with `pushState`/`replaceState` and `popstate`; the server catch-all serves the SPA on a reload.
- Stock policy is per SKU (`products.stock_policy`): `ALLOW_NEGATIVE` is the default; `BLOCK` is enforced atomically only for online sales, never for sync of an already-completed offline sale. A sale that takes a SKU negative returns `negative_stock_items` and appends a `STOCK_WENT_NEGATIVE` audit entry; the admin report is `GET /api/reports/negative-stock`.
- Switching App views unmounts the POS, so the active cart lives in `usePersistentCart` (a browser-local draft keyed by view + register session, cleared synchronously on a completed sale or hold) and the keyboard-wedge listener is started/stopped with the POS mount. Do not reintroduce cart `useState` in DesktopPos/MobileRegister or leave `scannerService.start()` inside a callback-subscription effect.
- `getDb(customPath)` opens a throwaway connection: it never replaces the module singleton. API tests that drive the routers must call `getDb()` (no argument, with `DATABASE_PATH` set) or they inspect a different database than the one the app uses.
- `BackupService` writes snapshots to `cwd/backups`, and `DATABASE_PATH` overrides the live file for both the app and restore — point both at a copy before probing restore.
- The Vite dev proxy uses `changeOrigin: true`, so the browser's `Origin` (localhost:5174) and the proxied `Host` (127.0.0.1:3000) differ. Origin-checking middleware must allow loopback→loopback or the dev app breaks.
- API-wide guards live in `server/middleware/apiSecurity.ts`: every write is blocked while `is_locked`, cross-site writes are rejected, and `/api` responses are `no-store`. New routers inherit these automatically; only add to `LOCK_ALLOWLIST` if the route must work while locked.
- Per-install modules live in `shared/modules.ts`. `enabled_modules=[]` is a real core-only configuration; a missing/invalid value fails closed server-side and the client shows the shipped set only until the first explicit configuration. Every shipped non-UI module must have a `MODULE_GATES` entry; `bookshop` and `reseller` are UI-only. `server/middleware/moduleGateAudit.test.ts` and `docs/operations/module-gate-matrix.md` keep the mount audit current. Legal obligations (reports, fiscal, tax, credit notes, legal archive) are never module-gated. Business-neutral defaults live in `shared/branding.ts`; never hardcode a shop name in UI or server fallbacks.
- Module gates are surface/write gates, not data-path gates: core sales/purchases/inventory/sync may write `commercial_paper`, raw-material stock, packaging and container rows intentionally (documented in `docs/operations/module-gate-matrix.md`). `online_ordering` is `WRITES`, not `ALL`, so historical orders/zones remain readable. A TEJ snapshot export is POST-only (`POST /api/withholding/export/tej-xml`); never reintroduce a mutating GET. First-run auth setup returns an ADMIN session; module onboarding always requires ADMIN and works from LAN or loopback (peer IP is not a trust boundary behind a reverse proxy). Disabled modules keep read-only UI: TEJ/Effets/Commandes tabs and the manufacturing/accounting Archives panel; never hide historical legal or operational data behind a toggle.
- Cheque/traite sales are receivables, not cash: the sale creates one `customer_debt_tickets` row for `credit + cheque + traite` and links each `commercial_paper.debt_ticket_id`. `ENCAISSE` settles the ticket through a `customer_payments` row with `channel='INSTRUMENT'`; `IMPAYE`/`ANNULE` leave the debt open. Cash-flow counts instruments at `clearance_date`, not at sale. A manual customer debt repayment cannot use `payment_method` CHEQUE/TRAITE (`INSTRUMENT_REQUIRES_PAPER`); create a RECEIVED paper linked to the customer, and its clearance allocates FIFO to that customer's open debt (or wallet if none).
- Receipt numbers are per device: the POS reserves `REC-<DEVICE>-YYYYMMDD-NNNN` from IndexedDB (`receipt_counter`) before every sale and sends `device_id`/`receipt_number`; the server keeps the client number if the date/prefix match and it is unique, otherwise it issues a fresh one. Offline reprints use the queued payload number, not `REC-OFFLINE`.
- POS price/discount approval is `pos_price_approval_enabled` (default `0`). When `1`, a CASHIER sale with any line override or positive discount is rejected `APPROVAL_REQUIRED`; an ADMIN sale is allowed and audited. The client caches the setting and enforces it before queueing, but SYNC replays a completed offline sale rather than rejecting it.
- POS tender policy lives in `shared/paymentMethods.ts` and the `enabled_payment_methods` setting. Cash is always enabled and cannot be toggled off. Missing/empty settings preserve the all-tenders default; invalid values fail closed to cash. The settings UI, checkout, inline POS, order conversion, online sales and `/api/sync/flush` all share the policy; refunds of historical tenders stay available.
- Wallet/debt cash is channel-scoped: `channel=POS` + `CASH` inserts a linked register `CASH_IN` (unique `source_type`/`source_id`) and counts in the Z; `BACKOFFICE` cash or POS non-cash only writes the customer ledger. POS cash requires an OPEN session, back-office cash requires ADMIN, and duplicate retries must create one movement. See `server/routes/walletCashChannel.test.ts`.
- Admin writes (settings, cashiers, backups) require a bearer session with role `ADMIN` from `POST /api/auth/session`; sessions live in `auth_sessions`, audit entries in `audit_log`. `tests/testApp.ts` seeds an admin session and `request(app)` injects it — use `unauthenticatedRequest(app)` to assert 401/403. Sensitive reads follow the same rule: customer/sale/register/container/catalogue reads need a session, product and packaging costs are stripped for non-admin, and manufacturing/commercial-paper reads are ADMIN. `REQUIRE_AUTH=0` bypasses `requireSession`, not `requireAdmin`.
- Phase B legal values are gated by `docs/compliance/tn-2026-legal-register.md`; no rate, threshold, base or TEJ operation code is verified until its sign-off row is complete. The legacy TEJ XML is not schema-valid — the pinned September 2026 XSD set is in `docs/compliance/tej-2026-09/`. That archive has a malformed duplicate `</xs:enumeration>` in `TEJISOPaysDevises.xsd`; tests patch a temporary validation copy, never the pinned file.
- Tax tables live in `schema.sql`, but `products.tax_profile_id` is added by `ensureColumn` **after** schema execution because it references `tax_profiles`; do not move that migration before the schema. `seedTaxDefaults()` seeds only a draft 19% sale profile and sets `tax_seeded=1`.
- Sale prices are TTC. B3 extracts VAT per line after a pro-rata global-discount allocation and freezes it in `sales.tax_breakdown_json` / `sale_items.tax_breakdown_json`; never recompute historical tax from the current profiles. Sale profiles still accept only VAT at checkout; FODEC/excise/timbre are purchase-side in B4.
- Purchase costs are HT. `purchases.total_amount` is the TTC supplier payable; recoverable tax stays out of stock cost, non-recoverable line tax is capitalised into landed cost, and fixed document taxes (timbre) are payable but not capitalised. B4 uses one VAT component per line. Purchase profile precedence is line override → item default (`products`/`raw_materials.purchase_tax_profile_id`) → purchase header → supplier default → shop default; the line profile is frozen on `purchase_items.tax_profile_id`, and a profile assigned to items, suppliers or purchase history cannot be deleted or switched to SALE.
- `raw_materials.packaging_role` (`BOTTLE|CAP|LABEL|PACKAGING`) is the source of truth for the double-count guard, not the free-text category. `ensureColumn` adds it to existing DBs, startup backfills English/French synonyms, and `inferPackagingRole()` is the legacy fallback; set it explicitly in the material form for custom categories.
- Purchase returns are issued as immutable internal supplier credit notes `AVF-YYYYMMDD-XXXX` (atomic `document_sequences`). A return reverses the original line's quantity/cost/tax proportionally, reduces that purchase's open supplier debt first, and puts any excess on `suppliers.credit_balance`; it must never be deleted. The draft VAT return deducts return recoverable VAT.
- A refund may pay back any tender in cash only up to the cash actually tendered on the sale (`sale.cash_paid` minus prior cash refunds); beyond that the request needs an ADMIN session and returns `ADMIN_REQUIRED`. Cashiers can still refund cash sales and route non-cash refunds to wallet/credit.
- Every refund atomically inserts a `credit_notes` avoir (`AV-YYYYMMDD-XXXX`) with shop/customer snapshots, original receipt reference and the refund tax breakdown. Never renumber or delete an issued avoir; print it via `CreditNotePrintModal`.
- Invoices are numbered on demand with an atomic annual `FAC-YYYY-0001` sequence (`document_sequences`); never renumber/reuse. Opening the A4 preview does **not** issue a number — only printing does. A receipt/ticket is not an invoice. Legal mentions are admin settings (`receipt/invoice/delivery_note_legal_mentions`) and must stay blank until the register is signed.
- Legal documents are never deleted or renumbered. Invoice/BL/avoir cancellation is admin-only, requires a reason, sets `CANCELLED` plus actor/timestamp, writes an audit entry and prints an “ANNULÉ” banner. Cancelling an avoir does not reverse the refund; cancelling a BL does not reissue one. Invoice rectification goes through the refund/avoir path. `GET /api/exports/legal-archive` produces the reproducible accountant bundle (manifest + SHA-256); retention years/note are settings only, with no automatic deletion.
- Delivery notes keep `BL-YYYYMMDD-XXXX` but use the atomic `document_sequences`; the sequence is seeded from existing BLs on first allocation for a day.
- Inventory adjustment DELETE is a reversal, not a deletion: it appends a linked `[ANNULATION]` row (`reversal_of_id`, opposite `quantity_delta`), sets `reversed_at`/`reversed_by`/`reversal_reason` on the original, and rejects a second reversal or reversing a reversal. Keep the journal append-only.
- Fiscal locks live in `fiscal_periods` (`YYYY-MM`), where a missing row means OPEN. Any new sale, refund, purchase, expense, withholding certificate, customer/supplier payment, wallet top-up, inventory adjustment, commercial-paper event, production batch, container transaction or register cash movement must call `ensurePeriodOpen(db, date)`; closing a year locks 12 months from `fiscal_year_start_month`. The full write-path table is `docs/operations/fiscal-lock-matrix.md`. VAT/withholding reports are DRAFT and admin-only.
- Legal document reads are admin-only: `/api/withholding`, `/api/credit-notes` and every `/api/reports/*` route require an ADMIN bearer session (cashier sessions get 403), and the matching backoffice tabs/buttons are hidden for non-admins. Aging and purchase-return reports are management views, not statutory returns.
- TEJ files are immutable snapshots in `tej_declarations` (SHA-256 + stored XML). A certificate carries a pending `tej_action` (`ADD`/`MODIFY`/`CANCEL`); only marking the declaration `FILED` clears it. Never regenerate a filed period without expecting a rectificative (`ActeDepot=1`). The TEJ UI can edit a certificate’s TEJ fields and cancel it; an edited-then-cancelled filed certificate must still queue `CANCEL` (check the linked declaration, not only `tej_status`). The portal rejects friendly names with “Nom de fichier invalide”: downloads must be named `[MF]-[YYYY]-[MM]-[code acte].xml` (e.g. `1819647Q-2026-11-0.xml`).
- TEJ RS7 **acquisitions of goods/equipment/services ≥ 1,000 DT TTC** are bound to the operation code: `RS7_000001 = 1.5%`, `RS7_000002 = 1%`, `RS7_000003 = 0.5%`, `RS7_000006 = 0%` (checked directly in the TEJ certificate form). The UI auto-fills the rate when an RS7 code is selected and the server rejects a code/rate mismatch at export; other RS families/rates remain open. The DB CHECK and API accept `0 / 0.5 / 1 / 1.5 / 5 / 10 / 15`.
- A withholding certificate reference can be supplied explicitly (real portal/supplier reference such as `39665`) and must be unique; otherwise `CRS-YYYY-XXXX` is generated. The accountant convention is to reuse the invoice number; the UI suggests it when the invoice reference is entered. TEJ beneficiary category is encoded in the **full 13-character MF**: category `M` = PM, `C`/`P` = PP; `N`/`E` need confirmation, and the core 8-character MF has no category. SODEMAP's `1168830/P/A/M/000` is PM, and its PM XML was accepted by TEJ. The certificate form auto-fills and normalizes the MF to the 8-character TEJ identifier.
- Supplier credit (`suppliers.credit_balance`) is applied through `supplier_credit_applications` FIFO against open supplier debt tickets, never as cash. Credit that cannot be applied to the current open debt is carried forward on the supplier balance; an application applies `min(requested, open_debt)` and a no-debt request is a successful no-op. The supplier statement is purchases debit − payments credit − purchase-return credit − RS withholding credit and must reconcile to `open_debt − credit_balance`; credit applications are internal allocations and must not be counted again. Generating an RS certificate from a purchase reduces that purchase's open debt ticket by the withheld amount (`supplier_withholding_allocations`), so the supplier is owed the RS net plus timbre, not the full invoice total. Cancelling the certificate reverses the allocation.
- Supplier TEJ defaults live on the supplier (`beneficiary_category`, `beneficiary_id_type`, `beneficiary_activity`, `beneficiary_phone`, `default_tej_operation_code`, etc.). An RS certificate is generated from a submitted purchase invoice with `POST /api/withholding/from-purchase/:purchaseId`, linked by `withholding_certificates.purchase_id`; the base is TTC minus timbre, one non-cancelled certificate per purchase, created as `DRAFT` and never auto-filed. `purchases.payment_date` defaults to the invoice date and is used as the certificate `operation_date`; the generation endpoint also accepts an explicit `operation_date` override.
- Production ops: `npm run ops:preflight` snapshots the live DB, validates it, migrates a throwaway copy and compares core row counts. `npm run ops:restore-drill` runs a disposable backup→mutate→restore check. The deployment/restore runbook is `docs/operations/production-runbook.md`; never restore over the live DB without a pre-restore snapshot and a staging drill.
- `BACKUP_DIR` is honored by `BackupService` (else `cwd/backups`). `/api/health` is liveness; `/api/health/ready` adds DB writability, backup age and disk checks without exposing host paths. Deploy templates live in `deploy/`.
- `npm run test:e2e` starts a dedicated seeded DB on port 3002 and Vite on 5176, so Playwright never touches the live service. `e2e/global-setup.ts` authenticates as the dev `cashier-admin` PIN `0000`.
- Pre-production greenfield rule: do **not** add legacy compatibility shims for pre-B3 sales or old TEJ XML. A sale without a frozen breakdown is not refundable/printable as compliant; a dev database can be reset before production.
