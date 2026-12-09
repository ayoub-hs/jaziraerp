# POS platform handover — Manager, profiles, vertical packs, and UX-first scale-up

**Status:** Draft implementation handover. Phase 0 (tickets 1–12) is
implemented as of 2026-12-09; see [`../STATUS.md`](../STATUS.md) for current
facts. This document remains the programme plan, not the status page.
**Date:** 2026-12-08
**Branch at handover:** `inventory-v2`
**HEAD at handover:** `4b01679 feat(pos): focus the keypad on quantity` (verify before starting)
**Scope:** One installation = one business, one legal entity. Multi-counter, no multi-tenancy.
**Primary audience:** The next implementation session/team.

---

## 0. How to use this document

Read in this order:

1. [`AGENTS.md`](../../AGENTS.md) — invariants, security, fiscal, stock, offline, UI rules.
2. [`docs/STATUS.md`](../STATUS.md) — current branch, tests, gates, open items.
3. This document — sequence, decisions, UX charter, workstreams, handover.
4. [`docs/plans/ADR-001-capabilities-and-pilot.md`](ADR-001-capabilities-and-pilot.md) — capability registry decisions.
5. [`docs/design/stitch/POS_MAIN_SCREEN.md`](../design/stitch/POS_MAIN_SCREEN.md) and [`docs/design/stitch/current-pos/README.md`](../design/stitch/current-pos/README.md) — current POS layout and references.
6. The relevant code and tests **before** changing a contract.

Rules for the next session:

- Do **not** start with schema changes. Start with the Phase 0 audit and ADRs.
- Do **not** treat UX as a final polish phase. Every story has UX acceptance criteria.
- Do **not** add a second approval, audit, stock, order, pricing, sync, or mobile POS system.
- Do **not** touch the live database without a backup and the operations runbook.
- If a result contradicts this plan, stop and write an ADR; do not patch around it.

---

## 1. Why this plan exists

The POS has a strong core:

- SKU/UoM catalogue, cards/list views, 1440/1024 layouts.
- Stock origin (`INVOICE`/`NO_INVOICE`), fiscal sales, FAC/BL/AV/AVF/REC.
- B2B customer card, credit/debt, multiple tenders, split tender.
- Offline queue, device receipt numbers, register sessions, blind count/Z.
- Themes, keyboard shortcuts, scanner/camera, 44 px targets.

The next step is not “more screens.” It is a platform that can serve grocery, bakery, fashion, bookshop, furniture, high-tech, tools, bazar, wholesale/vans, online, and small/large markets **without forking the POS** and **without regressing** the fiscal, stock, offline or UX invariants.

The requested program adds:

- `MANAGER` between `ADMIN` and `CASHIER`.
- Manager approval by PIN/biometric, never by sharing an admin session.
- Immutable exception log with who/what/when/device/counter/before/after.
- Employee purchase and discount rules.
- Business profile fields and optional feature flags.
- Progressive disclosure per vertical.
- Variant matrix, serial/IMEI, lots/expiry, kits, locations/ATP.
- Quotes/deposits/orders/layaway, loyalty/gift cards, promotions, price lists, routes.
- Server search/pagination, performance budgets, offline contract, observability.
- Mobile field flows.
- Integrations, hardware, installer/CI, support.

The risk is equally large: duplicate systems, hidden regressions, fiscal drift, a bloated UI, and an unusable POS for the cashier. This plan is designed around those risks.

---

## 2. Current baseline at handover

Verify everything in this section before starting.

### 2.1 Runtime

| Item | Value |
|---|---|
| Branch | `inventory-v2` |
| HEAD | `4b01679` |
| Live service | `127.0.0.1:3000` (`jazira-erp.service`) |
| Dev server | `127.0.0.1:5174` |
| Live DB | `data/erp.sqlite` — **protected**, do not reset/reseed |
| Build | `npm run build` clean; live serves `index-DCpDh7QF.js` |
| Health | `/api/health` 200 |
| Readiness | `/api/health/ready` 200, `degraded` (`disk: low`) |

Disk note: root filesystem was ~97% used at handover; npm cache was cleared once. Do not delete data or backups without approval.

### 2.2 Last recorded tests

- Full `npm test`: **1666 passed / 5 failed / 1671** at the earlier `a4bf811` baseline.
  - `tests/seed.test.ts` — 2 failures.
  - `server/routes/readiness.test.ts` — 2 failures.
  - `src/components/backoffice/tabs/SecurityTab.test.tsx` — 1 failure.
- After the latest POS keypad changes: POS unit **70 passed**, affected E2E **17 passed**, larger POS E2E **45 passed**.
- **Re-run the full suite at handover and record the exact result before calling any gate green.**
- Do not weaken or skip tests to make a gate pass. Triage the five baseline failures first.

### 2.3 Shipped POS UX baseline

- Desktop: three columns (catalogue / cart / totals-keypad dock).
- 1440 list mode: `473 / 557 / 362`; cards at 1280–1439 use `450 / 320`; 1024 uses cards and `420 / 300` with catalogue `268`.
- Catalogue: cards/list toggle, Favoris, global search, recent/frequent behavior, 100-card DOM cap.
- Cart: line summary selects the active line; conditionnement next to quantity; consigne next to delete; no line tag/duplicate; mobile drawer keeps the inline editor.
- Dock: customer picker, total/facture summary, stock split, timbre/retention, `Ticket | Facture`, global Remise, always-on active-line keypad.
- Keypad: `Quantité | Prix | Remise`; quantity is first/default; clicking/adding a line resets focus to quantity.
- Themes: Calm default, Lumina, Warm, Daylight, Keycap; global theme separate.
- Print: thermal/A4/BL/avoir; pure white print isolation; legal mentions blank until signed.
- Accessibility: `useDialogA11y`, 44 px targets, axe coverage for key dialogs.
- Design references: [`current-pos/`](../design/stitch/current-pos/) updated for the always-on editor and quantity focus.

### 2.4 Existing foundations to reuse — anti-duplication audit

| Domain | Reuse | Extend | Never duplicate |
|---|---|---|---|
| Roles/auth | `cashiers`, `auth_sessions`, `device_tokens` | `MANAGER`, capabilities, manager sessions | Second session model |
| Approvals | `approval_grants`, `/api/auth/approve`, `approvalService` | Manager approver, new scopes, biometric | Second approval system |
| Audit | `audit_log`, `writeAudit`, hash chain | device/counter/register/severity, exception view | Second exception table |
| Profile | `business_preset`, `enabled_modules`, `/api/capabilities` | `pos_profile`, flags, pack manifest | Per-vertical forks |
| Catalogue | `product_models`, `skus`, `catalog_changes` | server search, matrix UI, recent | Second catalogue |
| Stock | `stock_locations`, `lots`, `stock_moves`, `stock_levels`, `stock_origin_levels` | serials, reservations/ATP, VAN/POP_UP/MARKET | Parallel stock tables |
| Kits | `bundle_items`, `catalogV2SaleService` | audit/consolidate, substitution | Third bundle table |
| Orders | `client_orders`, `sales`, `fiscal_invoices` | quote/deposit/layaway, one state machine | Parallel orders |
| Pricing | `shared/pricing.ts`, tax engine, `price_update_batches` | price lists, promotions, schedules | Pricing in components |
| Checkout | tender policy, credit/debt, register, credit notes | TPE, rounding, gift card tender | Second payment rules |
| Customer | customers, wallet/debt ledgers, MF | loyalty/gift card ledgers, 360 | Balance fields |
| Offline | outbox, sync queue, device receipt, PWA | sync health, conflict rules, contracts | Second sync |
| Mobile | responsive PosV2, camera, PWA | device mgmt, field flows | Second POS shell |

### 2.5 Existing partials that require an audit before building

- `product_bundle_items` (legacy) vs `bundle_items` (v2): choose one, migrate, deprecate.
- `stock_locations` exists but only `STORE|WAREHOUSE|SHELF|PRODUCTION`; POS uses `loc-main`.
- `lots` exists with expiry, but POS lot selection/FEFO is not a complete flow.
- `client_orders` is a delivery-order table; it is not yet a quote/deposit/layaway model.
- `approval_grants` is ADMIN-only and has three scopes.
- `audit_log` has before/after and hash chain but no device/counter/register columns.
- Search is primarily client-side; server-side search/pagination is not complete.
- Promotions, price lists, loyalty, gift cards, serials, routes, employee purchase are missing.
- `MANAGER` is absent from `cashiers.role` and `auth_sessions.role` CHECK constraints.

---

## 3. Non-negotiable invariants

These are from `AGENTS.md`; repeat them in every PR review.

### 3.1 Stock and inventory

- `stock_levels = Σ stock_origin_levels` per SKU/location/lot.
- A facture consumes only the `INVOICE` pool; a ticket consumes libre first, then invoice.
- A sale that takes stock negative is reported and audited; `BLOCK` is enforced only online.
- Bundles/production in a facture or split mode are rejected (`BUNDLE_ORIGIN_UNSUPPORTED`); do not silently add mixed-origin handling.
- Inventory adjustment delete is a reversal, never a row delete.
- No family-level stock, price or barcode. Stock/price/barcode always belong to a SKU.

### 3.2 Fiscal and money

- Sale prices TTC; purchase costs HT; tax breakdown frozen on the sale.
- Never recompute historical tax from current profiles.
- FAC/BL/AV/AVF/REC numbers are sequential, immutable, never reused.
- Timbre, VAT retention, FODEC, export 0 %, period locks, legal archive: no change without legal sign-off.
- Money is TND with 3 decimals; use `formatMoney`/`formatDinars`; no float shortcuts.
- Relative epsilon rounding; do not replace `toMillimes`.

### 3.3 Register, offline, security

- Blind count is hidden until confirmed; expected cash/variance only after close.
- Register sessions are per counter and per browser; do not adopt another counter.
- Offline outbox is one atomic transaction; `queueOfflineSale()` is the only path.
- `client_request_id` idempotency; never double-decrement stock or double-charge.
- Facture is online-only; late offline sale/close only via sync with markers/audit.
- Device tokens are cashier-only; they can never satisfy admin authorization.
- Admin/manager approval is a scoped, single-use grant; never share an admin session.

### 3.4 UI/UX

- One POS shell; no legacy `DesktopPos`/`MobileRegister`/second checkout tree.
- 44 px minimum touch targets; 48–56 px primary CTA.
- `h-dvh`; no page scroll on the POS; catalogue and cart scroll independently.
- 100-card DOM cap; list mode virtualized; no layout shift.
- Semantic Lumina/Calm tokens only; no hardcoded app surfaces.
- Print documents pure white; `print:*`, `.printable-document`, `.printable-receipt`, `.printable-slip`.
- Dialogs use `useDialogA11y`; focus trap, aria-hidden, Escape.
- No fake FAC/BL number in the cart; legal numbers only on issuance.
- Do not reintroduce removed line tag/duplicate/options/UpdateBanner/second shell.

---

## 4. UX/UI charter — a first-class workstream

UX is not “make it pretty.” In a POS, UX determines speed, error rate, shrink, training time and trust. Every epic below has UX deliverables and a UX gate.

### 4.1 UX principles

1. **Speed is a feature.** The cashier’s hands should never wait for the UI. Target feedback <100 ms; no blocking spinner without a timeout and recovery.
2. **One primary action per screen.** `Encaisser`/`Valider` is obvious; secondary actions are quieter.
3. **Progressive disclosure.** Show only what the business profile needs. Grocery must not see serial/IMEI; bakery must not see size/colour matrix; high-tech must see serial/warranty.
4. **Scanner-first/keyboard-first desktop.** Search, scan, quantity, tender and approval must be reachable without a mouse. Keep shortcuts and focus behavior.
5. **Thumb-first mobile.** Bottom nav, cart drawer, sticky total, large targets, one-hand flow, minimal typing.
6. **Error prevention beats error messages.** Disable invalid actions, show why, offer the next step; never a dead end.
7. **Undo for reversible, confirm for destructive.** Clear/remove/hold/refund/void rules must be explicit.
8. **Trust through transparency.** Before commit, show price source, discount, tax, timbre, stock origin, credit impact and what will be printed/issued.
9. **Consistency.** Same labels, icons, placement, color meaning and money format across desktop/mobile/back office.
10. **Design for failure.** Offline, printer jam, scanner dead, network flap, expired session, duplicate submit, disk full, sync conflict.
11. **Accessibility by default.** 44 px, focus, contrast, screen reader, keyboard, reduced motion, font scaling, RTL-ready labels.
12. **Localization.** French first; Arabic/RTL is a planned phase, not an afterthought; TND 3 decimals; Tunisian conventions.
13. **Density with breathing room.** Grocery/bazar speed vs furniture/high-tech detail; profile-driven, not one compromise.
14. **No modal overload.** Use the dock/inline where it preserves context; reserve dialogs for decisions and irreversible actions.
15. **Motion with purpose.** Feedback and transitions only; respect `prefers-reduced-motion`.

### 4.2 Visual system rules

- Use Lumina semantic tokens: `bg-surface`, `bg-surface-container`, `text-on-surface`, `border-surface-container-highest/60`, `text-success/warning/info`, `bg-surface-inverse`.
- Calm is the default POS palette; Lumina/Warm/Daylight/Keycap are local choices.
- Money: tabular monospace, 3 decimals, `12.500 DT`; never truncate.
- Typography: product name 2 lines max in cards; list rows 1 line + meta; no text smaller than 12 px for operational data (10 px only for secondary metadata and never the only signal).
- Touch: 44×44 px minimum; 48–56 px primary; 8 px spacing rhythm.
- Focus: visible 2 px ring; never remove browser focus without replacement.
- Contrast: WCAG AA; verify in dark, light and sunlight/Daylight themes.
- Status: do not rely on color alone; pair with icon/text.
- Print: pure white background, black text; no app chrome.

### 4.3 Required states for every screen

Design and test all of these, not only the happy path:

| State | Required UX |
|---|---|
| Loading | Skeleton or stable placeholder; no layout jump; timeout message after 4–8 s |
| Empty | Explain why and the next action; no blank panel |
| Error | Cause + retry + support code; preserve entered data |
| Offline | Clear badge, queue count, what still works, what is blocked |
| Syncing | Progress, pending count, last success, retry/pause if safe |
| Pending approval | Who must approve, scope, before/after, timeout, deny path |
| Permission denied | Role/capability explanation; no hidden action that looks broken |
| Conflict | What changed, server/client values, safe resolution, audit |
| Success | Receipt/next action; no ambiguity about what was saved |
| Undo | Visible window, clear target, no overlapping undo traps |
| Partial data | Show what is known; mark missing; do not fake values |
| Locked/period | Explain fiscal lock; offer read-only/print or admin path |

### 4.4 Core interaction patterns

#### Active-line dock editor

- One keypad, always visible, `Quantité | Prix | Remise`; quantity is first/default.
- Clicking a line selects it; adding a line makes it active; default is the first line.
- `Valider` applies to the active line; `C` clears the buffer.
- Show the active line name, code, stock split and `à facturer` badge without hiding the keypad.
- Price mode shows unit price; quantity × unit price is visible on the line; no hidden math.
- At ≤820 px height, collapse secondary detail rows first; keep keypad, `C`, totals and commit visible.

#### Scan and quantity

- Scan feedback: sound + visual flash + toast; target line is unambiguous.
- Typed quantity then scan must add the scanned SKU with that quantity in the scanned UoM and clear the buffer (P0).
- Define existing-line behavior: add vs replace; show the result; undo.
- Pack/unit: if a barcode matches a pack and the cart has a unit, prompt or use the correct UoM; never silently mix.
- Damaged barcode: manual code entry, camera fallback, search by name/code.

#### Manager approval

- Modal shows: action, scope, entity, before/after, reason code, requester, device/counter.
- Approver enters own PIN or uses biometric; never the cashier’s PIN; never an admin bearer.
- Approve/deny; short TTL; single use; consumed inside the transaction.
- Timeout returns to the sale without losing data.
- Audit records approver, role, device, counter, before/after and the linked grant.

#### Exception log

- Read-only, filterable by date/action/actor/device/counter/severity.
- Before/after diff, reason, approval link, export.
- Immutable; no edit/delete; retention/PII policy.
- Cashier sees own exceptions? Manager/ADMIN see all; permissions explicit.

#### Profile and pack onboarding

- A setup wizard with a preview: “This is what your POS will look like.”
- Progressive disclosure matrix; warn when disabling a feature with historical data.
- Pack install is idempotent: defaults, sample data, reports, receipt templates, import mapping, training script.
- Skip/undo; no silent data overwrite; ADMIN-only.

#### Vertical-specific patterns

- **Grocery:** scan/scale/PLU, promotions, expiry/lot, queue busting; no serial fields.
- **Bakery:** production/BOM, pre-orders, pickup slots, labels/allergens, wastage.
- **Bookshop:** ISBN metadata, school lists, special orders, used books.
- **Fashion:** size × colour matrix, per-variant stock/barcode, returns/exchanges, gift receipt.
- **Furniture:** quote/deposit, dimensions/swatches, delivery slot, assembly, damage claim.
- **High-tech:** serial/IMEI, warranty, activation, trade-in, RMA.
- **Tools:** kits, serials/warranty, B2B quotes/project lists.
- **Bazar:** no-barcode lookup, shelf/bin, unit price, price check, clearance.
- **B2B/wholesale:** price list, quantity breaks, credit/aging, quote/proforma, statements.
- **Vans:** route/visit, van stock, offline, pre-orders, empties, POD, COD.
- **Online/BOPIS:** pick/pack, substitution, ID/age check, handoff, returns, stock reservation.
- **Large market:** multi-lane, supervisor station, cash pickup, queue, EAS.
- **Small market:** simple mode, cash/offline, quick add, daily Z.

### 4.5 Responsive and device matrix

| Viewport | Layout | Rules |
|---|---|---|
| 1440×900 | 3 columns; list `473/557/362`; cards `450/320` | Full keypad, `C`, totals, CTA visible; no page scroll |
| 1280–1439 | 3 columns; cards or list 450/320 | No 4-column squeeze; keep keypad |
| 1024×768 | 3 columns; cards `268/420/300` | 2-column cards; keypad/C/CTA visible; detail rows collapse |
| 768×1024 | tablet portrait; cart drawer/rail | Touch-first; no horizontal scroll |
| 384×725/790 | phone; bottom nav + drawer | Search-first, list, large targets, one-hand |
| Keycap theme | Own 380/460/290/330 widths | Header hidden at `lg+`; search in cart; Space Grotesk/JetBrains Mono |

**Mobile is a subset, not a clone:** queue busting, market stall, van, stocktake, BOPIS pick, delivery proof, pop-up, returns at door.

### 4.6 UX research and design QA

Before building high-risk flows, produce a low-fidelity prototype and test with 3–5 real cashiers per vertical:

- Manager approval and exception log.
- Variant matrix and serial/IMEI capture.
- Returns/exchange and gift receipt.
- Quote/deposit/delivery/BOPIS.
- Van offline sync and stocktake.
- Large-market supervisor/cash pickup.

Measure: task success, time, errors, hesitation, perceived speed, trust. Record findings in the story.

Design QA checklist for every UI PR:

- Screenshot at 1440, 1024, 384; light/dark/Calm; zoom 125%.
- Keyboard-only path; scanner path; touch path.
- Empty/loading/error/offline/pending states.
- 44 px targets; no clipped text; no horizontal scroll; no layout shift.
- French copy reviewed; money 3 decimals; accented labels.
- Axe serious/critical clean; focus trap; Escape.
- Print preview pure white.
- Visual regression baseline updated intentionally.

### 4.7 UX anti-patterns — do not ship

- A second POS shell or a “simple mobile app” with different business logic.
- Hiding totals/CTA or putting the commit below the fold.
- Icon-only ambiguous actions; unlabelled color status; tiny targets.
- Disabled buttons without an explanation and a next step.
- A modal for every edit; losing cart context.
- Fake FAC/BL numbers, percent-only discounts, hidden price math.
- Forcing variants/serials/lots on businesses that do not need them.
- 4-column cards at 1024; images in fast grocery/bazar flows.
- Page scroll on the POS; keypad or `C` clipped at 900/768.
- Silent sync failures; “saved” without proof; duplicate submit.
- Destructive actions without confirm/undo; refunds without original context.
- Reintroducing removed line tag/duplicate/options/update banner.

---

## 5. Domain ownership and workstreams

One owner per domain. E15 is a quality gate, not a feature team.

| Epic | Owner | Scope | Main consumers |
|---|---|---|---|
| **E0 Governance** | Security/Platform | MANAGER, capabilities, approvals, audit/exception, employee purchase | All |
| **E1 Profiles & packs** | Product/Platform | profile fields, flags, progressive disclosure, pack manifest, onboarding | POS, admin, reports |
| **E2 Search & catalogue** | Catalogue | server search, operators, recent, virtualization, vertical panels | Desktop, mobile, price check |
| **E3 Product & inventory** | Inventory | variants, serials, lots, kits, locations, reservations/ATP, stocktake | Cart, orders, purchasing |
| **E4 Pricing & promotions** | Pricing | price lists, promotions, discount governance, schedules | Checkout, B2B, online |
| **E5 Cart & returns** | POS Core | quantity×scan, line attributes, split/merge, returns/exchanges | Checkout, orders |
| **E6 Checkout/payments/cash** | Payments/Register | tenders, TPE, cash, refunds, receipts, offline rules | All selling surfaces |
| **E7 Customers/loyalty/B2B** | CRM/B2B | 360, loyalty/gift cards, credit, price lists, routes, portal | Checkout, orders |
| **E8 Orders/fulfillment** | Orders | quotes/deposits/orders/layaway, delivery, BOPIS, RMA, pre-orders | POS, portal, mobile |
| **E9 Register/shift** | Register | multi-lane, pickup/reconciliation, per-counter lock | Cash office, reports |
| **E10 Fiscal/print/hardware** | Fiscal/Hardware | e-invoice, print, TPE/scale/display/KDS | POS, back office |
| **E11 Analytics/forecasting** | Analytics | reports, vertical metrics, forecasting | Management |
| **E12 Admin/onboarding/support** | Admin | wizard, imports, training, support bundle | Installers |
| **E13 Mobile/field** | Mobile | layout, scanning, payments, offline, device mgmt | Van/market/stocktake/BOPIS |
| **E14 Platform/offline/observability** | Platform | search service, sync, telemetry, CI/installer | All |
| **E15 Quality gates** | Quality | security, accessibility, performance, migrations, visual QA | All |

### 5.1 Duplication rules by domain

- **Approvals:** only `approval_grants`/`approvalService`; manager is another approver, not a second flow.
- **Audit:** only `audit_log`/`writeAudit`; exception view is a read model, not a second log.
- **Stock:** only `stock_*`/`lots`/`stock_origin_levels`; serials/reservations extend them.
- **Orders:** one document model; `client_orders` is migrated/adapted, not duplicated.
- **Pricing:** one shared resolver/engine; components call it; server authoritative.
- **Profile:** one flag registry; no component-specific `if (business === ...)`.
- **Search/scan:** one resolver for barcode/PLU/ISBN/IMEI; desktop/mobile/price-check share it.
- **Receipts:** one template registry; packs provide data/templates, not code forks.
- **Mobile:** one shell; responsive, not a second app.

---

## 6. Phased plan

Estimates are relative (`S/M/L` per epic), not calendar promises. Adjust to team size.

### Phase 0 — Foundations, audit, decisions (must be first)

**Goal:** make the platform safe to extend and prevent duplicate systems.

Scope:

- Capability matrix: every requested item marked **exists / partial / missing**, with owner and reuse decision.
- Duplicate audit: bundle tables, order tables, approval/audit, stock origin/lots/locations, price history.
- ADRs:
  - MANAGER capabilities and `requireAdmin` migration.
  - Stock locations: reuse existing tables; VAN/POP_UP/MARKET; per-location cost/origin.
  - Serials and lots: capture points, FEFO, warranty, recall.
  - Kits: virtual vs assembled; facture/ticket origin.
  - Orders: extend `client_orders` vs unified document table.
  - Percent discount base/rounding/approval.
  - Offline scope per profile.
- Extend `approval_grants`/`approvalService` design for MANAGER and new scopes.
- Extend `audit_log` design with device/counter/register/severity.
- Profile/flag/pack schema design; progressive disclosure matrix.
- Search/offline contracts; performance budgets.
- Baseline tests and migration runbook.
- UX kickoff: screen inventory, states, prototypes for approval/exception/pack onboarding.

UX deliverables:

- Current screen/state inventory with gaps.
- Wireframes for manager approval, exception log, profile wizard, pack onboarding.
- UX acceptance template for stories.
- Usability test plan for the first three high-risk flows.

Exit gate:

- Capability matrix + ADRs approved.
- Manager role migration tested on a DB copy.
- Approval/audit tests pass.
- Baseline tests recorded; five known failures triaged.
- No schema change merged without rollback/restore evidence.

### Phase 1 — Desktop core and low-risk wins

**Goal:** visible operational value with minimal schema risk.

Scope:

- Server-side search/pagination for 5k–50k SKUs; operators; recent items; prefetch; virtualized list; 100-card cap.
- Quantity × scan; scan-to-increment; pack/unit prompt.
- Percent/amount line and global discount conversion; cash rounding.
- Manager approval UI on the existing grant flow; exception report.
- Accessibility pass; training mode; help/shortcuts; error recovery.
- Sync-health UI; client observability basics.
- UX: search-first catalogue, scan feedback, approval/exception, onboarding.

Exit gate:

- Search/add-to-cart p95 within budget; 5k/20k load test.
- Quantity×scan E2E; discount/approval E2E.
- No regression in existing POS suites; axe clean.
- UX prototype tested; copy reviewed; screenshots at 1440/1024/384.

### Phase 2 — Product model, pricing, returns

**Goal:** the vertical differentiators that need schema work.

Scope:

- Variant matrix attributes on SKUs; per-variant barcode/stock/price/image.
- Serial/IMEI records and lifecycle; warranty/activation/trade-in.
- Lot/expiry UI on existing `lots`; FEFO/recall; stocktake/cycle count.
- Kit/bundle consolidation; substitution; origin rules.
- Extend `stock_locations` types; reservations/ATP.
- Price lists; promotions engine; price scheduling/rollback.
- Returns/exchanges; gift receipts; store credit; restocking/warranty.
- Replenishment/shrinkage reasons.

UX deliverables:

- Matrix picker (desktop/mobile), serial capture, lot/expiry, kit builder.
- Return/exchange wizard; gift receipt.
- Promotion/price list admin; price change preview.
- Stocktake flow; variance explanation.

Exit gate:

- Stock invariants pass with variants/serials/lots.
- Migration preflight + restore drill.
- Pricing/promotion golden tests; no historical recompute.
- Returns E2E; stocktake E2E; UX tests with cashiers.

### Phase 3 — Orders, B2B, loyalty, mobile field

**Goal:** wholesale, omnichannel and field scenarios.

Scope:

- Unified quote/deposit/order/layaway document model; one state machine.
- Delivery, slots, POD, COD, assembly; BOPIS/curbside; ship-from-store; RMA.
- Bakery pre-orders; book special orders.
- B2B price lists/credit/aging/statements/dunning; routes/visits.
- Loyalty/gift-card ledgers; customer 360; B2B portal.
- Mobile van/market/queue bust/stocktake/BOPIS/delivery/pop-up.
- Device management: Bluetooth scanner/printer/TPE, battery, kiosk, revoke.

Exit gate:

- Order state-machine and reservation tests.
- Offline van/BOPIS matrix; sync conflicts.
- Loyalty/gift-card ledger tests; credit/route acceptance.
- Mobile E2E at 384/768; real-device smoke.

### Phase 4 — Scale, hardware, analytics

**Goal:** large market and operational maturity.

Scope:

- Multi-lane, lane assignment, supervisor station, queue busting; self-checkout pilot.
- Cash pickup/safe drop/dual control/bank reconciliation; per-counter lock.
- TPE/scale/customer display/label printer/KDS abstractions.
- E-invoice/QR readiness; accounting/BI exports; scheduled reports.
- Forecasting/replenishment with approval; explainable confidence.
- Installer/appliance, migrations, staging, canary, CI, signed Android, MDM.
- RFID/ESL/EAS evaluation, not default build.

Exit gate:

- Multi-lane cash tests; hardware matrix; forecast backtest.
- Installer/rollback drill; canary on a real counter.
- Performance at 50k; crash-free/offline metrics.

### Phase 5 — Vertical packs

Each pack contains:

- defaults and `pos_profile`/flags;
- progressive disclosure rules;
- catalogue/import mapping;
- report set;
- receipt templates;
- sample data;
- onboarding checklist;
- training script;
- acceptance tests;
- UAT script.

Initial packs: grocery, bakery, fashion, bookshop, high-tech, furniture, bazar, wholesale/van, online/omnichannel, small market, large market, tools, B2B.

Exit gate:

- Pack install idempotent; sample data loads; acceptance tests pass.
- No pack enables unsupported fields or hidden modules.
- Onboarding time measured; UAT signed per pilot.

### 6.1 Critical path

`Phase 0 governance/profile` → `Phase 1 search/desktop` → `Phase 2 product/pricing` → `Phase 3 orders/B2B/mobile` → `Phase 4 locations/scale` → `Phase 5 packs`.

Parallel after Phase 0:

- Search/catalogue platform.
- Observability/offline health.
- Accessibility/training.
- Pricing/promotions design.

Serialize:

- Stock schema changes (locations, serials, lots, reservations).
- Role/auth migration.
- Order/document model.
- Fiscal/legal changes.

---

## 7. Manager role, approvals, audit, employee purchase

### 7.1 Role migration

Current: `cashiers.role` and `auth_sessions.role` are CHECK-constrained to `ADMIN|CASHIER`.

Plan:

- Add `MANAGER` to both CHECK constraints; SQLite requires a tested table rebuild (create/copy/drop/rename) or a role table.
- Backfill existing rows; verify counts; test on a copy.
- Define capabilities, not scattered role checks:
  - `pos.sell`, `pos.refund`, `pos.price_override`, `pos.discount`, `pos.void`, `pos.no_sale`, `pos.credit_override`, `stock.adjust`, `register.close`, `reports.read`, `admin.settings`, `security.manage`.
- `requireAdmin` remains for master/security/settings; add `requireManager`/`requireCapability` for operational actions.
- MANAGER does not automatically inherit ADMIN security/settings.
- Device tokens remain cashier-only; manager uses a session + approval grant.
- Manager session idle timeout explicit; PIN lockout and revoke.

### 7.2 Approval extension (reuse existing service)

`approval_grants`/`approvalService` already supports scoped, single-use, entity-bound grants. Extend:

- `ApprovalScope`: add `VOID`, `NO_SALE`, `CREDIT_OVERRIDE`, `STOCK_ADJUST`, `EMPLOYEE_PURCHASE`, `PRICE_FLOOR`, `REFUND_NO_RECEIPT`, etc.
- `approver_role`: `ADMIN|MANAGER`; master password remains ADMIN-only.
- `/api/auth/approve` verifies manager PIN; optional biometric via platform authenticator; fallback PIN.
- Grant TTL short; single use; cashier/entity binding; consume inside transaction.
- UI: manager approval modal, scope/before/after/reason, deny/timeout; no shared admin session.
- Tests: used/expired/wrong scope/wrong entity/wrong cashier/manager vs admin/device token denial.

### 7.3 Immutable exception log

Extend `audit_log` (do not create a second log):

- Add `device_id`, `counter_name`, `register_session_id`, `severity`, `exception_type`.
- Keep before/after JSON, actor, role, hash chain; append-only.
- `writeAudit` context includes device/counter/session.
- A read-only `exception_log` view/query filters relevant actions; export.
- Never update/delete; retention/PII policy; support bundle excludes PII.
- Tests: immutability, hash chain, before/after, device/counter, role matrix.

### 7.4 Employee purchase

- `cashiers.employee_purchase` flag or dedicated customer/employee record.
- Employee discount rule in profile; max amount/percent; excluded products.
- Employee purchase marker on sale; report; no self-approval.
- Manager/ADMIN approval; audit before/after.
- Tests: self-approval block, limit, discount application, return of employee sale.

---

## 8. Profiles, flags, progressive disclosure, packs

### 8.1 Profile fields

Server-resolved settings:

- `business_preset` (reuse existing).
- `pos_profile`: `SIMPLE|STANDARD|ADVANCED`.
- `catalogue_mode`: `TEXT|CARDS|IMAGES|MATRIX`.
- `pricing_mode`: `RETAIL|TIERS|PRICE_LISTS`.
- `stock_mode`: `SIMPLE|ORIGIN|LOCATIONS`.
- `receipt_mode`: `THERMAL|A4|BOTH|DIGITAL`.

Optional flags:

`pos.images`, `pos.variant_matrix`, `pos.serials`, `pos.lots_expiry`, `pos.scale`, `pos.price_lists`, `pos.delivery`, `pos.loyalty`, `pos.quotes`, `pos.repairs`, `pos.routes`, `pos.table_service`.

### 8.2 Flag registry

- Type-safe shared registry with defaults (false), labels, dependencies, conflicts, phase, owner.
- Server authoritative; `/api/capabilities` extends; client never infers from hidden UI.
- Module-gate audit tests; no ad hoc `if (module)` in components.
- Feature flags default off for existing installs; pack install enables explicitly.
- Kill switch per flag; observability by flag.

### 8.3 Progressive disclosure matrix

| Vertical | Hide by default | Show/require |
|---|---|---|
| Grocery | serials, matrix, repairs, routes | scale, PLU, lots/expiry, promos |
| Small market | serials, matrix, lots, B2B | simple mode, cash/offline |
| Large market | serials per SKU (unless high-tech) | multi-lane, scales, promos, supervisor |
| Bakery | matrix, serials | production/BOM, pre-orders, labels, wastage |
| Bookshop | matrix, serials | ISBN metadata, special orders, used books |
| Fashion | lots/expiry (unless applicable) | matrix, variant barcode, returns |
| Furniture | matrix, serials | dimensions, deposits, delivery, assembly |
| High-tech | matrix (unless accessories) | serial/IMEI, warranty, trade-in, RMA |
| Tools | matrix | kits, serials/warranty, B2B quotes |
| Bazar | matrix, serials | no-barcode search, shelf/bin, price check |
| B2B/wholesale | images optional | price lists, credit, quotes, statements |
| Vans | images optional | route, van stock, offline, POD |
| Online | serials optional | BOPIS, ship-from-store, returns |

Server validates; hiding a field is not authorization.

### 8.4 Simple vs advanced

- `SIMPLE`: fewer fields, cash/offline first, no customer required, daily Z, big buttons.
- `STANDARD`: current POS.
- `ADVANCED`: B2B, price lists, credit, multi-lane, supervisor, detailed reports.
- Same components; conditional sections and density; no second app.

### 8.5 Pack manifest

```text
pack/
  manifest.json        # id, version, profile defaults, flags, dependencies
  defaults.json        # tax/receipt/counter/payment defaults
  sample/              # demo products/customers/suppliers
  reports/             # report ids + labels
  receipts/            # templates/data
  import/              # CSV mappings
  training/            # script + checklist
  acceptance/          # tests/UAT checklist
```

Pack install is ADMIN-only, idempotent, previewable, reversible where safe. It never overwrites existing business data without confirmation.

---

## 9. Data and migration plan

### 9.1 New/extended tables (indicative)

- `cashiers`/`auth_sessions`: role CHECK + MANAGER; capabilities if not role-only.
- `approval_grants`: approver role/scope extensions.
- `audit_log`: device/counter/register/severity/exception type.
- `employee_purchase` marker or cashier flag.
- `serials`/`serial_movements`: SKU, serial/IMEI, status, warranty, sale/return/repair links.
- `stock_reservations`: order/quote/held cart/BOPIS/van reservation, expiry.
- `stock_locations`: add `VAN|POP_UP|MARKET` to type CHECK; per-location cost policy.
- `sku_variant_values`/attributes: colour/size/finish; per-SKU.
- `price_lists`/`price_list_items`: customer/channel/location/date.
- `promotions`/`promotion_rules`/`promotion_redemptions`/`coupons`.
- Order/document extension: quote/deposit/layaway/order types, state machine, links to `client_orders`/`sales`.
- Loyalty/gift card ledgers: accounts, entries, expiry, liability.
- Routes/visits/van loads.
- Profile/pack settings and flag registry (settings rows/table).
- Serial/lot/recall/warranty/repair links.
- Event/observability tables or log files.

### 9.2 Rules

- Additive first; no destructive change.
- SQLite CHECK change = table rebuild with backup, count checks, foreign keys, indexes, tests.
- Two-phase: expand → backfill/dual-write → verify → contract.
- Feature flags default off; pack install idempotent.
- Offline DB version bump; migration tests; local integrity check; export queue before reset.
- `ops:preflight`, restore drill, dry-run; never run on live without backup.
- Preserve `stock_levels = Σ stock_origin_levels`; test before/after.
- No historical tax/promotion recompute.
- `client_orders` portal contract remains stable during any unification; adapter if needed.

### 9.3 Highest-risk migrations

1. Role CHECK / auth sessions (lockout risk).
2. Locations/2D stock (cost/origin risk).
3. Serials/lots (stock accuracy, warranty, recall).
4. Orders unification (portal/contract risk).
5. Offline DB v7 (queue/data loss risk).
6. Bundles consolidation (fiscal origin risk).

Each needs an ADR, backup, dry-run, rollback, and a named owner.

---

## 10. No-regression and release gates

### 10.1 Baseline

- Re-run `npm test`, `npm run test:e2e`, `npm run test:invariants`, `npm run build`, performance suites.
- Record exact counts; triage the five known failures.
- No new failures; flaky tests get an issue, not a skip.

### 10.2 Test matrix

- Unit/API: capabilities, approvals, audit, pricing, promotions, stock, orders, loyalty, serials/lots.
- E2E: ADMIN/MANAGER/CASHIER/device token; desktop 1440/1024; mobile 384/768; themes; offline; hardware mocks; print.
- Invariants: stock origin, money, tax, serial/lot, reservations, promotions, offline.
- Golden: fiscal totals, receipts, reports, tax/timbre/retention, price/promotion snapshots.
- Migration: empty/existing DB, role rebuild, backfill, rollback, restore.
- Performance: 5k/20k/50k; search/add/cold start/sync; memory/battery.
- Accessibility: axe, keyboard, screen reader, RTL-ready, contrast.
- Visual: screenshot diff at 1440/1024/384, light/dark/Calm, print.
- Security: escalation, approval replay, device token, audit immutability, PII.
- UX: task success/time/errors with real cashiers for high-risk flows.

### 10.3 Definition of Done

Engineering:

- Tests added/updated; no weakening.
- Migration + rollback + feature flag.
- Observability + support bundle.
- Docs/ADR updated; AGENTS invariants respected.
- Performance budget met.
- Accessibility clean.
- Security/fiscal review where relevant.

UX:

- All states designed/tested.
- 1440/1024/384 screenshots; light/dark; zoom.
- Keyboard/scanner/touch paths.
- French copy review; money formatting.
- Prototype/usability findings addressed.
- No UX anti-patterns; no clipped keypad/CTA.

Release:

- Staging/canary; kill switch; health/readiness; backup.
- Support runbook; training note.
- No rollout on a live counter without owner sign-off.

---

## 11. Backlog shape and first tickets

Use epics E0–E15. Story format:

> As a [role], I can [action] so that [outcome].
> UX: states, viewports, copy, a11y.
> Engineering: API/data/flag/migration.
> Tests: unit/API/E2E/invariant/perf/a11y.
> Rollback: flag/migration path.

First 12 tickets for the next session:

1. **Capability matrix** — mark exists/partial/missing for every requested item; link code/tables/tests.
2. **Duplicate audit** — bundle tables, orders, approval/audit, stock origin/lots/locations, price history.
3. **ADR — manager capabilities** — role matrix, `requireAdmin` migration, device tokens.
4. **ADR — stock locations/serials/lots** — reuse existing tables; invariants/migration.
5. **ADR — order/document model** — extend `client_orders` vs new unified table.
6. **ADR — percent discount/approval** — base, rounding, stacking, employee discount.
7. **Baseline test record** — full suite/E2E/invariants/build; triage 5 failures.
8. **UX inventory** — screens, states, viewports, gaps; approval/exception/pack wireframes.
9. **Manager role migration spike** — copy DB, rebuild CHECK, count/session tests.
10. **Approval extension spike** — manager PIN, new scope, grant consume/audit tests.
11. **Audit context** — device/counter/register columns; exception view; tests.
12. **Profile/flag registry skeleton** — settings, `/api/capabilities`, audit test, default-off.

Then Phase 1 tickets: server search, quantity×scan, percent discount, cash rounding, approval UI, exception report, accessibility, training, sync health.

---

## 12. Next-session agenda (copy/paste)

1. Verify `git status`, branch, HEAD; read AGENTS/STATUS/this plan/ADR-001.
2. Back up the DB if any live probing is needed; use `/tmp` copies/E2E.
3. Record baseline tests; triage the five known failures.
4. Create the capability matrix and duplicate audit.
5. Write/approve ADRs for roles, stock, orders, pricing, offline.
6. Start the manager-role migration spike on a copy.
7. Extend approval/audit design; write tests before UI.
8. UX kickoff: screen/state inventory + approval/exception/pack prototypes.
9. Do not start Phase 1 feature code before Phase 0 gate.
10. Update `docs/STATUS.md` with the plan link and current facts; keep this document as the implementation plan.

---

## 13. Decisions needed (with recommended defaults)

| Decision | Recommended default |
|---|---|
| MANAGER capabilities | Operational approvals/reports; not master/security/settings |
| Biometric | Platform authenticator with PIN fallback; PIN first if uncertain |
| Approval scopes | Add VOID, NO_SALE, CREDIT_OVERRIDE, STOCK_ADJUST, EMPLOYEE_PURCHASE, REFUND_NO_RECEIPT |
| Audit device/counter | Add columns; keep hash chain; exception view |
| Employee purchase | Flag + discount rule + no self-approval + report |
| Stock locations | Reuse `stock_locations`; add VAN/POP_UP/MARKET; default `loc-main` |
| Serials | Required only for profiles that enable serials; capture at receipt/sale |
| Lots/expiry | FEFO when enabled; block expired; recall report |
| Kits | Audit tables; virtual/assembled; preserve facture origin rules |
| Orders | Extend `client_orders` or unify with adapter; one state machine |
| Deposits/quotes | Fiscal ADR; no FAC until legal issuance point |
| Percent discount | Convert to TND at validation; explicit base/rounding; approval |
| Price lists | Customer contract → channel → location → default |
| Promotion stacking | Priority + stacking group + exclusion; server authoritative |
| Offline scope | Sell/hold/stocktake/van/BOPIS pick; refunds/invoice online unless proven |
| Images | Profile-driven; grocery/bazar text-first |
| Self-checkout/RFID/ESL | Pilot after Phase 4, not default |
| E-invoice/TEJ | Legal roadmap + sign-off; no unverified claims |
| Android/MDM | Supported device matrix; signed build; kiosk mode |

---

## 14. Appendix A — Capability matrix template

| Capability | Current state | Reuse | Owner | Phase | Risk |
|---|---|---|---|---|---|
| MANAGER role | Missing | auth/approval | E0 | P0 | High |
| Manager approval | ADMIN-only grants | approval_grants | E0 | P0 | High |
| Exception log | audit_log partial | audit_log | E0 | P0 | High |
| Employee purchase | Missing | cashiers/sales | E0 | P0 | Medium |
| Profile/flags | partial | settings/modules | E1 | P0 | Medium |
| Server search | partial | catalogue | E2 | P1 | Medium |
| Variants matrix | partial | skus/product_models | E3 | P2 | High |
| Serials/IMEI | Missing | stock_ledger | E3 | P2 | High |
| Lots/expiry | schema exists | lots/stock_moves | E3 | P2 | High |
| Kits | partial/duplicate | bundle_items | E3 | P2 | High |
| Locations/ATP | schema exists | stock_locations | E3 | P2/P4 | High |
| Price lists | Missing | pricing | E4 | P2 | High |
| Promotions | Missing | pricing | E4 | P2 | High |
| Returns/exchanges | partial | sales/credit_notes | E5/E6 | P2 | High |
| Quotes/deposits | Missing | client_orders | E8 | P3 | High |
| Loyalty/gift cards | Missing | customer ledgers | E7 | P3 | Medium |
| B2B portal | partial | customers/orders | E7 | P3 | Medium |
| Mobile field | partial | PWA/offline | E13 | P3 | High |
| Multi-lane | Missing | register | E9 | P4 | High |
| Hardware abstraction | partial | hardware | E10 | P4 | Medium |
| Forecasting | Missing | reports | E11 | P4 | Medium |
| Installer/CI | Missing | ops | E14 | P4 | High |

---

## 15. Appendix B — UX screen/state inventory

For each screen, record: route, role, viewports, states, primary action, empty/error/offline, tests.

Screens/areas:

- POS catalogue (cards/list, search, category, Favoris, recent, matrix, images).
- Cart (lines, active, qty/price/remise, conditionnement, consigne, notes, serial/lot, kit).
- Dock (customer, totals, facture, stock/timber/retention, keypad, options, held).
- Checkout (tenders, split, cash, credit, TPE, approval, receipt).
- Returns/exchange/avoir.
- Customer picker/create/360; loyalty/gift card.
- Register open/close/X/Z/pickup.
- Manager approval/exception log.
- Profile/pack onboarding; settings; modules; users/roles.
- Orders/quotes/deposits/delivery/BOPIS/RMA.
- Stocktake/transfers/van.
- Reports/dashboards.
- Mobile drawer/nav/scanner/payment/sync.
- Print previews (thermal/A4/BL/avoir/labels).

---

## 16. Appendix C — Responsive checklist

- 1440×900: list `473/557/362`; cards `450/320`; keypad/C/CTA visible; no page scroll.
- 1280×900: cards/list 450/320; no 4-column squeeze.
- 1024×768: cards 268/420/300; 2-column; keypad/C/CTA; detail collapse.
- 768×1024: tablet; drawer/rail; touch.
- 384×725/790: phone; bottom nav; search-first; list; sticky total.
- 125% zoom; light/dark/Calm; sunlight; reduced motion.
- Keyboard/scanner/touch; no hover-only; no horizontal scroll; no clipped text.

---

## 17. Appendix D — Profile/flag matrix

Columns: Grocery, Small market, Large market, Bakery, Bookshop, Fashion, Furniture, High-tech, Tools, Bazar, B2B, Van, Online.

Rows: images, variant_matrix, serials, lots_expiry, scale, price_lists, delivery, loyalty, quotes, repairs, routes, table_service, multi_lane, BOPIS.

Default values: off unless the pack explicitly enables; server-authoritative; progressive disclosure; audit tests.

---

## 18. Appendix E — Vertical pack checklist

- [ ] manifest/version/dependencies
- [ ] profile defaults/flags
- [ ] tax/receipt/payment/counter defaults
- [ ] sample products/customers/suppliers
- [ ] import mapping + dry-run
- [ ] reports + labels
- [ ] receipt templates
- [ ] training script + checklist
- [ ] acceptance tests + UAT
- [ ] install/rollback/idempotency
- [ ] no hidden module/capability
- [ ] UX screenshots 1440/1024/384

---

## 19. Appendix F — Commands and references

- Build: `npm run build`
- Unit: `npx vitest run` / `npm test`
- POS unit: `npx vitest run src/components/pos-v2`
- E2E: `npx playwright test` (starts seeded DB/Vite; never live DB)
- Invariants: `npm run test:invariants`
- Preflight: `npm run ops:preflight`
- Restore drill: `npm run ops:restore-drill`
- Scale: `npx tsx scripts/verify-scale.ts`
- Offline shell: `OFFLINE_BASE_URL=http://127.0.0.1:3000 npm run ops:verify-offline-shell`
- Design refs: `docs/design/stitch/POS_MAIN_SCREEN.md`, `docs/design/stitch/current-pos/README.md`
- Approvals: `server/services/approvalService.ts`, `server/routes/auth.ts` (`/approve`)
- Audit: `server/services/auditLog.ts`
- Stock: `server/services/stockLedgerService.ts`, `stock_*` tables
- Pricing: `shared/pricing.ts`, tax engine
- Offline: `src/services/syncManager`/outbox, `posSale.ts`
- Module registry: `shared/modules.ts`, `shared/backofficeTabs.ts`

---

## 20. Appendix G — Glossary

- **Profile:** per-install configuration of fields/flows.
- **Pack:** vertical defaults + data + reports + training.
- **Capability:** server-resolved permission/feature; not a hidden UI toggle.
- **Grant:** scoped, single-use approval token.
- **Origin:** `INVOICE` vs `NO_INVOICE` stock pool.
- **ATP:** available-to-promise.
- **BOPIS:** buy online, pick up in store.
- **POD:** proof of delivery.
- **RMA:** return merchandise authorization.
- **FEFO:** first-expired, first-out.
- **DoD:** definition of done.

---

**End of handover.**
If the next session can only do one thing: complete Phase 0 (capability matrix + ADRs + manager/approval/audit spike + UX prototypes) before writing feature code.
