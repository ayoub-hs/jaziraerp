# Project status — single source of truth

| Field | Value |
|---|---|
| Last updated | 2026-12-14 |
| Branch | `fix/audit-2026-12` (from `inventory-v2` at `94a1964`) |
| Code HEAD | Phase 4 review fixes gate at `0bac4d7`; docs follow |
| Origin | `origin/inventory-v2`; run `git status -sb` for sync |

## Audit fix programme (2026-12-14)

Plan: [`docs/plans/audit-fix-2026-12-13.md`](plans/audit-fix-2026-12-13.md)
(includes the owner's T10 correction: **no threshold on the default stamp
duty — 1.000 DT on every invoice**, Client passager included).

Phase 1 is complete on `fix/audit-2026-12`, one ticket per commit: T1
`32300df` second sale endpoint removed · T2 `e19515c` offline sync
attribution/flags · T3 `14977ca` tax-snapshot recompute + component
versioning · T4 `a031e48` cash-out approval (D3 default 100.000 DT) · T5
`308f823` cashier own-sale scope (D5) · T6 `2dfd367` wallet top-up control
(D4 default off) · T7 `318b2d0` decimal-quantity policy · T8 `72c386a`
per-device PIN lockout + shop backstop, admin-only `/api-docs` · T28
`da5ef93` production cost fallback · T32 `95e0cda` container atomicity ·
T33 `0373bae` REQUIRE_AUTH removed · T34 `d80630d` fresh-install restore
recovery code · T29 `5baf236` production origin split + reversal · T30
`da20cd4` production lots/FEFO/output lots · T31 `34fcdf4` production
location · T35 `79747e5` symmetric rounding · T36 `aa902ca` close/stock-move
integrity. Phase 2 is complete (T9 `10139f3` · T10 `855c067` stamp duty
with NO threshold per owner correction · T11 `1f3bfa9` · T12 `b427381` ·
T13 `95d802d` · T14 `51b0e6c` · T15 `238398f` · T16 `124667b`). Phase 3 is
complete: T17 `c0204d1` catalogue Plus menu · T18 `d31d435` phone cards for
sales/closures · T19 `497b27c` catalogue cards + drawer menu · T20
`57dfe98` French everywhere (server messages, Client passager, payment
labels, Comptoir/Caisse mobile counter names) · T21 `003670d` backoffice
offline screen/banner · T22 `a5c3e50` formatMoney thousands separator +
POS bottom-bar icons · T37 `5a4aa14` rejected offline sale correction
(manager-grant scope, linked resubmission, rejection audits) · T38
`1cbc383` anonymous sync pull omits stock quantities (D11 default).
Phase 4 is complete: T23 `bf0d422` install-path docs + device-token
documentation · T24 `90ec456` CI triggers for inventory-v2/fix/** · T25
`7a3c275` blocking external-backup gate, explicit skip, 48 h warning · T26
`3dfc649` Android allowBackup=false + env-based release signing · T27
`156ee19` French user manual + install guide + MIT licence (owner choice).
Remaining: Phase 5/6 not started (owner approval required).

> This is the only file to update for current status. Dated reports and gate
> records are history; they are indexed in [`docs/README.md`](README.md).

## Live database (2026-12-12)

`data/erp.sqlite` was reset to a fresh schema on 2026-12-12 20:33 CET and the
service restarted with the latest code. It is empty (0 sales/SKUs/customers/
audit rows; one draft 19% tax profile; `is_auth_configured=false`,
`fiscal_origin_mode=LEGACY`), so first-run auth setup is required and the
register stays locked. Pre-reset backup:
`backups/pre-reset-2026-12-12_20-32-03.sqlite` (integrity ok; 11 sales,
56 SKUs, 8 customers, 1 purchase, 39 audit rows).

## Local commits not pushed

Run `git log --oneline origin/inventory-v2..HEAD` for the exact list.

## Verification (Phase 4 review fixes gate at `0bac4d7`; 2026-12-14)

Post-review fixes on `fix/audit-2026-12` (not merged/deployed): T37 E2E
race hardening `4272af4` (badge also shows for pending sync — spec now
polls the IndexedDB review flag and the corrected-sale API) · T25 backup
strengthening `b93b5c4` (`destination_dir` honored, newest-copy SQLite
integrity verification, same-filesystem detection in checklist/panel;
readiness fixture aligned `0bac4d7`) · docs alignment `5accc5a`.
Gate: unit **2,059/2,059 (340 files)**, invariants 20×300, E2E **91/91**,
build + tsc pass, preflight 13/0 + restore-drill pass on temp copies.
Audit split: production (`--omit=dev`) 8 vulns (1 critical cross-spawn,
1 high tar, 6 moderate — all via `@capacitor/cli` tree); dev-only adds 4
(vitest/tinypool critical, ws high, @vitest/mocker moderate). Branch
protection verified ABSENT on `inventory-v2`, `fix/audit-2026-12` and
`master` (GitHub API `protected: false`; details endpoint needs owner
auth). Stamp-duty rule confirmed unchanged: 1.000 DT on every invoice,
no TTC threshold, tickets only when converted, never twice.

## Verification (full Phase 4 gate at `156ee19`; 2026-12-14)

Unit **2,055/2,055 (340 files)**, invariants 20×300, E2E **91/91**, build
pass, preflight 13 controls · 0 failures + restore-drill pass (both on
temp copies; the drill uses its own mkdtemp DB). `npm audit` findings
unchanged (pre-existing; no package/lockfile change in Phase 4).

**Live DB byte-hash changed during Phase 4 without any gate command
writing to it:** a long-running server (started 2026-12-12) holds
`data/erp.sqlite` open; its WAL was checkpointed into the main file at
14:31 after owner activity visible in `audit_log` (owner setup
2026-12-12 evening, `SESSION_CREATED` 2026-12-14 11:23Z). Logical
content verified unchanged for business data: sales/SKUs/customers/
register_sessions all 0 rows, settings match the owner's Dec 12 setup,
`integrity_check`/`quick_check` ok. The running server still executes
the Dec 12 code loaded at its start — restart it to pick up this branch.

## Verification (full Phase 3 gate at `000e3cd`; 2026-12-14)

Unit **2,048/2,048 (340 files)**, invariants 20×300, E2E **91/91** (83
baseline + 8 new layout/offline/correction specs), build pass,
preflight 13 controls · 0 failures + restore-drill pass on the temp copy
(live DB SHA-256 unchanged). `npm audit` findings unchanged
(pre-existing, see below; no package/lockfile change in Phase 3).

## Verification (full Phase 2 gate at `757628d`; 2026-12-14)

Unit **2,032/2,032 (337 files)**, invariants 20×300, E2E 83/83 (full run
82 passed + spec 07 rerun 4/4 after its T10 fixture fix), build pass,
preflight 13 controls · 0 failures + restore-drill pass on the temp copy.
`npm audit` findings unchanged (pre-existing, see below).

## Verification (full Phase 1 gate at `b62b430`; 2026-12-14)

Unit **2,000/2,000 (331 files)**, invariants 20×300, E2E 83/83, build pass,
preflight 13 controls · 0 failures + restore-drill pass on the temp copy.
`npm audit` high/critical findings unchanged (pre-existing, see below).

## Verification (Phase 1 part-one gate at `4f882f4`; 2026-12-14)

| Check | Result |
|---|---|
| `npx vitest run` | **1,951 passed / 1,951; 324 files**; ~609 s (baseline 1,886 at `94a1964` + 65 new) |
| `npm run test:invariants` | **20 seeds × 300 steps**, 0 failures |
| `npm run test:e2e` | **83 passed / 83** |
| `npm run build` | exit 0; 71 SW URLs precached |
| `ops:preflight` / `ops:restore-drill` | 13 controls · 0 failures / pass — run on a byte-copy of the live DB in `/tmp` (initialized copy; 2 expected fresh-DB warnings); live `data/erp.sqlite` SHA-256 unchanged throughout |
| `npm audit --omit=dev --audit-level=high` | **FAIL (pre-existing)**: 8 vulnerabilities incl. 1 critical (cross-spawn) and 1 high (tar), transitive via `@capacitor/cli`; `package.json`/lockfile unchanged since baseline. Not addressed by Phase 1 tickets |

## Verification (batch gate at `2642066`; 2026-12-11)

Per-ticket changes use a targeted gate; the full unit/E2E/ops gate runs per batch and before a push/milestone. Latest per-ticket gates: `b6b39a8` promotions — 79 targeted API/POS/UI tests, build, `e2e/08` 11/11; `9ac6cce` expired-lot refusal — 127 sale/refund/lot/sync tests + build; `93abdd9` full stocktake sweep — 8 stocktake API/UI tests + build; `60acc04` non-restock returns — 55 refund/serial/UI tests + build; `8032ff0` bulk price preview — 29 catalogue/bulk-price API/UI tests + build; `c8bf157` serialized-line guard — 21 cart tests + build; `b1c11f7` stocktake E2E; `4f10d8f` coupon VAT golden — 6/6 promotions tests; `6f30da8` exchange link — 102 sale/refund/UI tests + e2e 09; `ac9d91c` per-device sale location — 118 sale/refund/sync/location tests + e2e 25; `b418ebc` reservation policy — 4 policy tests + build; `2915da2` recall campaigns — 3 API + 2 UI tests + build; `e33941f` loyalty points — 138 sale/refund/loyalty/settings tests + build, e2e 08 12/12; `6896a2b` supplier proposal — 2 report tests + build; `91fc8c0` location projection/readiness test pinning — 7 files, 64 tests; `2642066` test-runner hardening — full suite green.

| Check | Result |
|---|---|
| `npx vitest run` | **1,886 passed / 1,886; 317 files**; **449.68 s**, exit 0 (2026-12-11, after the per-file DB close and single-transaction reset) |
| `npm run build` | exit 0 at `91fc8c0`; TypeScript + Vite; 73 SW URLs precached |
| `npm run test:invariants` | **20 seeds × 300 steps**, 0 failures (2026-12-11, after promotions, refund restock, expired lots and stocktakes) |
| `npm run ops:preflight` | **13 controls · 0 failures** at the batch gate: snapshot `preflight-2026-12-11_16-15-39.sqlite` (sha256 `fd833bef…`), throwaway migration with promotions/refund-restock columns, no row loss |
| `npm run ops:restore-drill` | **pass** (backup → mutate → restore, marker/SKU/supplier restored, integrity ok) |
| `npm run test:e2e` | **83 passed / 83** across 25 specs (desktop, tablet, 384/790 mobile); specs 08 coupon + loyalty, 24 physical inventory, 25 per-device sale location |
| `npm run test:5k:measure` | 2026-12-09 re-run: desktop cold/warm **1,106/745 ms**, 4× CPU cold **2,122 ms**, 4× CPU warm **1,202–1,664 ms** (budget <1,000 ms — miss reproduces at Phase 0 `7a15b3d` too), search debounce **117 ms** (pass), DOM 100. Pre-Phase 2 additions. See [`testing/performance-budgets.md`](testing/performance-budgets.md) |

> **Test harness (2026-12-11):** the full suite used to accumulate one open
> SQLite connection (32 MB cache each) per test file until the host swapped and
> hooks hit the 10 s busy timeout. `tests/setup.ts` now closes the singleton
> after every file, and `resetTestDb()` drops/recreates the 93-table schema in
> one transaction (~300 ms → ~25 ms). The same suite that recorded 5–13
> timeouts now passes 1,886/1,886 in 7.5 min. No timeout threshold was raised.

> **Disk cleanup (2026-12-11):** 3,171 stale `/tmp/erp-test-*` databases
> (5.3 GB) from earlier runs were removed; the root filesystem is now ~87 %
> used (~30 GB free) instead of 99 %. The readiness tests stub `statfsSync`, so
> the healthy and critical disk mappings are asserted deterministically on any
> host.

> **2026-12-09 Phase 0:** the five handover failures were re-run and triaged.
> Two real fixture bugs were fixed (seed product count 53→54; SecurityTab
> session expiry date). `readiness` and the opening-wallet customer case passed
> in the clean full run. See
> [`testing/baseline-2026-12-09.md`](testing/baseline-2026-12-09.md).

Unit/API and E2E runs used throwaway `/tmp` databases. `ops:preflight` took a
read-only snapshot of `data/erp.sqlite` and migrated a throwaway copy; no live
row was written and the service was not restarted.

## Phase 0 — shipped 2026-12-09

| Area | Landed | Not yet |
|---|---|---|
| Roles | `ADMIN`, `MANAGER`, `CASHIER`, shared capability matrix, tested SQLite CHECK rebuild, manager session TTL/idle, device tokens stay CASHIER-only | Manager back-office tabs; most operational routes still `requireAdmin` |
| Approvals | MANAGER PIN for 10 operational scopes; single-use/entity-bound grants; manager direct price-override/refund capability; master stays ADMIN | Consumers for void/no-sale/credit/stock-adjust/employee/price-floor; biometric |
| Audit | `device_id`, `counter_name`, `register_session_id`, `severity`, `exception_type`; hash chain; `GET /api/security/exceptions` for ADMIN/MANAGER; Security-tab exception log/CSV | Manager-only exception tab; retention/PII policy, DB append-only trigger |
| Profile | `shared/posProfile.ts`: profile/modes + 14 default-off flags with owner/phase/dependencies/conflicts; `/api/capabilities` returns the resolved profile; settings validation | Settings UI, progressive-disclosure wiring, pack manifest/installer |
| Safety | `/api/catalog-v2/sales` no longer trusts `actor_role` from the payload | v2 sale engine still needs register/tender/idempotency parity with `createSale` |
| Docs | capability matrix, duplicate audit, ADR-002…005, UX inventory, baseline record | Owner/accountant sign-off for the ADRs |

Phase 0 deliberately did **not** start variant/serial/lot, orders/quotes,
promotions, loyalty, mobile field or pack work. See the
[capability matrix](plans/capability-matrix-2026-12-09.md).

## Phase 1 — in progress 2026-12-09

| Ticket | Landed | Not yet |
|---|---|---|
| Catalogue search | `GET /api/pos/catalogue` keyset page (limit ≤200, search by name/code/barcode, category, cursor); POS online search (2+ chars, 100 results) with local-stock overlay and offline/error fallback | Full paged bootstrap for 50k; virtualized list; recent-item telemetry |
| Quantity × scan | Active-line keypad is controlled by `PosApp`; a scan consumes the typed QUANTITY buffer, adds it in the scanned UoM, clears it and reports the result | Scan-to-increment setting |
| Scan feedback | Beep, toast and a short success ring on the scanned cart line | Configurable sound/visual preference |
| Pack/unit prompt | A scan that resolves to a different UoM for a SKU already in the cart opens an explicit conditionnement dialog: add a separate line or cancel; never silently mixes | Remember the choice per product; offer a unit/pack conversion preview |
| Percent discounts | `shared/discounts.ts` percent→TND (3 decimals, clamped); line and global DT/% editors; the stored truth remains TND | Employee purchase; promotion stacking |
| Cash rounding | `cash_rounding_mode` default `NONE`; `NEAREST_50` cash-change rounding; sale/refund columns, Z expected-cash, sync freeze/mismatch audit, settings selector; no printed line | Owner sign-off before enabling on the live counter |
| Exception log UI | Shared read-only panel in Security and a dedicated `EXCEPTIONS` tab for ADMIN/MANAGER (session + `view_reports`); severity/type/actor/device/counter, before/after/metadata, severity/search filters, pagination and CSV export | Date/action/actor filters; retention/PII policy; dashboard counters |
| Approval UX | Checkout modal shows requester/counter/before-after and a reason code; the grant stores it and the audit records it | Refund approval reason; approval timeout countdown |
| Sync health | Offline panel shows network state, last successful flush and review count; a failed flush keeps the previous timestamp | Per-item last error/age; pause/resume; observability export |
| Error recovery | POS catalogue alert offers Réessayer (silent refresh, cart/session kept) | Support code on every error; offline retry banner |
| Regression | 1,721 unit/API, 78 E2E, 20×300 invariants, build | 5k re-run: search debounce passes; 4× warm boot misses on this host (also misses at Phase 0 baseline); 20k not rerun |

## Phase 2 — in progress 2026-12-09

| Ticket | Landed | Not yet |
|---|---|---|
| Stock locations | `VAN`, `POP_UP`, `MARKET` types behind a tested rebuild; `loc-main` preserved; ADMIN `GET/POST/PUT/DELETE /api/inventory/locations`; atomic `POST /api/inventory/transfers` preserving origin/value; referenced locations soft-deactivate; cycles/default location protected; per-device POS sale location with per-location stock projection and refund restore | Per-location cost policy, per-location reporting drill-down |
| Variants / serials / lots / locations / kits / price lists / promotions / returns | Variant matrix with per-SKU images, bulk flag/policy edit, any-option price/barcode/image variant editor (2-D or flat) + option-value rename, lot/FEFO sales + expired-lot sale refusal (`LOT_EXPIRED`) + purchase lot entry/return + expiry watch/recall report + location/lot stocktake with optional zero-stock sweep, serial/IMEI registry with purchase receipt + sale/refund + warranty activation + supplier return + SAV lookup + SAV/RMA queue + printable deposit slip, SKU tracking editor, location/transfer panel + reservations/ATP + BLOCK sale enforcement + per-device POS sale location + `stock_reservation_policy=ALL` protection + lot/serial recall campaigns with contact CSV, VIRTUAL bundle component editor + online substitute, server-priced coupons (Settings → Promotions + POS code dialog, frozen redemption), catalogue bulk-price preview/apply with history, shrinkage reasons + loss report, velocity-based replenishment report, recorded gift receipts with code/expiry/refund verification, damaged/expired returns that skip stock restoration with a mandatory reason | Trade-in, automatic recall notification, serialized return without a receipt, per-location cost policy, price lists (parked), promotion stacking/scoping, return-without-receipt, bundle legacy consolidation (excluded by owner) |
| Returns / exchanges | Refund wizard with restock choice/reason, avoir issuance, gift receipts, exchange as an avoir linked to its replacement sale (`sales.exchange_refund_id`/`refunds.exchange_sale_id`, online-only) | Return without receipt; non-restock returns not counted in the shrinkage report |
| Regression | Full suite covers locations, transfers, variants, lots, lot-aware sale/refund, serial registry, coupons (including a frozen VAT golden), loyalty points, refund restock choices, exchanges, per-device sale locations, reservations, recalls and physical inventory; **83 E2E over 25 specs at `2642066`**; **1,886/1,886 unit**; 20×300 invariants | 5k/20k performance not rerun |

## Phase 3 — in progress 2026-12-11

| Ticket | Landed | Not yet |
|---|---|---|
| Loyalty points | `loyalty_accounts`/`loyalty_transactions`, settings (enabled/earn rate/point value/min/max cart share), ADMIN adjust + liability report, session quote, sale redemption as a VAT-recomputed discount, earn on net TTC, proportional refund reversal, POS points dialog (online-only), Settings → Ventes fields | Gift cards, tiers, expiry, automatic campaigns, customer-360 points panel |
| Orders / B2B / mobile | Existing delivery orders, portal ingest, customer/supplier statements, aging, device tokens/revocation, responsive POS, van/market locations | Quotes/deposits/layaway, BOPIS pick/pack, routes/visits, price lists (parked), automatic notifications |

## Phase 4 — in progress 2026-12-11

| Ticket | Landed | Not yet |
|---|---|---|
| Replenishment proposal | Velocity report grouped by last supplier (SKU count, suggested qty/value, SKU list), supplier CSV export, read-only | Lead-time forecast, confidence, approval workflow, purchase-order creation, scheduled reports |
| Scale / hardware / lanes | Multi-counter sessions, hardware drawer/scanner, device-token revocation, stock locations | Supervisor station, cash pickup/dual control, TPE/scale/display/label/KDS, installer/CI, 50k performance |

## Gates

| Gate | State |
|---|---|
| Gate 1 | **Approved with two owner waivers** (2026-11-28) |
| Gate 2 | **Not signed**; implementation in progress |
| Legal register | **Unsigned**; no row is `VERIFIED` |
| Legal signatories | Expert-comptable, avocat fiscaliste and owner are **pending** |

## Product model

- **One installation = one business / one legal entity** (one MF, one tax
  regime).
- `business_preset` (`STORE`, `BOOKSHOP`, `MANUFACTURING`, `RESELLER`, `ALL`)
  and `enabled_modules` configure that business’s operational parameters.
- This is **not multi-tenancy**: there is no `business_id` or shared control
  plane. See [`docs/plans/multi-business-notes.md`](plans/multi-business-notes.md).
- The live database was **reset to a fresh v2 schema on 2026-12-03** and then
  seeded with the realistic demo dataset (`npm run seed:realistic`): 54
  products / 56 SKUs (44 simple sellable, 3 size variants of the variable
  “Savon Liquide Mains” and 9 raw materials), 8 customers, 3 suppliers, 1
  purchase, 4 client orders, 6 delivery zones, 4 container types and 11,461
  stock units split **2,264.5 stock libre / 9,196.5 stock facturé**. Auth is
  configured and
  `fiscal_origin_mode=ENABLED`. The pre-seed fresh DB is preserved at
  `backups/pre-demo-seed-2026-12-03.sqlite`; the previous v2 test database is
  at `backups/preflight-2026-12-03_11-05-47.sqlite`. Opening stock entered
  manually must use `NO_INVOICE` when there is no supplier invoice. Tickets
  consume stock libre first; factures consume only stock facturé.

## Open items

- `bookshop` is `COMPLETE` for its current scope: service price settings,
  optional quantity tiers and the POS service sale workflow are implemented.
  Its reclassification into a preset (rather than a module) remains a later
  product task.
- Gate 2: accountant sign-off on the D4/D5 matrix and FODEC rules; physical
  hardware verification; Arabic/RTL decision; installer/EULA/first CI;
  one-counter pilot.
- `npm run test:sqlite:durability` has only been run in the sandbox, not on the
  real counter machine.
- Legal/tax values remain `DRAFT`/`OPEN` until the named signatories sign the
  register.
- The capability and pilot decisions are recorded in
  [`ADR-001-capabilities-and-pilot.md`](plans/ADR-001-capabilities-and-pilot.md).
  Arabic/RTL is deferred for the pilot; the bookshop is the pilot trade.
- Cash rounding is **implemented default-off**: `cash_rounding_mode=NONE`, with `NEAREST_50` available for when the owner signs. It rounds the cash change only, stores `cash_rounding_amount` internally, prints no line, reverses on refunds, and freezes/audits the mode on sync. See [`ADR-006-cash-rounding.md`](plans/ADR-006-cash-rounding.md).
- The POS platform program is active. **Phase 0 is implemented** (MANAGER role,
  capabilities, manager approvals, audit/exception context, profile/flag
  registry, capability matrix + ADRs). **Phase 1 is in progress**: server
  catalogue search + POS online search, quantity×scan, pack/unit prompts,
  percent→TND discounts, exception log UI, sync-health panel and error retry are
  landed. Remaining Phase 1 work: paged/bootstrap for 50k, cash-rounding owner
  sign-off, training/onboarding and the target-hardware performance gate. See
  [`plans/pos-platform-handover-2026-12-08.md`](plans/pos-platform-handover-2026-12-08.md)
  and [`plans/capability-matrix-2026-12-09.md`](plans/capability-matrix-2026-12-09.md).

## Canonical documents

| Topic | Document |
|---|---|
| Documentation index | [`docs/README.md`](README.md) |
| Legal register | [`docs/compliance/tn-2026-legal-register.md`](compliance/tn-2026-legal-register.md) |
| Accountant questionnaire | [`docs/compliance/accountant-questionnaire.md`](compliance/accountant-questionnaire.md) |
| Gate 2 detail | [`docs/testing/gate2-status-2026-11-28.md`](testing/gate2-status-2026-11-28.md) |
| Performance budgets | [`docs/testing/performance-budgets.md`](testing/performance-budgets.md) |
| Production runbook | [`docs/operations/production-runbook.md`](operations/production-runbook.md) |
| Fiscal lock matrix | [`docs/operations/fiscal-lock-matrix.md`](operations/fiscal-lock-matrix.md) |
| Module gate matrix | [`docs/operations/module-gate-matrix.md`](operations/module-gate-matrix.md) |
| CSV article import | [`docs/operations/csv-article-import.md`](operations/csv-article-import.md) |
| Capability & pilot decisions | [`docs/plans/ADR-001-capabilities-and-pilot.md`](plans/ADR-001-capabilities-and-pilot.md) |
| POS platform handover | [`docs/plans/pos-platform-handover-2026-12-08.md`](plans/pos-platform-handover-2026-12-08.md) |
| Phase 0 capability matrix | [`docs/plans/capability-matrix-2026-12-09.md`](plans/capability-matrix-2026-12-09.md) |
| Phase 0 duplicate audit | [`docs/plans/duplicate-audit-2026-12-09.md`](plans/duplicate-audit-2026-12-09.md) |
| Manager role ADR | [`docs/plans/ADR-002-manager-capabilities.md`](plans/ADR-002-manager-capabilities.md) |
| Stock/serials/lots ADR | [`docs/plans/ADR-003-stock-locations-serials-lots.md`](plans/ADR-003-stock-locations-serials-lots.md) |
| Order model ADR | [`docs/plans/ADR-004-order-document-model.md`](plans/ADR-004-order-document-model.md) |
| Discount/employee ADR | [`docs/plans/ADR-005-discount-approval.md`](plans/ADR-005-discount-approval.md) |
| Cash rounding ADR | [`docs/plans/ADR-006-cash-rounding.md`](plans/ADR-006-cash-rounding.md) |
| UX inventory | [`docs/design/ux-inventory-2026-12-09.md`](design/ux-inventory-2026-12-09.md) |
| Phase 0 baseline | [`docs/testing/baseline-2026-12-09.md`](testing/baseline-2026-12-09.md) |
