# 10 — Phase 1: Money in (sales)

**Date:** 2026-11-15
**Scope:** `POST /api/sales`, `saleService.createSale`, `utils/payments.ts`, idempotency gate, `commercial_paper` rows created by a sale.
**Method:** four probe scripts against isolated databases seeded with known fixtures (`/tmp/opencode/audit-phase0/probe-sales{,2,3,4}.mts`, outputs in `sales-out.json`, `sales2-out.json`, `sales3-out.json`). Production data untouched.
**Baseline:** `npx vitest run` 116 files / 961 tests green before probing.

---

## 1. What holds

| # | Invariant | Evidence |
| --- | --- | --- |
| 1 | Tender sum must equal `total_ttc` | 9 DT against a 10 DT sale → **400** |
| 2 | `change_given` is server-computed; a client value is ignored | `cash_paid 10`, `cash_tendered 20`, body `change_given 999` → stored change **10** |
| 3 | `cash_tendered` cannot be below applied cash | `cash_paid 10`, tendered 5 → **400** |
| 4 | No cash change on a sale carrying credit | cash 5 + credit 5 + tendered 10 → **400** |
| 5 | Wallet debit is re-checked inside the transaction | two concurrent 10 DT wallet sales from a 10 DT balance → **201 + 400**, balance 0, one wallet row, stock deducted once |
| 6 | Credit and traite require a customer | both → **400** |
| 7 | Closed/unknown session rejected | sale on `CLOSED` session → **400** |
| 8 | Quantity must be positive and finite | `0`, `-1`, `1e999` → **400** |
| 9 | Non-finite amounts rejected | `unit_price`/`cash_paid` sent as raw `1e999` → **400** |
| 10 | Global discount bounded | `total_discount` 11 on 10 DT, or negative → **400** |
| 11 | Pack stock math | 2 × pack of 6 → `base_stock_deducted 12`, stock 100 → 88 |
| 12 | Service and quick-add items do not touch stock | `base_stock_deducted 0` |
| 13 | Failed transaction leaves nothing behind | forced in-tx wallet failure: 1 sale, stock 95, wallet 0, 1 ledger row |
| 14 | Idempotency | replay → same sale id, 1 row; same id + different body → **409**; claim released after a 400 so a corrected retry succeeds; concurrent identical submits → one sale |
| 15 | Receipt numbering under concurrency | 10 parallel sales → 10 × 201, 10 distinct numbers |
| 16 | Mixed tender persisted consistently | cash 40 / cheque 20 / traite 20 / transfer 10 / card 10 = 100, papers `CHQ-MIX-1` + `TRT-MIX-1` created and linked |
| 17 | Tax split | 9.999 → HT 8.403 + TVA 1.596 = 9.999 |

This is a solid core: the payment algebra, wallet atomicity, stock math and idempotency all behave.

---

## 2. Findings

### S-01 `[Medium]`
`server/services/saleService.ts:235-246, 284, 292-294, 307-309` | Any caller can set `unit_price` freely; the server computes `catalog_unit_price` and an `overridden` boolean but **discards the flag** — `sale_items` has no `overridden` column — so an override is invisible after checkout | Probe 1: sale of a 10.000 DT product at `unit_price: 0.001` → **201**; row stores `unit_price 0.001`, `catalog_unit_price 10`, `line_total 0.001`. Probe 2: `unit_price: 0` → **201**. The POS sends `price_overridden: true` (`src/components/desktop/DesktopPos.tsx:828`) and the server drops it. | Persist `overridden` (and the client flag) on `sale_items`; add a `max_discount_percent`/approval rule if overrides need limiting; surface override totals in the daily report.

**Why Medium, not Critical:** manual price editing is an intentional POS feature (the cart shows "Prix modifié"), and the actor is already trusted at the till. The gap is auditability and the total absence of a ceiling — an override can be 100 % and no report will show it.

### S-02 `[Medium]`
`server/routes/sales.ts:301` + `server/services/saleService.ts:168, 483` | `date` is taken from the request body and never validated or bounded; it is stored verbatim on `sales.date` | Probe 2: `date: "not-a-date"` → **201**, stored as `not-a-date`; `date: "2099-12-31T23:00:00.000Z"` → **201**. Probe 1: `1999-01-01` → **201** with a current `REC-20261115-…` receipt number | Validate with `Date.parse`, require a real ISO timestamp, and clamp to the open session window (or to ±1 business day) before insert.

**Impact:** every revenue report filters on `s.date` (`server/routes/reports.ts:25,33,169,177`), so a sale can be pushed out of the current period. It does **not** distort the Z-report, which reconciles by `session_id` (`registerService.ts:32-58`), so drawer cash stays correct — the loss is reporting and tax-period integrity.

### S-03 `[Medium]`
`server/routes/sales.ts:320-321` + `server/services/saleService.ts:407-408, 507-508` | `cashier_id` and `cashier_name` are accepted from the body with no existence, role or active check; `register_sessions` has no cashier column, so the sale is the only attribution | Probe 1: `cashier_id: "does-not-exist"`, `cashier_name: "Fantome"` → **201**, stored as-is. Probe 2: an **inactive** cashier id → **201** | Resolve the cashier server-side (store `cashier_id` on the session at open/unlock, and attribute sales to the session's cashier), or at minimum reject unknown/inactive ids.

### S-04 `[Medium]`
`server/services/saleService.ts:361-364` + `server/db/schema.sql` (`commercial_paper`) | `credit_limit` is never read on the sale path (only in `clientOrders.ts:347-364,1048-1057`), so credit sales ignore the ceiling | Probe 2: customer with `credit_limit 100` and 0 outstanding → 500 DT on credit → **201** | Compute current exposure (open tickets) + `credit_amount` and reject over-limit sales, or downgrade the column to advisory in the UI and remove the pretense.

### S-05 `[Low]`
`server/db/schema.sql` (`commercial_paper.paper_number`) + `saleService.ts:514-572` | `paper_number` has no UNIQUE constraint and is not deduplicated, so the same physical cheque/traite can be recorded on several sales | Probe 1: `CHQ-DUP-777` on two sales → both **201**, two `commercial_paper` rows. Probe 4: `TRT-MIX-1` reused → 2 rows | Add `UNIQUE(paper_number, type)` (or reject duplicates per drawer/bank) and map the violation to a 400.

### S-06 `[Low]`
`server/services/saleService.ts:230-246` | No upper bound on quantity or amount | Probe 2: `quantity 1e6 × 1e6` → **201** with `total_ttc 1e12` and stock −999 064; probe 3 confirms finiteness is enforced but magnitude is not | Add a sanity ceiling (e.g. line total ≤ 1 000 000 DT) and a UI confirmation above a threshold. Negative stock itself is intended (bulk liquids), so this is about typo/abuse detection, not the stock rule.

---

## 3. Deliberately not conclusions (deferred)

- **Price recomputation vs trusted client price.** The old `AUDIT.md` Critical wanted the server to recompute `unit_price`. That would remove a deliberate POS feature. The recommendation here is "record and bound", not "override the cashier"; the policy call is yours.
- **Session-close race.** The session is checked before the transaction opens, but the whole sale path is synchronous `better-sqlite3` inside one Node process, so a competing handler cannot interleave between the check and the commit. Not reproducible in the current single-process deployment; would matter with two server processes on the same file.
- **`transfer_status`** is written as `EN_ATTENTE` and never advanced; the instrument lifecycle belongs to Phase 8, together with `commercial_paper` status transitions.
- **Refund paths, container returns, debt allocation** — Phase 2/4. **Offline `sync/flush` parity** — Phase 6 (it reimplements this function; the invariants above must be re-checked there, and the S-02/S-04 checks do not exist on that path yet).
- **`status != 'CANCELLED'` filters** on a CHECK that forbids `CANCELLED` (`schema.sql`, `register.ts:373`, `cashiers.ts:289`) — map observation #17, no behavioural effect today.

---

## 4. Limits

- No UI/browser verification this phase; the probes drive the HTTP API directly.
- Concurrency is in-process only (single Node server). Multi-process or multi-device racing on the same SQLite file was not exercised.
- External hardware (drawer kick on cash sales) not exercised; `HARDWARE_DISABLED=1`.
- `GET /api/sales/:id` receipt rendering was inspected for shape only, not printed.

---

## 5. Smallest fixes, in order

1. **S-05** — reject a duplicate instrument number before insert (no schema constraint: existing databases may already hold duplicates).
2. **S-02** — validate the timestamp and keep it inside the open session window.
3. **S-03** — resolve the cashier from the database and require an active profile.
4. **S-01** — persist `overridden` and report it; the ceiling question is separate.
5. **S-04** — enforce exposure at checkout.
6. **S-06** — quantity/line-total ceilings.

---

## 6. Remediation status (applied 2026-11-15)

Decisions taken by the operator: **S-01 = persist and report, no cap**; **S-04 = credit limit binds**.

| Finding | Status | Implementation |
| --- | --- | --- |
| S-01 price override | **Fixed (report-only)** | `sale_items.overridden` column + migration; flag set from the catalog comparison at sale time; sale detail prefers the persisted flag (falls back to comparison for legacy rows); `sales-by-register` summary now returns `price_override_count` and `price_override_delta` |
| S-02 sale date | **Fixed** | `createSale` requires a parseable timestamp within the open session window (±1 h clock skew) |
| S-03 cashier attribution | **Fixed** | `cashier_id` must exist and be active; `cashier_name` always taken from the database |
| S-04 credit limit | **Fixed** | open tickets (`UNPAID`, `PARTIALLY_PAID`) + this sale's credit must not exceed `credit_limit`; customers without a limit unaffected |
| S-05 duplicate papers | **Fixed** | duplicate `paper_number` per type rejected with 400 before insert (code-level, because existing databases may already contain duplicates and a unique index would block startup) |
| S-06 magnitude | **Fixed** | max 1 000 000 units per line and 1 000 000 DT per line |

Test fixture note: six report tests and one sales test used to backdate sales months before the session they belonged to. They now open their session at the historical date, which is what the new rule requires; their assertions are unchanged.

Knock-on behaviour changes:
- `POST /api/orders/:id/convert` goes through `createSale`, so delivering an order that would exceed the customer's credit limit now returns **400** instead of succeeding with a warning. The empty `warnings` array remains in the response for shape compatibility.
- `sync/flush` now writes the same `overridden` flag for offline-created lines, so the override report covers them too. The date and credit checks are still missing from that path (Phase 6).

New tests: `server/routes/sales.hardening.test.ts` (10 cases covering each finding).
