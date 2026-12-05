# Agent Guidelines & Engineering Standards

> **Live status:** [`docs/STATUS.md`](docs/STATUS.md) is the single source of
> truth for the current branch, HEAD, test counts, gates and open items. The
> dated sections below are engineering context, not a status page.

> ## Current production status — v2 on a fresh reset live database (2026-12-03)
>
> `data/erp.sqlite` was reset to a fresh v2 schema and seeded with the realistic
> demo dataset on 2026-12-03; auth is configured and
> `fiscal_origin_mode=ENABLED`. The previous v2 test database is preserved at
> `backups/preflight-2026-12-03_11-05-47.sqlite` (3 sales, 26 audit rows, no
> catalogue). The old pre-v2 data is preserved at
> `data/erp-pre-v2-20261126.sqlite` and in
> `backups/pre-v2-live-final-20261126.sqlite`; it was not migrated. The
> `pre-inventory-v2` worktree at `/home/admin/VibeCoding/JaziraERP-legacy`
> remains available for rollback but is not used by the service. Do not reset
> or reseed the fresh live DB without a backup.
>
> ## Hardening status — 2026-11-24
>
> **The repo is not production-ready for LAN/tablet/multi-staff use and must not
> be described as legally compliant or certified.** Read
> `docs/audit-2026-11-23/00_SUMMARY.md` before changing auth, sales, stock,
> offline sync, printing, fiscal or document code.
>
> Fixed in the 2026-11-23 audit remediation (see
> `docs/audit-2026-11-23/10_FIX_LOG.md`):
>
> - No seeded cashier PINs; first-run setup creates the ADMIN from the chosen
>   PIN. Master changes require an ADMIN session plus the current master
>   (`915aba6`), the master password is at least 8 characters with common-value
>   rejection, ADMIN sessions idle out after 15 minutes
>   (`ADMIN_IDLE_TIMEOUT_MINUTES`), and expired sessions are cleaned at startup
>   and hourly.
> - Every business write and hardware action requires a session; catalog,
>   stock, purchasing, accounting and management reads require ADMIN. Cashier
>   device tokens (`device_tokens`, 90-day sliding, revocable, cashier-only) are
>   accepted with `X-Device-Token`; they can never satisfy `requireAdmin` and
>   are revoked on restore and PIN rotation. The short cashier bearer remains
>   7 days.
> - The blind count is enforced on **every** open-session payload, including the
>   interim X report: `cash_sales`, `cash_refunds`, `cash_in`, `cash_out`,
>   `payments.cash_paid`, `cashiers[].cash_paid`, open-session movements and
>   open-sale cash fields are redacted. Only closed sessions reveal expected
>   cash and variance.
> - Offline sale queue is SKU-native: `PosV2` mirrors the active catalogue and
>   customers in IndexedDB, writes stock/wallet/debt and the outbox row in one
>   Dexie transaction, reserves a device receipt and replays through
>   `/api/sync/flush`. The server replay is atomic, freezes tax **and**
>   shop/customer/product identity at checkout, accepts the tender/credit policy
>   the device enforced offline with an audit entry, and accepts a completed sale
>   or close dated in a month locked while offline as a marked
>   `SALE_SYNCED_LATE` / `REGISTER_SESSION_CLOSED_LATE` replay. ADMIN can void a
>   review item with a reason; the local optimistic stock/wallet is restored
>   first. `GET /api/reports/late-offline` lists the exceptions.
> - Offline receipt numbering is per device; A4 invoices are blocked for
>   unsynced sales; an offline close queues counted cash and the official Z is
>   produced after sync.
> - Invoice/BL/receipt reprints use customer/product/shop snapshots frozen on the
>   sale (including the offline payload). Invoice numbers use the issuance year;
>   Z VAT, sales-by-customer and sales-by-register use frozen tax breakdowns.
>   Invoice/BL/avoir cancellation is blocked in a locked fiscal period. The
>   refunding cashier can read/print their own avoir; ADMIN can read any.
> - Cheque/traite remains a customer debt until `ENCAISSE`; POS price/discount
>   approval is optional; a manual cheque/traite debt repayment requires a
>   RECEIVED commercial paper.
> - Purchase void is a full supplier return (`AVF`) plus `purchases.voided_at`,
>   audit and period guard; the row and return are never deleted. Supplier
>   invoice numbers are unique per supplier. Historical document snapshots can
>   be filled with `npm run ops:backfill-snapshots` (dry-run by default, marks
>   `BACKFILL_CURRENT`).
> - Restore is blocked while a register session is open (`409 OPEN_SESSIONS`);
>   `/api/health/ready` performs a real write probe + `quick_check`; a support
>   bundle is available at `GET /api/support/bundle`; the theme bootstrap is an
>   external `/theme-boot.js` (CSP-safe); the PWA shell cache is versioned; zoom
>   is no longer disabled.
>
> Still not production-ready for LAN/tablet/multi-staff use:
>
> - There is no `MANAGER` role yet: the database and session model remain
>   `ADMIN | CASHIER`. This is a product decision plus a permission-matrix
>   migration.
> - The late-offline policy still needs the accountant's written sign-off; it is
>   implemented and audited but not legally validated.
> - Cash rounding, pagination/bundle splitting, broad accessibility cleanup
>   (dialog roles/focus traps/sub-12px), off-machine-backup-by-default and
>   per-counter locking remain open.
> - No installer/appliance, Windows decision, release-signed Android build,
>   compiled server artifact, user manual, import, LICENSE/EULA or first GitHub
>   CI run. The legal register is unsigned; do not claim compliance.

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
- Register sessions are per counter **and per browser**: `jazira_pos_counter` stores the device's counter, `usePosData` calls `/api/register/current?counter_name=…` (falling back to `/api/register/active` until a device has stored its counter), and a device with a stored counter never adopts another counter's session. The register modal opens a second counter or rejoins an existing one on that counter. A phone must use a different counter name from the desktop; otherwise it shares the drawer and the blind count.
- `/backoffice` mounts `BackofficeApp`, which loads v2 SKUs, customers, container types, the active register session and shop settings, then renders `Backoffice`. `Backoffice.tsx` is the shell (tab routing, admin/module fallbacks, cross-tab modals) and `BackofficeNav.tsx` owns the sidebar. Tabs are `React.lazy`-loaded: export a named component and add its lazy entry instead of a static import. It receives native `SkuCatalogItem[]` (`src/types`), never legacy Product/Family props. Put new tab UI in a tab component, and use `useConfirmDelete` for delete dialogs. The authenticated shell is `h-dvh` with `main` `min-h-0 overflow-y-auto` and a `md:overflow-y-auto` sidebar; `#root { overflow:hidden }` clips long pages if this is changed back to `min-h-screen`.
- The root `/` mounts `PosV2` (`src/components/pos-v2/PosV2.tsx`), a thin alias for `PosApp.tsx`: catalogue comes from `/api/catalog-v2/bootstrap` or `/api/sync/pull`, sales go to `POST /api/sales` online and `/api/sync/flush` offline. The shell owns `posCart` (UoM pricing, discounts, split tender), `posCatalog`, `posDraft` (active draft + held carts), `posSale` (online/offline pipeline) and `PosCheckoutModal`/`PosRegisterModal`/`PosCartPanel`. The legacy `DesktopPos`, `MobileRegister`, `src/components/pos/*`, `src/components/shared/checkout/*` and `src/hooks/pos/*` trees are not in this repo. Do not reintroduce a second POS shell; extend these modules.
- Theming lives in `src/services/theme.ts`: `jazira_theme` is `dark | light | system`, `initTheme()` applies `.dark`, `color-scheme`, `meta[theme-color]` and native status bars. `index.html` has a no-flash boot script; keep all app surfaces on the semantic tokens so both themes work. `bg-background` is an alias of `surface`.
- The POS has a separate surface theme: `jazira_pos_theme` (`calm` default | `lumina` | `warm` | `daylight` | `keycap`) in `src/services/posTheme.ts`. Calm/Warm/Daylight reuse the Lumina layout with their own tokens; only `keycap` changes the layout/fonts. `PosApp` sets `data-pos-theme`, the cart rail sets `data-pos-inverse`, and all palette tokens live in `src/index.css`. `PosThemeToggle` opens the per-device picker dialog; the global `jazira_theme` still drives the back office, and switching the POS theme must not overwrite it.
- At `lg+` the POS uses the theme-specific **center-cart** layout: catalogue left, cart centre (Lumina 420/450 px, Keycap 380/460 px), totals/numpad dock right (Lumina 300/320 px, Keycap 290/330 px). Keycap hides the global header and moves search into the cart; mobile (<lg) keeps the rail/drawer fallback. Keycap uses the self-hosted Space Grotesk/JetBrains Mono (`public/fonts`, SW-precached); `generate-sw.js` must keep both files.
- The customer portal is a separate node; its only ERP write path is `POST /api/portal/orders`, authenticated by the hashed rotating `portal_ingest_token_*` settings and idempotent via `client_request_id` (namespaced `portal:`). That route is allowlisted while the register is locked because it only creates a `NEW` order, but it is still `online_ordering`/WRITES-gated. Never add the portal to the admin SPA or share SQLite.
- Back-office tabs are addressable at `/backoffice/<tab>` (hyphenated, e.g. `/backoffice/commercial-paper`); `main.tsx` renders `BackofficeApp` from that path and `PosV2` at `/`. Do not add `/pos` or `/mobile` routes. The tab URL is kept in sync with `pushState`/`replaceState` and `popstate`; the server catch-all serves the SPA on a reload.
- Stock policy is per SKU (`skus.stock_policy`): `ALLOW_NEGATIVE` is the default; `BLOCK` is enforced atomically only for online sales, never for sync of an already-completed offline sale. A sale that takes a SKU negative returns `negative_stock_items` and appends a `STOCK_WENT_NEGATIVE` audit entry; the admin report is `GET /api/reports/negative-stock`.
- `getDb(customPath)` opens a throwaway connection: it never replaces the module singleton. API tests that drive the routers must call `getDb()` (no argument, with `DATABASE_PATH` set) or they inspect a different database than the one the app uses.
- `BackupService` writes snapshots to `cwd/backups`, and `DATABASE_PATH` overrides the live file for both the app and restore — point both at a copy before probing restore.
- The Vite dev proxy uses `changeOrigin: true`, so the browser's `Origin` (localhost:5174) and the proxied `Host` (127.0.0.1:3000) differ. Origin-checking middleware must allow loopback→loopback or the dev app breaks.
- API-wide guards live in `server/middleware/apiSecurity.ts`: every write is blocked while `is_locked`, cross-site writes are rejected, and `/api` responses are `no-store`. New routers inherit these automatically; only add to `LOCK_ALLOWLIST` if the route must work while locked.
- **Module classification is part of the design:** every new route, back-office tab, action or settings section is either core or owned by a shipped module. Declare it in `shared/modules.ts` / `shared/backofficeTabs.ts` before wiring it, gate it with `requireModule`, `isModuleSurfaceActive` or the tab registry, and update the audit tests. An ad-hoc module check inside a component is a bug.
- Per-install modules live in `shared/modules.ts`. `enabled_modules=[]` is a real core-only configuration; a missing/invalid value fails closed server-side and the client shows the shipped set only until the first explicit configuration. Every shipped non-UI module must have a `MODULE_GATES` entry; `bookshop` and `reseller` are UI-only. Back-office tab ownership, disabled behavior and role/session/capability gates live in `shared/backofficeTabs.ts`; non-tab actions are declared in `MODULE_DEFINITIONS[].surfaces` and checked with `isModuleSurfaceActive()`. `server/middleware/moduleGateAudit.test.ts`, `tests/modules.registry.test.ts` and `docs/operations/module-gate-matrix.md` keep the mount/tab audit current. Legal obligations (reports, fiscal, tax, credit notes, legal archive) are never module-gated. Business-neutral defaults live in `shared/branding.ts`; never hardcode a shop name in UI or server fallbacks.
- `manufacturing` and `containers` are separate modules: `/api/production` is manufacturing, `/api/containers` is containers. The `CONTAINERS` tab is read-only when containers is off; manufacturing no longer implies it. `MODULE_PRESETS.MANUFACTURING` includes both so the existing manufacturing demo keeps its consignes.
- Module ownership is executable, not aspirational: add server routes to `MODULE_DEFINITIONS[].routes`, back-office tabs to `BACKOFFICE_TAB_DEFINITIONS`, and actions/settings to `MODULE_DEFINITIONS[].surfaces`. The audit tests fail on an unclassified `/api` mount or a tab without a declaration. `bookshop` is `COMPLETE` for its current scope: service prices, optional quantity tiers and the POS services sale workflow; the preset reclassification is still pending.
- `reseller` off is a real pricing change: new RESELLER customers and type changes are rejected, existing records and the stored discount remain, and new sales price RESELLER customers at the plain WHOLESALE tier. `shared/pricing.ts` takes an explicit `resellerEnabled` policy; it must never read the database or a module directly. `RESELLER_PORTAL` orders are governed by `online_ordering`, not by the reseller capability.
- Counter delivery and raw-material creation are server-enforced: `createSale` rejects a manual `Frais de livraison` quick-add line unless `pos_delivery_enabled=1` (order conversion and sync pass `allowDeliveryFee` for completed order/sale fees); `createProductModel` rejects new `RAW_MATERIAL` products unless manufacturing is enabled. Existing delivery lines/raw materials remain readable.
- Container loans are server-enforced: `createSale` rejects a `loan_container` line with `CONTAINERS_DISABLED` when the containers capability is off. Existing container types, loans and movement history remain readable; the POS hides Consignes and the loan checkbox.
- `commercial_paper` off rejects new cheque/traite/virement tenders at sale, purchase and supplier-payment entry points with `INSTRUMENTS_DISABLED`; `enabled_payment_methods` alone no longer authorizes them. The POS and purchase modal hide those tenders, and historical papers, debt tickets and printing stay readable.
- Capability API: `GET /api/capabilities` returns the server-resolved snapshot (`manufacturing`, `containers`, `reseller`, `instruments`, `finance`, `tej_withholding`, `online_ordering`, `services.copy_tiers`, `pos.delivery`, `pos.price_approval`); `/usage` returns record counts and `/health` returns configuration checks. The client must not infer a capability from a hidden UI. The admin dashboard renders the setup checklist from `/health` (catalog check is blocking while no active sellable SKU exists) and the read-only employee preview from `/capabilities`.
- CSV article import is `POST /api/import/articles` (ADMIN): one row = one SIMPLE or SERVICE article, optional opening stock (`CSV_IMPORT` ledger move), dry-run supported, and any row error rolls back the whole batch. Variable/bundle products are not imported from CSV; create them manually. The parser is `shared/csv.ts` (quoted fields, CRLF, BOM). Customer and supplier imports use the same contract at `/api/import/customers` and `/api/import/suppliers`; the customer import still enforces the reseller capability.
- Module gates are surface/write gates, not data-path gates: core sales/purchases/inventory/sync may write `commercial_paper`, raw-material stock, packaging and container rows intentionally (documented in `docs/operations/module-gate-matrix.md`). `online_ordering` is `WRITES`, not `ALL`, so historical orders/zones remain readable. A TEJ snapshot export is POST-only (`POST /api/withholding/export/tej-xml`); never reintroduce a mutating GET. First-run auth setup returns an ADMIN session; module onboarding always requires ADMIN and works from LAN or loopback (peer IP is not a trust boundary behind a reverse proxy). Disabled modules keep read-only UI: TEJ/Effets/Commandes tabs and the manufacturing/accounting Archives panel; never hide historical legal or operational data behind a toggle.
- Cheque/traite sales are receivables, not cash: the sale creates one `customer_debt_tickets` row for `credit + cheque + traite` and links each `commercial_paper.debt_ticket_id`. `ENCAISSE` settles the ticket through a `customer_payments` row with `channel='INSTRUMENT'`; `IMPAYE`/`ANNULE` leave the debt open. Cash-flow counts instruments at `clearance_date`, not at sale. A manual customer debt repayment cannot use `payment_method` CHEQUE/TRAITE (`INSTRUMENT_REQUIRES_PAPER`); create a RECEIVED paper linked to the customer, and its clearance allocates FIFO to that customer's open debt (or wallet if none).
- Receipt numbers are per device: `PosV2` reserves `REC-<DEVICE>-YYYYMMDD-NNNN` from IndexedDB (`receipt_counter`) before every sale and sends `device_id`/`receipt_number`; the server keeps the client number if the date/prefix match and it is unique, otherwise it issues a fresh one. Offline reprints use the queued payload number, not `REC-OFFLINE`.
- If `/api/catalog-v2/bootstrap` is missing and `/api/sync/pull` returns the pre-v2 flat product shape (no `skus` array), PosV2 must fail safely with the server-restart message and `syncManager.cacheCatalog()` must not clear the local SKU mirror. Restart the server after deploying; the client normalizes malformed models but does not emulate legacy catalogue APIs.
- The offline client DB is v6: `skus`, `customers` and `tax_catalog` mirrors plus `pending_sync_queue` and `receipt_counter`. v6 renames the cached grouping field to `model_id` (migrated from the old name on upgrade). `syncManager.cacheCatalog()` preserves optimistic stock/wallet while a sale is pending, `cacheTaxCatalog()` freezes `/api/tax/catalog`, and `queueOfflineSale()` must be the only path that writes an offline sale so the outbox and local effects stay atomic. Offline lines carry `uom_id`, `qty_base`, pack snapshots and container flags; local stock is deducted in base units while entered quantities stay on the sale line. `PosApp` builds `tax_snapshot` with `buildOfflineTaxSnapshot()`; `createSale` SYNC mode validates and uses it instead of current tax profiles. `voidReviewItem()` restores those effects before deleting the row. Overpaid cash must be split into applied `cash_paid` and tendered `cash_tendered`; sending the tendered amount as `cash_paid` makes sync reject the sale.
- POS price/discount approval is `pos_price_approval_enabled` (default `0`). When `1`, a CASHIER sale with any line override or positive discount is rejected `APPROVAL_REQUIRED`; an ADMIN sale is allowed and audited. The `/api/sales` route enforces it; SYNC replays a completed offline sale rather than rejecting it.
- POS tender policy lives in `shared/paymentMethods.ts` and the `enabled_payment_methods` setting. Cash is always enabled and cannot be toggled off. Missing/empty settings preserve the all-tenders default; invalid values fail closed to cash. The settings UI, checkout, inline POS, order conversion and online sales share the policy. `/api/sync/flush` accepts the policy the device enforced at checkout and records `SYNC_DISABLED_TENDER_ACCEPTED`; refunds of historical tenders stay available.
- Wallet/debt cash is channel-scoped: `channel=POS` + `CASH` inserts a linked register `CASH_IN` (unique `source_type`/`source_id`) and counts in the Z; `BACKOFFICE` cash or POS non-cash only writes the customer ledger. POS cash requires an OPEN session, back-office cash requires ADMIN, and duplicate retries must create one movement. See `server/routes/walletCashChannel.test.ts`.
- Admin writes (settings, cashiers, backups) require a bearer session with role `ADMIN` from `POST /api/auth/session`; sessions live in `auth_sessions`, audit entries in `audit_log`. `tests/testApp.ts` seeds an admin session and `request(app)` injects it — use `unauthenticatedRequest(app)` to assert 401/403. Sensitive reads follow the same rule: customer/sale/register/container/catalogue reads need a session, product and packaging costs are stripped for non-admin, and manufacturing/commercial-paper reads are ADMIN. `REQUIRE_AUTH=0` bypasses `requireSession`, not `requireAdmin`.
- Phase B legal values are gated by `docs/compliance/tn-2026-legal-register.md`; no rate, threshold, base or TEJ operation code is verified until its sign-off row is complete. The legacy TEJ XML is not schema-valid — the pinned September 2026 XSD set is in `docs/compliance/tej-2026-09/`. That archive has a malformed duplicate `</xs:enumeration>` in `TEJISOPaysDevises.xsd`; tests patch a temporary validation copy, never the pinned file.
- Tax tables live in `schema.sql`, but `products.tax_profile_id` is added by `ensureColumn` **after** schema execution because it references `tax_profiles`; do not move that migration before the schema. `seedTaxDefaults()` seeds only a draft 19% sale profile and sets `tax_seeded=1`.
- Sale prices are TTC. B3 extracts VAT per line after a pro-rata global-discount allocation and freezes it in `sales.tax_breakdown_json` / `sale_items.tax_breakdown_json`; never recompute historical tax from the current profiles. Sale profiles still accept only VAT at checkout; FODEC/excise/timbre are purchase-side in B4.
- Purchase costs are HT. `purchases.total_amount` is the TTC supplier payable; recoverable tax stays out of stock cost, non-recoverable line tax is capitalised into landed cost, and fixed document taxes (timbre) are payable but not capitalised. B4 uses one VAT component per line. Purchase profile precedence is line override → SKU default (`skus.purchase_tax_profile_id`, including raw-material SKUs) → purchase header → supplier default → shop default; the line profile is frozen on `purchase_items.tax_profile_id`, and a profile assigned to SKUs, suppliers or purchase history cannot be deleted or switched to SALE.
- `skus.packaging_role` (`BOTTLE|CAP|LABEL|PACKAGING`, nullable) is packaging metadata on a raw-material SKU. Packaging is a normal BOM component; there is no second packaging-items table and no double-count guard because the BOM is the single source of recipe components.
- Purchase returns are issued as immutable internal supplier credit notes `AVF-YYYYMMDD-XXXX` (atomic `document_sequences`). A return reverses the original line's quantity/cost/tax proportionally, reduces that purchase's open supplier debt first, and puts any excess on `suppliers.credit_balance`; it must never be deleted. The draft VAT return deducts return recoverable VAT.
- A refund may pay back any tender in cash only up to the cash actually tendered on the sale (`sale.cash_paid` minus prior cash refunds); beyond that the request needs an ADMIN session and returns `ADMIN_REQUIRED`. Cashiers can still refund cash sales and route non-cash refunds to wallet/credit.
- Every refund atomically inserts a `credit_notes` avoir (`AV-YYYYMMDD-XXXX`) with shop/customer snapshots, original receipt reference and the refund tax breakdown. Never renumber or delete an issued avoir; print it via `CreditNotePrintModal`.
- Invoices are numbered on demand with an atomic annual `FAC-YYYY-0001` sequence (`document_sequences`); never renumber/reuse. Opening the A4 preview does **not** issue a number — only printing does. A receipt/ticket is not an invoice. Legal mentions are admin settings (`receipt/invoice/delivery_note_legal_mentions`) and must stay blank until the register is signed.
- Legal documents are never deleted or renumbered. Invoice/BL/avoir cancellation is admin-only, requires a reason, is blocked when the document date falls in a locked fiscal period, sets `CANCELLED` plus actor/timestamp, writes an audit entry and prints an “ANNULÉ” banner. Cancelling an avoir does not reverse the refund; cancelling a BL does not reissue one. Invoice rectification goes through the refund/avoir path. `GET /api/exports/legal-archive` produces the reproducible accountant bundle (manifest + SHA-256); retention years/note are settings only, with no automatic deletion.
- Delivery notes keep `BL-YYYYMMDD-XXXX` but use the atomic `document_sequences`; the sequence is seeded from existing BLs on first allocation for a day.
- Inventory adjustment DELETE is a reversal, not a deletion: it appends a linked `[ANNULATION]` row (`reversal_of_id`, opposite `quantity_delta`), sets `reversed_at`/`reversed_by`/`reversal_reason` on the original, and rejects a second reversal or reversing a reversal. Keep the journal append-only.
- Fiscal locks live in `fiscal_periods` (`YYYY-MM`), where a missing row means OPEN. Any new sale, refund, purchase, expense, withholding certificate, customer/supplier payment, wallet top-up, inventory adjustment, commercial-paper event, production batch, container transaction or register cash movement must call `ensurePeriodOpen(db, date)`; closing a year locks 12 months from `fiscal_year_start_month`. The only exception is a completed offline replay via `/api/sync/flush`, which is marked `late_offline`/`late_close` and audited. The full write-path table is `docs/operations/fiscal-lock-matrix.md`. VAT/withholding reports are DRAFT and admin-only.
- Legal document reads are ADMIN-only except a scoped avoir read: `/api/withholding` and every `/api/reports/*` route require an ADMIN session, `/api/credit-notes` lists/cancels as ADMIN, and `GET /api/credit-notes/:id` also allows the cashier who created the linked refund. Aging and purchase-return reports are management views, not statutory returns.
- TEJ files are immutable snapshots in `tej_declarations` (SHA-256 + stored XML). A certificate carries a pending `tej_action` (`ADD`/`MODIFY`/`CANCEL`); only marking the declaration `FILED` clears it. Never regenerate a filed period without expecting a rectificative (`ActeDepot=1`). The TEJ UI can edit a certificate’s TEJ fields and cancel it; an edited-then-cancelled filed certificate must still queue `CANCEL` (check the linked declaration, not only `tej_status`). The portal rejects friendly names with “Nom de fichier invalide”: downloads must be named `[MF]-[YYYY]-[MM]-[code acte].xml` (e.g. `1819647Q-2026-11-0.xml`).
- TEJ RS7 **acquisitions of goods/equipment/services ≥ 1,000 DT TTC** are bound to the operation code: `RS7_000001 = 1.5%`, `RS7_000002 = 1%`, `RS7_000003 = 0.5%`, `RS7_000006 = 0%` (checked directly in the TEJ certificate form). The UI auto-fills the rate when an RS7 code is selected and the server rejects a code/rate mismatch at export; other RS families/rates remain open. The DB CHECK and API accept `0 / 0.5 / 1 / 1.5 / 5 / 10 / 15`.
- A withholding certificate reference can be supplied explicitly (real portal/supplier reference such as `39665`) and must be unique; otherwise `CRS-YYYY-XXXX` is generated. The accountant convention is to reuse the invoice number; the UI suggests it when the invoice reference is entered. TEJ beneficiary category is encoded in the **full 13-character MF**: category `M` = PM, `C`/`P` = PP; `N`/`E` need confirmation, and the core 8-character MF has no category. SODEMAP's `1168830/P/A/M/000` is PM, and its PM XML was accepted by TEJ. The certificate form auto-fills and normalizes the MF to the 8-character TEJ identifier.
- Supplier credit (`suppliers.credit_balance`) is applied through `supplier_credit_applications` FIFO against open supplier debt tickets, never as cash. Credit that cannot be applied to the current open debt is carried forward on the supplier balance; an application applies `min(requested, open_debt)` and a no-debt request is a successful no-op. The supplier statement is purchases debit − payments credit − purchase-return credit − RS withholding credit and must reconcile to `open_debt − credit_balance`; credit applications are internal allocations and must not be counted again. Generating an RS certificate from a purchase reduces that purchase's open debt ticket by the withheld amount (`supplier_withholding_allocations`), so the supplier is owed the RS net plus timbre, not the full invoice total. Cancelling the certificate reverses the allocation.
- Supplier TEJ defaults live on the supplier (`beneficiary_category`, `beneficiary_id_type`, `beneficiary_activity`, `beneficiary_phone`, `default_tej_operation_code`, etc.). An RS certificate is generated from a submitted purchase invoice with `POST /api/withholding/from-purchase/:purchaseId`, linked by `withholding_certificates.purchase_id`; the base is TTC minus timbre, one non-cancelled certificate per purchase, created as `DRAFT` and never auto-filed. `purchases.payment_date` defaults to the invoice date and is used as the certificate `operation_date`; the generation endpoint also accepts an explicit `operation_date` override.
- Production ops: `npm run ops:preflight` snapshots the live DB, validates it, migrates a throwaway copy and compares core row counts. `npm run ops:restore-drill` runs a disposable backup→mutate→restore check. The deployment/restore runbook is `docs/operations/production-runbook.md`; never restore over the live DB without a pre-restore snapshot and a staging drill.
- `BACKUP_DIR` is honored by `BackupService` (else `cwd/backups`). `/api/health` is liveness; `/api/health/ready` adds DB writability, backup age and disk checks without exposing host paths. Deploy templates live in `deploy/`.
- POS search is debounced by 150 ms. E2E `addProduct` helpers must target the `pos-product-card` by product text (or press Enter with an exact barcode); clicking the unfiltered first card immediately after `fill()` adds the wrong SKU.
- POS search is global: a typed term ignores the active category/tab, `handleSearchChange` switches the tab to `Tout`, and clicking a category clears the search. `Favoris` is an automatic click-only tab (`jazira_pos_favorites_v1`, top 12 groups) after `Tout`; barcode/camera/exact-code scans must not call `recordFavoriteProduct`.
- The POS shell is `h-dvh`; `PosCatalog` must keep `h-full` on its section so the inner `pos-catalog-scroll` grid is height-constrained and scrolls independently of the cart. Removing it makes the grid grow and get clipped instead of scrolling.
- POS shortcuts are handled in one `keydown` effect: `F1`/`/` search, `F2` free item, `F3` price lookup, `F4` customer, `Ctrl+Enter` checkout, `Ctrl+Shift+Enter` exact-cash sale, `?` opens the shortcuts dialog (also in the header and mobile Outils). The handler returns early whenever a `[role="dialog"]` is open; keep it that way so typing in a modal never triggers the POS.
- A `/api/sales` POST that does not answer is aborted after 4 s for a ticket (`TICKET_POST_TIMEOUT_MS`) and queued in the offline outbox; a facture keeps the 8 s window (`SALE_POST_TIMEOUT_MS`) and is resolved by checkout intent because it can never be queued. This is safe for tickets: `/api/sync/flush` reconciles the eventual online sale by `client_request_id` and never double-decrements stock. The POS centre dock has `Quantité | Montant | Remise` keypad modes and a sticky `Ticket | Facture` control; at heights ≤820 px the quick-quantity row and paddings collapse so 1024×768 keeps the whole keypad and `C` visible.
- PWA offline shell: `public/sw.js` is a template finalised by `scripts/generate-sw.js` at build time. The cache is versioned by build id and precaches **every** `dist/assets/*.{js,css}`; precache requests send `X-No-Precompressed: 1` (the server skips `.br/.gz`), cache matching uses `ignoreVary: true`, and the cached `/` is only replaced by a new install. These are required: storing a decoded body with `Content-Encoding`, `Vary: Origin` mismatches or a newer index with older chunks all break offline module imports. Verify with `OFFLINE_BASE_URL=http://127.0.0.1:3000 npm run ops:verify-offline-shell`; `/?nosw=1` clears the worker and caches.
- POS cart preview must use `computeSaleLineTax` (not generic `computeLineTax`) and `findSaleProfile` must keep FODEC components; `tvaAmount` is VAT only, `fodecAmount` is separate, and HT + FODEC + VAT = TTC. Export sales require a 0 % VAT profile (`EXPORT_REQUIRES_ZERO_VAT`); print width is `printer_width` 58/80 with 32/48 ESC/POS columns.
- Every modal surface uses `useDialogA11y`. Inline tab dialogs bind by selector plus a `data-dialog` attribute; the topmost dialog marks lower dialogs `aria-hidden`, so tests must read success/print content from the topmost dialog.
- `npm run test:e2e` starts a dedicated seeded DB on port 3012 (`E2E_SERVER_PORT` overrides it) and Vite on 5176, so Playwright never touches the live service. `e2e/global-setup.ts` authenticates as the dev `cashier-admin` PIN `0000`. Specs 03/05/06/08/09 cover the SKU POS (cart, UoM pack barcode, every tender and split, approval, fast cash, cashier attribution, offline queue/tax snapshot, mobile drawer, refunds/avoirs, hold/draft, quick add/delivery/undo, customer create/container, blind close/Z, camera/lookup/hardware); spec 16 includes the dashboard setup checklist/employee preview axe pass, spec 18 covers the CSV article import modal and spec 19 covers the per-device register counter; do not reintroduce legacy `.product-card` / `Paiement détaillé` selectors.
- Pre-production greenfield rule: do **not** add legacy compatibility shims for pre-B3 sales or old TEJ XML. A sale without a frozen breakdown is not refundable/printable as compliant; a dev database can be reset before production.
- `device_tokens` is the long-lived cashier credential: `POST /api/auth/session` returns `device_token` when a `device_id` is supplied for a CASHIER; send it as `X-Device-Token`. It is 90-day sliding, revoked on PIN rotation/restore, and rejected by `requireAdmin`. `getCashierSession()` keeps the local identity after the short bearer expires so the POS does not block.
- Offline sync accepts a late sale/close in a locked month only through the SYNC path (`allowLateOffline`/`allowLateClose`); rows are marked `sales.late_offline`/`register_sessions.late_close` and audited. `GET /api/reports/late-offline` lists them. Online backdating still returns `409 PERIOD_LOCKED`.
- The outbox is one IndexedDB transaction; do not move wallet/stock writes back outside it. The test/SSR fallback restores the wallet manually.
- `POST /api/purchases/:id/void` is a full `AVF` supplier return plus `purchases.voided_at`; it refuses purchases that already have a return. Never delete the purchase or the return.
- `npm run ops:backfill-snapshots` is dry-run by default; `--apply` marks rows `snapshot_source = 'BACKFILL_CURRENT'`. Production writes require `ALLOW_PRODUCTION_BACKFILL=1`.
- `/api/support/bundle` is ADMIN-only and must contain build/counts/integrity/audit head only, never paths, tokens or customer data. `/api/health/ready` now performs `PRAGMA quick_check` plus a no-op write probe.
- Restore returns `409 OPEN_SESSIONS` while any register session is open; close every register first. Device tokens and bearer sessions are both revoked after restore.
- Verification campaign assets: `tests/oracle/money.ts` is an independent millime oracle (no product imports); `npm run test:invariants` is now a 20-operation harness (default 20 seeds × 300 steps, `SEEDS`/`STEPS` override); scenario suites live in `tests/verification/scenarios/` and browser specs in `e2e/10-…12-`. `npx tsx scripts/verify-scale.ts` seeds 5,000 SKUs / 20,000 sales on a throwaway DB and prints bootstrap/sync/report timings; it never touches `data/erp.sqlite`.
- Money rounding uses a relative epsilon in `toMillimes` (not `Number.EPSILON` alone): a computed half millime such as `1801.944 / 464 = 3.8835` must round to 3.884. Purchase returns value stock at the original receipt cost (`useProvidedCost`), refunds restore the original sale-move cost, and `stock_levels.value` accumulates each move's rounded `total_cost`.
- Sale-side FODEC and timbre are opt-in: a SALE tax profile may carry one VAT + one FODEC (`price_includes=1`, FODEC base `LINE_NET`), and `sale_timbre_mode` (`NONE|STANDARD|LARGE_SURFACE`, default `NONE`) adds the document timbre after TTC. The sale total stays goods TTC; `timbre_amount` is separate, tenders must equal `total_ttc + timbre`, refunds/avoirs reverse FODEC but never the timbre. MF writes use the computed control letter (`shared/tunisianMf.ts`), and all FAC/BL/AV/AVF/REC numbers pass `shared/documentNumber.ts` (≤30 chars).
- The `base` stored in `sales.tax_breakdown_json`, `refunds.tax_breakdown_json` and purchase breakdowns for a **VAT** component is the VAT base **HT + FODEC** (Code TVA art. 6-I), not HT; `subtotal_ht` is the separate HT. Do not sum the rate bases to derive HT or to add FODEC again. The 25 % VAT retention of Code TVA art. 19 bis (public entity, ≥1.000 DT TTC) is a non-cash tender (`sales.vat_retention_paid`): the customer pays the net, a full refund reverses it, and the per-sale `vat_retention_override=NONE` covers the legal exclusions (telephone/water/electricity/gas, leasing). The 1.000 DT timbre is due per **facture** only; `sales.document_type=FACTURE` applies `sale_timbre_mode` (1.000/1.5/2 DT), a `TICKET` applies no 1.000 DT and may carry the 0.100 DT `large_surface_ticket_timbre`; `sales.is_export` exempts the timbre and requires a 0 % VAT profile. The A4 invoice of a TICKET sale is refused while a facture timbre mode is on. See `docs/compliance/fiscal-verification-2026-11-27.md`.
- **Stock origin is a hard invariant:** every `recordStockMove` updates `stock_levels` (total) and exactly one `stock_origin_levels` pool (`INVOICE` = stock facturé, `NO_INVOICE` = stock libre) in the same transaction; `stock_levels = Σ origin`. Outbound cost uses the pool average. `purchases.has_invoice=0` creates stock libre, no tax profile/VAT/FODEC/RS/invoice number and an internal `RET-…` return (`is_fiscal=0`); with-invoice returns stay `AVF-…`. `rebuildStockLevels` rebuilds both caches and reports `origin_differences`.
- **Vente facturée** (`sales.document_type=FACTURE`) may consume only the `INVOICE` pool; it is refused with `409 STOCK_FACTURE_INSUFFICIENT` and is online-only (sync replay returns `FACTURE_ONLINE_ONLY`). **Vente comptoir** (`TICKET`) always consumes stock libre first, then stock facturé for the remainder, and stores `sale_items.invoice_qty/libre_qty/invoiced_qty` (+ returned counters); the invoice share is the “à facturer” quantity. The per-line Libre/Facturé toggle and `comptoir_stock_priority` priority were removed (the legacy setting is normalised to `LIBRE` and ignored). A completed offline ticket freezes its split at sync; a mixed-ticket refund restores stock facturé first. Bundles/production in a facture or in split mode are rejected (`BUNDLE_ORIGIN_UNSUPPORTED`); do not add silent mixed-origin handling.
- **Deferred invoice** lives in `fiscal_invoices`/`fiscal_invoice_items`/`fiscal_invoice_sources` and shares `FAC-YYYY-0001` with immediate invoices. It is admin-only, period-locked, frozen from the sale line, partial per ticket, allows “Client Passager”, adds 1.000 DT timbre per facture and 25 % public-entity retention at ≥1.000 DT TTC, and never moves stock again. Cancelling it is audited, never renumbers, reopens pending, and is blocked once an avoir exists. A ticket refund allocates to stock facturé first; only the invoiced share reverses VAT (fiscal columns on `refunds`), and an avoir links via `credit_notes.fiscal_invoice_id`.
- **VAT return scope A:** `/api/reports/vat-return` includes only purchases with invoice, `document_type=FACTURE` sales, issued deferred invoices and their fiscal refunds/avoirs. Tickets (until deferred) and stock libre are excluded. `GET /api/reports/pending-invoices` is the “à facturer” report; `stock-origin`, `purchases-origin`, `sales-origin` and `origin-margin` are the origin reports. The legal archive includes `fiscal_invoices` with items/sources. Never use “déclaré / non déclaré” in UI or reports.
- Fiscal-origin rollout: `fiscal_origin_mode=LEGACY` is the historical single-pool behavior; the owner flips it to `ENABLED` after the opening/preflight. Run `npm run ops:migrate-fiscal-origin` (dry-run default, `--apply` writes) on a copy first, then `ops:preflight`/`ops:restore-drill`; the runbook is `docs/operations/fiscal-origin-pilot.md`. The global daily invoice endpoint is parked (`501 GLOBAL_INVOICE_PARKED`).
