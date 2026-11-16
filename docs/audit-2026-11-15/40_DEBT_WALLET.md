# 40 — Phase 4: Debt and wallet ledgers

**Date:** 2026-11-16
**Scope:** `server/services/debtService.ts`, customer/supplier payment routes, wallet top-up, customer statement, credit exposure.
**Method:** three probe scripts against isolated databases (`probe-debt.mts`, `probe-debt2.mts`, `probe-debt3.mts`). Production data untouched.
**Baseline:** 118 files / 985 tests green before probing.

---

## 1. What holds

| # | Invariant | Evidence |
| --- | --- | --- |
| 1 | FIFO allocation, oldest ticket first, exact to the millime | Two tickets 40 (Aug 1) and 60 (Aug 15), payment 50 → 40 + 10, statuses `PAID` / `PARTIALLY_PAID`, 0 unallocated |
| 2 | Overpayment becomes wallet credit exactly once | Payment 70 against 50 remaining → 50 allocated, 20 `OVERPAYMENT_DEPOSIT`, wallet +20, ticket `PAID` |
| 3 | Customer statement reconciles with stored balances | `debt.final_balance` 0 = Σ remaining; `wallet.final_balance` 20 = `customers.wallet_balance`; running balance ends at 0 |
| 4 | Credit-reduction refunds appear in the debt ledger | `customers.ts:392-400` selects `refunds.credit_reduced` as `REFUND_CREDIT` (Phase 2 test) |
| 5 | Payment idempotency | Same `client_request_id` twice → same `payment_id`, one `customer_payments` row |
| 6 | Supplier FIFO + overpayment refusal | 40 then 60 against a 100 ticket → `PAID`, allocations sum 100; 100 against 60 remaining → **400** exceeded |
| 7 | Credit exposure binds and frees up | Debt 100 / limit 100 → credit 1 refused (101 > 100); after repaying 40 a 1 DT credit sale is accepted (61 ≤ 100) while a 60 DT one is refused (120 > 100) |
| 8 | Input validation | Zero/negative payment and top-up → **400**; unknown customer → 400 `Customer not found` |
| 9 | Cash debt repayments are not drawer cash | `registerService` sums sales, refunds and movements only — consistent with `docs/erp-spec.md:142` (see D-05) |

Allocation, overpayment and statement arithmetic are correct and reconcile.

---

## 2. Findings

### D-01 `[Medium]`
`server/routes/customers.ts:297-342` | `POST /api/customers/:id/wallet/top-up` has **no idempotency gate**: it does not call `beginIdempotentRequest`, ignores a `client_request_id`, and performs an unconditional `wallet_balance + amount` inside a transaction | Two identical posts with `client_request_id: topup-key-1` → both **201**, different transaction ids, wallet credited twice, `processed_requests` stays empty (probe 04/05). The backoffice sends only `{ amount }` (`Backoffice.tsx:566-570`), so a double click credits twice | Wrap the top-up in `beginIdempotentRequest`/`completeRequest` like payments already do, and have the UI send a stable key per submit.

**Impact:** free store credit from a double click or a network retry. Unlike sales and refunds, nothing prevents the duplicate.

### D-02 `[Medium]`
`server/routes/customers.ts:262,299` + `server/routes/suppliers.ts:221` | Customer payments, wallet top-ups and supplier payments accept a `date` from the body without validation | Customer payment dated `2099-05-05` → stored and shown last in the statement; top-up date `not-a-date` → stored; supplier payment dated `2099-01-01` with a cheque whose `issue_date`/`due_date` were also 2099 → payment recorded, paper created | Validate the timestamp and bound it (not in the future; for cash paid into/out of the drawer, within the open session window — same rule as sales S-02, refunds R-02, register G-03).

**Impact:** `accounting/cash-flow` filters payments by date and statements order entries by date, so a forged date moves money between reporting periods.

### D-03 `[Low]`
`server/routes/suppliers.ts:252-303` | The supplier cheque/traite `commercial_paper` row is inserted **after** `allocateSupplierPayment` has committed, inside a `try/catch` that only logs a warning | Code path: allocation transaction ends at `allocateSupplierPayment` return (`:247`), paper insert at `:279`, `catch (cpErr) { console.warn(...) }` at `:300-302`. A failure leaves the payment recorded with no instrument and returns 200 | Move the paper insert into the allocation transaction (pass an optional paper descriptor into `allocateSupplierPayment`), or at minimum surface the failure instead of a warning.

### D-04 `[Low]`
`server/routes/suppliers.ts:279` + `schema.sql` (`commercial_paper.paper_number`) | The same paper number can be recorded twice for supplier payments; there is no uniqueness constraint and no duplicate check (the sale path was fixed in S-05, this path was not) | Two supplier payments with `paper_number: CHQ-DUP-SUP` → both **200**, two `commercial_paper` rows with the same number (probe 3) | Apply the same pre-insert duplicate check as `saleService`, scoped by `type` and `direction`.

### D-05 `[Info — spec conflict, no code change]`
`server/services/registerService.ts:28-63` | Cash received for a customer debt repayment does not enter the register's expected cash | `customer_payments` are absent from `calculateSessionExpectedCash`; `docs/erp-spec.md:142` defines expected cash as opening + sales cash − cash out + cash in, which excludes debt repayments | This matches the spec, but the physical cash *does* land in the drawer, so the cashier must log a `CASH_IN` or the session will close with a surplus. Decide whether the spec or the workflow should change; today the behaviour is intentional.

### D-06 `[Info]`
`server/routes/suppliers.ts:194-217` | Suppliers have a ticket list (`/tickets`) but no statement/ledger endpoint like customers (`/api/customers/:id/statement`) | Customers have debit/credit running balances; suppliers only expose remaining amounts per ticket | Not a correctness bug; a reporting gap for Phase 8.

---

## 3. Smallest fixes, in order

1. **D-01** — add the idempotency gate + UI key (the only finding that creates value from a duplicate).
2. **D-02** — one date validator reused by the three payment routes.
3. **D-04** — duplicate paper check on the supplier path.
4. **D-03** — move paper creation into the allocation transaction.
5. **D-05/D-06** — decisions, not patches.

---

## 4. Limits

- FIFO ordering was probed with tickets dated days apart; equal-date tickets fall back to `created_at`, which is monotonic in this process.
- Multi-process concurrency is not exercised (allocation reads open tickets before its transaction, so two server processes could double-allocate; single-process synchronous SQLite cannot interleave).
- No browser run; the top-up double-submit was reproduced at the HTTP layer, not by clicking.
- Supplier purchase flows (multi-tender, paper issuance) belong to Phase 8; only supplier **payments** were probed here.

---

## 5. Remediation status (applied 2026-11-16)

Decision on **D-05: keep the spec** — debt repayments stay outside the drawer formula, with a workflow hint in the UI.

| Finding | Status | Implementation |
| --- | --- | --- |
| D-01 replayable wallet top-up | **Fixed** | `POST /wallet/top-up` now uses `beginIdempotentRequest` + `completeRequest` (action `WALLET_TOP_UP`, scope customer) and honours `client_request_id`; the backoffice sends a `useRequestKey()` key and clears it on success |
| D-02 unvalidated payment dates | **Fixed** | new `requirePastTimestamp` in `utils/validation` applied to customer payments, wallet top-ups and supplier payments: must parse, must not be in the future (1 h skew). Backdating stays allowed because a payment may be recorded after the fact |
| D-03 supplier instrument outside the transaction | **Fixed** | `allocateSupplierPayment` accepts a `paper` descriptor and writes `commercial_paper` inside the payment transaction; the post-commit warn-only block is gone |
| D-04 duplicate supplier paper numbers | **Fixed** | the same transaction rejects a `paper_number` already recorded for that type (`… déjà enregistré`), which also rolls back the allocation |
| D-05 cash debt repayments vs drawer | **Kept per spec** | no formula change; the backoffice debt-payment panel now shows "Paiement en espèces : enregistrez aussi une entrée de caisse pour équilibrer le tiroir." |
| D-06 no supplier statement | **Deferred** | reporting gap for Phase 8 |

**Tests:** `server/routes/debt.hardening.test.ts` (5 cases: top-up replay and distinct top-ups, date bounds on all three payment routes, atomic instrument write with duplicate rollback, duplicate traite).
