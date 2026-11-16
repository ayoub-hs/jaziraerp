# 60 — Phase 6: Offline sync parity

**Date:** 2026-11-16
**Scope:** `POST /api/sync/flush` (SALE, CASH_MOVEMENT, CONTAINER_TRANSACTION, PRICE_STOCK_EDIT), `GET /api/sync/pull`, `src/services/syncManager.ts`, `src/db/clientDb.ts`.
**Method:** probe script against an isolated database (`probe-syncparity.mts`) plus code tracing of the client queue/pull. Production data untouched.
**Baseline:** 120 files / 995 tests green before probing.

---

## 1. What holds

| # | Parity item | Evidence |
| --- | --- | --- |
| 1 | Offline sales use the same payment algebra as online | `validateSalePayment` is called; change is computed server-side; tender sum must match total |
| 2 | Wallet balance is checked before an offline sale is applied | saldo test + in-transaction recheck |
| 3 | Stock, debt tickets and container loans are created by the flush | probe A created a 150 DT debt ticket; sale lines carry `base_stock_deducted` |
| 4 | Sale dedupe on both paths | online→offline uses the same `client_request_id` (`App.tsx:313-330`, `findCompletedRequest`), and `sales.synced_from_client_id` dedupes repeated flushes |
| 5 | Cash movement dedupe and validation | type/amount/reason validated, session must be OPEN, cross-path `client_request_id` honoured |
| 6 | Container transaction validation | action restricted to GIVE/RETURN, positive integer quantity, customer/type existence, owed cap on RETURN |
| 7 | Price/stock edit replay | `sync_processed` per `temp_client_id`; Phase 5 added delta/absolute handling and audit rows |
| 8 | Partial batch failure is contained per operation | each op runs in its own transaction; failures land in `failed[]`, successes in `reconciled[]`; the client deletes only reconciled ids and marks failures `needs_review` |
| 9 | Client flush is single-flight | `isFlushing`/`flushPromise` guard; review items are skipped and retryable via `retryReviewItems` |
| 10 | Pull never leaks live expected cash | `open_sessions` comes from the DB row, where `expected_cash` is NULL until close (Phase 3 G-01) |

---

## 2. Findings

### Y-01 `[High]`
`server/routes/sync.ts:405-459` vs `:465` | **Offline sales paid by cheque or traite can never sync.** The `commercial_paper` rows are inserted *before* the `sales` row, but `commercial_paper.sale_id` is a foreign key to `sales(id)` | Probe H: online cheque sale **201**; the identical offline sale failed with `FOREIGN KEY constraint failed` and was marked for review, with 0 papers written. The same ordering exists for traite | Move the two `commercial_paper` inserts after the `sales` insert (or insert the sale first and papers immediately after, inside the same transaction).

**Impact:** an offline cheque/traite sale is stuck in `needs_review`; stock, debt and cash are never recorded until the code is fixed and the item retried. This is the most severe parity break found so far.

### Y-02 `[High]`
`server/routes/sync.ts:157-177` (wallet only) | The offline sale path never checks `credit_limit`; the online path does since S-04 | Probe A: customer limit 100, offline credit sale **150** → **synced**, debt ticket 150. Reproduced with no failure | Apply the same exposure check inside the flush transaction (`open tickets + credit_amount ≤ credit_limit`) and fail the operation with a clear reason so it can be reviewed.

### Y-03 `[Medium]`
`server/routes/sync.ts:464-511` + `src/App.tsx:326` | The queue carries `cashier_id`, but the flush ignores it and inserts no cashier attribution | Probe B: payload with `cashier_id: cash1` / `cashier_name: Ahmed` → sale stored with both **NULL** | Resolve the cashier like the online path (exists + active, name from DB) and store it; an invalid id should fail the operation.

### Y-04 `[Medium]`
`server/routes/sync.ts:216-233` | When the queued session is closed (or gone), the sale is written with `session_id = NULL` | Probe C: session closed before flush → sale `session_id: null`, `cash_paid: 10`, no open sessions left. That cash never appears in any register reconciliation, and the Z-report difference cannot be explained by the ledger | Decide the policy (see §3): either attach late sales to the closed session they belong to, or refuse the flush and keep the item for review.

### Y-05 `[Medium]`
`server/routes/sync.ts:781-790` + `server/services/containerService.ts:42-92` | `correction: true` skips the "return ≤ owed" cap **on both paths** (the online route forwards the body to the same service), and corrections require no reason, so an over-return is not distinguishable from a normal one. Separately, the online container route has no idempotency, so a lost response followed by the client's offline fallback applies the same transaction twice | Probe D: owed 2, RETURN 5 with `correction` → accepted, container stock 8 → 13, owed clamped to 0. Probe E: online GIVE 1 + queued GIVE 1 → 3 GIVE rows, owed 2 | Keep the correction capability (container drift is real) but require a reason and mark the transaction, and give the online route the same `client_request_id` gate used by sales and cash movements.

### Y-06 `[Medium — conflict policy]`
`server/routes/sync.ts:871-931` | Offline price edits are absolute and unconditional; there is no base version or timestamp comparison, so a stale queued edit overwrites a newer price | Probe F: price set to 12, then a queued edit with `retail_price: 10` → **10**. Stock deltas are safe (applied as deltas), prices are not | Compare `payload.date` against the product's `updated_at` (or carry a version) and reject/flag edits older than the current value's last change.

### Y-07 `[Low]`
`server/routes/sync.ts:708` and `:795` | Cash-movement and container dates are stored from the payload without validation | Probe G: a CASH_MOVEMENT dated `2099-01-01` → **synced**, stored as 2099 | Reuse `requirePastTimestamp` (Phase 4/5) on both.

### Y-08 `[Low]`
`server/routes/sync.ts:241-247` + `:405-459` | Sync sales skip two protections added online: the S-06 magnitude ceiling and the S-05 duplicate paper check | Probe I: offline sale with quantity 2 000 000 → **synced**, stock −1 999 917. Duplicate cheque numbers are currently masked by Y-01 | Apply the same ceilings and duplicate check inside the flush.

### Y-09 `[Low]`
`server/routes/sync.ts:422, 449` | Offline papers use `*** 20.000 DT ***` for `amount_words` and hardcode `drawer_name: 'Client'`, while the online path writes French words and the customer's name | Code inspection; the printed cheque/traite would show the placeholder | Pass the customer name and use `amountToFrenchWordsTND`, matching `saleService`.

---

## 3. Decisions taken (2026-11-16)

All three were resolved with the recommended option: **Y-04 attach late sales to their closed session and adjust the stored Z**, **Y-05 keep container corrections but require a reason and mark them on both paths**, **Y-06 reject stale price edits via a base-price compare**. Options considered:

1. **Y-04 (late sales):** attach to the closed session they belong to, or refuse and keep for review? Attaching keeps sales/stock reconciled but means a closed Z-report's stored expected cash no longer matches a recomputation. Refusing protects Z history but strands takings.
2. **Y-05 (container correction):** remove the `correction` bypass entirely (strict), or keep it and require a documented reason on both paths?
3. **Y-06 (stale price):** reject stale edits with a failure reason (client can retry with current data), or apply last-write-wins as today and accept the overwrite?

Y-01, Y-02, Y-03, Y-07 and Y-08 have no policy fork and can be fixed as-is.

---

## 4. Remediation status (applied 2026-11-16)

| Finding | Status | Implementation |
| --- | --- | --- |
| Y-01 paper before sale | **Fixed** | `commercial_paper` rows are inserted after the `sales` row inside the same transaction; offline cheque and traite sales now sync |
| Y-02 credit limit offline | **Fixed** | the flush computes open tickets + `credit_amount` and fails the operation over `credit_limit` |
| Y-03 cashier dropped | **Fixed** | `cashier_id` is resolved (exists + active), the name comes from the DB, and both are stored on the sale |
| Y-04 late sales | **Fixed** | the queued session is used regardless of status (never a different counter); a CLOSED session gets `expected_cash` increased by the sale cash, `difference` recomputed from the stored counted amount, and a `[Sync …] Vente …` note |
| Y-05 container correction | **Fixed** | `correction` requires a non-empty reason, is written as `[CORRECTION] …` on both paths, and the online route now has `client_request_id` idempotency with cross-path detection in the flush; the backoffice and mobile send the same key online and offline |
| Y-06 stale prices | **Fixed** | the queued edit carries `base_retail_price`/`base_wholesale_price` (mobile); the flush rejects the operation when the server price no longer matches the base |
| Y-07 dates | **Fixed** | cash-movement and container dates go through `requirePastTimestamp`; invalid/future values fail the operation |
| Y-08 ceilings/duplicates | **Fixed** | sync sales apply the 1 000 000 quantity/line ceilings and reject a `paper_number` already recorded for that type |
| Y-09 paper wording | **Fixed** | sync papers use `amountToFrenchWordsTND` and the customer's name (`Client` when walk-in) |

**Tests:** `server/routes/sync.parity.test.ts` (9 cases covering every finding). Three existing tests that used `correction: true` without a reason (sync flush, container service, container route) now pass a reason; the service test additionally asserts the no-reason rejection and the `[CORRECTION]` marker.
Full suite after remediation: see the commit message.

---

## 5. Limits

- The probe simulated the client queue at the HTTP layer; no real offline browser session was exercised.
- Multi-device conflict was simulated by mutating the product between queue and flush (single process, no concurrent clients).
- `sync/pull` payload shape was inspected but not diffed against every local Dexie field.
- Production/backup flows are not part of the sync queue and were not re-tested.
