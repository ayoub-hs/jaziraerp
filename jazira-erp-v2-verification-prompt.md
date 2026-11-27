# Jazira ERP v2 — full verification campaign

You are a senior test engineer working autonomously in the Jazira ERP/POS repo (`jaziraerp-inventory-v2`, SKU-native schema, ERP and POS ported). Your job is to **prove the system correct**, or find where it is not: end-to-end tests, every ERP and POS scenario, invariants, regressions, and **every dinar/millime accurate and independently verified**.

A test that recomputes its expected value with the code under test proves nothing. Every money assertion in this campaign must be checked against an **independent oracle** (Phase 1) or a hand-computed fixture.

---

## 0. Read first (do not skip)

1. `AGENTS.md` — engineering rules, hard stops, and the long "Verified gotchas" list. Those bullets are the system's **specification**. Treat each as a testable claim.
2. `docs/plans/inventory-v2-status.md`, `docs/audit-2026-11-26-pos/10_PORT_RESULT.md`, `docs/audit-2026-11-23/00_SUMMARY.md` and `10_FIX_LOG.md`.
3. `docs/operations/fiscal-lock-matrix.md`, `module-gate-matrix.md`, `docs/compliance/` (legal register is **unsigned**).
4. `server/db/schema.sql` (all tables), `server/utils/money.ts`, `shared/{tax,pricing,stock,paymentMethods,modules}.ts`, and every file in `server/services/` and `server/routes/` that touches money or stock.
5. Existing harnesses: `tests/testApp.ts`, `tests/fixtures/catalogV2.ts` (`seedSku`), `tests/invariants.ts`, `tests/full_test_plan.test.ts`, `tests/inventoryV2Golden.test.ts` + `tests/golden/`, `server/routes/__fixtures__/`, `e2e/*.spec.ts`, `e2e/helpers.ts`, `scripts/seed_e2e.ts`.

## 1. Ground rules (hard)

- **Never touch live data.** `data/erp.sqlite` and `backups/` are production. Tests use throwaway DBs under `os.tmpdir()` (`resetTestDb()` already refuses anything else). Never run seeds or restore against the live path.
- **Never weaken, skip, `.only`, `xfail` or delete an existing test** to get green. Never regenerate a golden fixture to make a test pass; a golden change needs a written justification in the report.
- **No new dependencies without asking** (AGENTS.md §6). The repo has a seeded PRNG in `tests/invariants.ts`; use it, not `fast-check`. If you think `@vitest/coverage-v8` is worth adding, ask and continue without it.
- **Money, auth, payments, schema changes are hard stops** (AGENTS.md §6): you may *write tests* freely, but when a test exposes a defect, follow the defect protocol in section 8 instead of silently changing production code.
- **Deterministic tests only.** Pin dates (pass explicit dates or `vi.setSystemTime`; never straddle midnight or a month boundary by accident), seed every random choice, print the seed on failure. Same seed twice ⇒ identical result.
- `getDb()` with no argument and `DATABASE_PATH` set is the only way to inspect the DB the app uses (AGENTS.md gotcha).
- Report only what you ran this session. State plainly what you did not verify.
- The repo has **no `.git` in this copy**. If you cannot use version control, work in a copy and keep a `docs/testing/CHANGELOG.md` of files added/changed.

## 2. Baseline (verified before this prompt was written — reproduce it first)

| Check | Command | Result seen |
|---|---|---|
| Unit/integration | `npx vitest run` | 185 files / 1295 tests passed, ~163 s (single worker, serial) |
| Invariants | `npm run test:invariants` | 5 seeds × 120 steps, 0 failures |
| E2E (per port report) | `npm run test:e2e` | 36 tests (desktop 1600×900, mobile 384×725 and 384×790); server on port 3012, Vite on 5176; needs `npx playwright install chromium` |
| Types / build | `npx tsc -b`, `npm run build` | green per port report |

If your baseline differs, stop and report before adding anything.

Stack: Express + better-sqlite3 + Vitest + supertest on the server; React 19 + Dexie (IndexedDB offline outbox) on the client; Playwright for browser E2E. Money is TND, **3 decimals**, stored as SQLite `REAL` — so compare money in **integer millimes** (`Math.round(x*1000)`), never with float `toBe`.

## 3. Where coverage is probably thin (hypotheses — confirm by reading, then fix)

- `tests/invariants.ts` only drives 3 operations (sale, ADJUSTMENT, purchase) on 3 SKUs, cash-only, no discounts, single tax rate, no UoM packs. It checks stock ledger vs cache and `HT + TVA = TTC`. It does **not** exercise refunds, avoirs, wallet, debt, instruments, supplier payments/returns/credit, production, bundles, containers, register close, multi-rate tax, discounts, offline replay, or fiscal locks.
- The E2E specs (01–09) cover auth, session/blind count, tenders, held carts, refund, TEJ/reports and mobile ergonomics. From filenames and the port report, there appears to be little or no browser coverage of: purchases and supplier payment UI, supplier returns/AVF, accounting/cash-flow views, containers, client orders/delivery/portal, bundles, commercial paper UI, fiscal close, backup/restore, catalogue bulk price update, stock adjustment/reversal UI. Verify each before writing.
- Money-text assertions in the UI (`12.500 DT` exactly equals the DB/oracle value) are likely absent in most flows.

Produce `docs/testing/COVERAGE_MAP.md` (Phase 0) listing, per route file in `server/routes/` and per E2E screen, which tests touch it and which money/stock paths are untested. That map drives everything below.

---

## 4. Phases and gates

Do the phases in order. At the end of each, run the full suite and the new tests, and record results in `docs/testing/PROGRESS.md`. Do not start the next phase while the previous gate is red.

### Phase 0 — Baseline and coverage map
Reproduce section 2. Write `COVERAGE_MAP.md`. List every AGENTS.md "Verified gotchas" bullet and every `10_FIX_LOG.md` row, each tagged with the test that currently proves it or `NONE`. That table (`docs/testing/TRACEABILITY.md`) is your regression backlog.

### Phase 1 — Independent money oracle
Create `tests/oracle/money.ts` (not matched by `*.test.ts`). It must **not import** `server/utils/money.ts`, `shared/tax.ts`, `shared/pricing.ts` or any service. It works in integer millimes and encodes the documented rules:

- Sale prices are TTC. VAT is extracted per line **after pro-rata allocation of the global discount**; the remainder-millime rule lives in `allocateDiscount` (`server/services/saleService.ts`): read it, write the rule down in the oracle independently, and have the self-test prove it; per-line HT + TVA = line net (`net_total`) to the millime; Σ lines = sale totals. Frozen at checkout, never recomputed.
- Purchase costs are HT. Payable (`purchases.total_amount`) is TTC; recoverable tax is not in stock cost; non-recoverable line tax is capitalised into landed cost; fixed document tax (timbre) is payable but not capitalised.
- Weighted-average costing on receipt; outbound at the average at that moment; negative stock handling.
- UoM/pack conversion to base quantity; reseller/wholesale/retail price resolution.
- Refund proportionality (qty, HT, TVA, tender) and the cash-refund cap (cash actually tendered minus prior cash refunds; beyond that ADMIN required).
- Debt tickets, FIFO allocation of customer and supplier payments, surplus to wallet / supplier credit.
- Register expected cash and variance.
- Purchase returns (AVF) proportional reversal; supplier debt reduced first, excess to `credit_balance`.
- Withholding base (TTC minus timbre) and RS7 rate/operation-code binding.

Then write `tests/verification/oracle.selftest.test.ts`: hand-computed table-driven cases that validate the oracle itself (19 %, 13 %, 7 %, 0 %, mixed; global discount that does not divide evenly across 3 lines; 0.005-millime rounding edges; fractional quantities like 0.333 kg; pack of 12; 1-millime remainder allocation). Cross-check the oracle against the existing goldens (`tests/golden/inventory-v2-golden.json`, `server/routes/__fixtures__/*`) — a disagreement is either an oracle bug or a product bug; resolve it by reading the spec, never by picking the side that makes tests pass.

**Gate:** self-test green and every rule above traced to an AGENTS.md line or schema comment.

### Phase 2 — Invariant harness v2
Extend (do not replace) `tests/invariants.ts` into a catalogue in `tests/verification/invariants/`, executed by:
- `npm run test:invariants` — many seeds, long runs (`SEEDS`, `STEPS` env vars; default ≥ 20 seeds × 300 steps),
- a short-seed Vitest file so `npm test` also runs it.

**Operation set** (randomised, seeded, through the HTTP API like the real clients): sale (every tender: cash, card, cheque, traite, transfer, wallet, credit, split), discounts (line, global, price override, with and without `pos_price_approval_enabled`), UoM pack sales, bundle sales, SERVICE lines, quick-add, partial and full refunds (repeated on the same sale), customer payment, wallet top-up, purchase (PAID / CREDIT, with tax profiles and timbre), purchase return, purchase void, supplier payment, supplier credit apply, stock adjustment and its reversal, production order, container loan/return, register cash in/out, register close, commercial-paper status transitions, invoice/BL issue and cancel, offline sale replay via `/api/sync/flush` (including duplicate replays), tax-profile rate change mid-run, fiscal period lock.

**After every step** check what is cheap; **at end of run** check everything.

| ID | Invariant (assert in integer millimes) |
|---|---|
| S1 | `stock_levels` = Σ `stock_moves` per (sku, location, lot): qty **and** value |
| S2 | `stock_moves` is append-only: ids stable, count monotonic, reversals are linked rows, none edited |
| S3 | latest `stock_changes` absolute row per key = `stock_levels` |
| S4 | each stocked sale line has exactly one OUT move equal to `base_stock_deducted`; SERVICE lines have none; bundle sale moves the components |
| S5 | refunded qty ≤ sold qty; `sale_items.quantity_refunded` = Σ `refund_items`; stock restored exactly; sale status matches (COMPLETED / PARTIALLY_REFUNDED / FULLY_REFUNDED) |
| S6 | weighted-average cost after each receipt matches the oracle; stock valuation = Σ `stock_levels.value` |
| S7 | a stock-policy `BLOCK` rejection leaves **zero** partial rows; negative stock occurs only under `ALLOW_NEGATIVE`, is returned as `negative_stock_items` and audited |
| S8 | production: components consumed = BOM × scale; output cost = value of consumed components; total stock value conserved |
| S9 | `POST /api/catalog-v2/stock/rebuild` dry-run shows no differences |
| M1 | per sale: `subtotal_ht + tva_amount = total_ttc`; Σ `sale_items.net_total` = `total_ttc`; Σ `sale_items.tax_total` = `tva_amount`; breakdown JSON sums equal the columns |
| M2 | tender identity: Σ tenders (cash applied + check + card + wallet + credit + traite + transfer) = `total_ttc`; `change_given` only from cash overpay. **Read `catalogV2SaleService` and `shared/paymentMethods.ts` first to pin the exact semantics, then assert them.** |
| M3 | each tender has exactly one ledger effect: wallet → one wallet debit; credit/cheque/traite → one debt ticket; cash → drawer; card/transfer → not in the drawer |
| M4 | customer wallet balance = Σ wallet transactions; open debt = Σ ticket remaining; 0 ≤ remaining ≤ original; every payment's allocations (+ surplus to wallet) = its amount; FIFO order respected |
| M5 | register: expected cash = opening + cash sales (net of change) − cash refunds + cash in − cash out + POS cash wallet/debt receipts; variance = counted − expected; back-office wallet cash is excluded; open-session payloads stay blind |
| M6 | refunds: Σ refunds ≤ sale total; tax reversed proportionally; two partials = one full to the millime; exactly one avoir per refund; cash refund cap enforced |
| M7 | purchases: payable = Σ(HT + tax) + timbre; stock value gained = HT + non-recoverable tax; supplier debt = payable − paid; AVF reverses proportionally; void = full AVF; `credit_balance` = unapplied excess |
| M8 | reports reconcile to documents: cash-flow ledger, VAT return (collected − deductible from frozen breakdowns, net of refunds and returns), Z report, sales-by-customer, sales-by-register, customer and supplier aging, accounting valuation |
| M9 | cheque/traite: sale makes a receivable, not cash; `ENCAISSE` settles via an INSTRUMENT payment; `IMPAYE`/`ANNULE` leaves debt open; cash-flow counts at clearance date |
| M10 | historical documents never change when a tax profile, price or shop setting changes afterwards (snapshot immutability, receipts/invoices/avoirs/BL reprint identical) |
| N1 | numbering: receipts unique per device; `FAC-YYYY-NNNN`, `AV-`, `AVF-`, `BL-` have no duplicates and are never reused; previewing an invoice does not issue a number |
| I1 | idempotency: replaying the same request key or sync item yields one sale, one set of stock moves, one payment, one drawer movement |
| A1 | atomicity: with a fault injected mid-transaction (e.g., on the Nth stock move or the audit write), a before/after snapshot of **every table** shows no partial rows |
| F1 | every money-writing endpoint in `fiscal-lock-matrix.md` rejects a locked-month date with no side effects; derive the matrix from the registered routes so a new endpoint cannot be forgotten |
| AU1 | every money/stock write has an `audit_log` row; no write path succeeds without the session/role the matrix demands |

A failure must print: seed, step number, operation, request body, invariant ID, expected vs actual in millimes, and the DB rows involved.

**Gate:** all invariants green across the long run; then prove they can fail (Phase 5 mutation check).

### Phase 3 — Scenario suite (API journeys, Vitest + supertest)
Under `tests/verification/scenarios/`, one file per area. Each scenario states its expected money **before** running (oracle or hand computation, written in the test), then asserts DB state, document output and report totals. Minimum set:

**POS**
- P01 open register with float → sale 19 % cash with change → close with blind count → Z equals oracle
- P02 mixed 19 %/13 %/0 % sale with a global discount (allocation remainders)
- P03 every tender alone and every pairwise split; split totals reconcile exactly
- P04 wallet sale, wallet top-up (POS cash vs back-office cash), wallet insufficient
- P05 credit sale → partial payments → FIFO across 3 tickets → overpayment surplus to wallet
- P06 cheque and traite sale → ENCAISSE / IMPAYE / ANNULE paths
- P07 reseller and wholesale pricing and customer-type discount; UoM pack barcode; price override with and without approval; ADMIN re-auth
- P08 bundle sale; SERVICE sale (no stock move); quick-add item; delivery line; container loan
- P09 refund: line partial → second partial → remainder; cash cap; ADMIN override; non-cash refund to wallet/debt; avoir numbering and print snapshot
- P10 hold/resume cart; cashier attribution; device-token cashier cannot reach admin routes
- P11 offline: queue N sales with a tax-profile change in between → flush → frozen tax used; duplicate flush; late sale in a month locked while offline (`SALE_SYNCED_LATE`); offline close
- P12 negative stock: allowed and flagged; `BLOCK` policy rejected atomically
- P13 invoice (A4) issue, reprint, cancel (admin, reason, locked-period refusal); BL issue and cancel

**ERP**
- E01 catalogue: simple and variable products, options, barcodes, UoMs, bulk price update with price history, tax profile on SKU
- E02 procure → receive → pay: PAID vs CREDIT purchase, partial supplier payments FIFO, timbre, recoverable vs non-recoverable tax, landed cost, weighted-average change
- E03 purchase return (AVF) partial/full, void, supplier credit apply
- E04 raw material → BOM → production order → finished stock cost → sale → margin; component shortage (negative raw stock)
- E05 inventory adjustment and its reversal; cannot double-reverse or reverse a reversal; fiscal-locked refusal
- E06 containers: loan/return/own-container sale, independent per type
- E07 client orders: internal entry, delivery zones, portal ingest (idempotent `client_request_id`), conversion to sale on the delivery counter, price/UoM resolution
- E08 accounting: expenses, cash-flow with instruments at clearance date, stock valuation, VAT return, aging reports vs goldens
- E09 withholding/TEJ: certificate from purchase, RS7 code/rate binding, XML snapshot immutability, ADD/MODIFY/CANCEL actions, rectificative flag
- E10 fiscal: lock a month → every guarded write refused; year close; late-offline report
- E11 modules: core-only (`enabled_modules=[]`), each module on/off, preset coverage; core sales/purchases still work with every optional module off
- E12 auth/security matrix: role × endpoint (unauthenticated, CASHIER, device token, ADMIN, expired, revoked); locked-register behaviour; PIN rotation revokes tokens
- E13 backup → mutate → restore → every money total identical (use the existing restore-drill approach on a throwaway DB; `OPEN_SESSIONS` refusal)

For each scenario, also add the **negative** case (what must be refused and must leave no trace).

**Gate:** every scenario green; oracle agreement on every money figure.

### Phase 4 — Browser E2E (Playwright, `e2e/`)
Follow the existing conventions (`e2e/helpers.ts`, seeded DB, single worker). Create data through the API when the UI is not the subject. In each flow, **read the money text shown on screen and assert it equals the oracle and the DB** (format `12.500 DT`).

Add specs numbered 10+ (do not rewrite 01–09) for:
- full cashier day: open → sales (several tenders) → refund → hold → close with blind count → Z; assert the blind count never shows expected cash before confirm
- double-click and double-Enter on pay, back button, reload mid-checkout, flaky network (`context.setOffline` during submit) ⇒ exactly one sale
- offline → sell → reload while offline → reconnect → flush; receipt numbers per device; local stock/wallet mirror equals server afterwards
- two browser contexts (two counters) selling the last unit; resulting stock and flags correct after sync
- reseller/wholesale customer price display at every step of the cart
- back-office: purchase (PAID/CREDIT) → supplier payment → supplier statement balance; purchase return; adjustment and reversal; production order; bulk price update; expense; commercial-paper transitions; fiscal lock UI refusal; invoice/BL/avoir print views (white background, snapshot content); customer statement; aging; VAT return view; TEJ export
- mobile viewports 384×725 and 384×790 for the whole cashier day flow
- console errors and failed network calls fail the test

**Gate:** whole Playwright suite green three times in a row; any flake is fixed, never retried away (`retries` stays 0).

### Phase 5 — Regression and test-strength proof
1. Close every `NONE` row in `TRACEABILITY.md` with a named test.
2. **Mutation sanity check** (manual, no new tooling): for the 30+ most money-critical code points (rounding in `money.ts`, discount allocation, tax extraction, refund proportion, cash cap, FIFO order, weighted-average, landed cost, register expected cash, fiscal guard, idempotency key check, tender identity, snapshot freeze, AVF proportion, withholding base), apply a deliberate bug on a scratch copy, run the relevant tests, and record in `docs/testing/MUTATION_LOG.md`: mutant → which test killed it. **Any mutant that survives means a missing test; write it.** Restore the code after each mutant.
3. Extend the golden fixtures with new v2-only scenarios (virtual bundle sale, UoM pack sale, multi-rate global discount, landed-cost purchase, production costing). Goldens are normalised and committed; never auto-updated.

### Phase 6 — Concurrency, atomicity and scale
- Parallel requests (`Promise.all`) on one SKU: N simultaneous sales plus adjustments ⇒ S1 and S7 still hold; no duplicate receipt/invoice/avoir numbers.
- Simultaneous payments on one customer's debt tickets ⇒ M4.
- Duplicate sync flushes in parallel ⇒ I1.
- Seed ≥ 5,000 SKUs and ≥ 20,000 sales with the randomised operations ⇒ all invariants hold; record timings for bootstrap/sync pull, sale, report endpoints as an informational baseline in `PROGRESS.md` (no invented thresholds — report regressions against your own first measurement).

### Phase 7 — Final gate (all must be run and shown)
```
npx tsc -b
npx vitest run                 # all files, 0 failed, 0 skipped
npm run test:invariants        # long run, many seeds, 0 failures
npm run test:e2e               # 3 consecutive green runs
npm run build
```
Run the full vitest suite twice and compare the test counts and failures. Confirm no new `.skip`/`.only`/`todo` anywhere (`rg "\.(skip|only|todo)\(|xit\(|xdescribe\("`).

---

## 5. Conventions for new tests

- Names: `tests/verification/**/*.test.ts`, `tests/oracle/*.ts`, `e2e/10-*.spec.ts`… Scenario IDs (P01…, E01…, S1…, M1…) appear in test names so the report can map to them.
- Reuse `resetTestDb`, `seedSku`, `request`/`unauthenticatedRequest`; do not fork the harness.
- Expected values appear **literally** in the test (or come from the oracle), with a one-line comment showing the arithmetic.
- One behaviour per test; every negative test also asserts "no side effects" via a full-table snapshot diff helper (`tests/verification/helpers/snapshot.ts`).

## 6. What "all money accurate" means here

For every sale, refund, purchase, return, payment, wallet movement, drawer movement, report line and printed document produced by any test, the figure equals the oracle's to the millime, and totals reconcile across: document ↔ ledger ↔ register ↔ report ↔ screen. A rounding difference of even 0.001 DT is a failure to investigate, not to tolerate. Where the spec is silent (for example cash rounding — an owner decision still open), write the test to document the *current* behaviour, label it `OWNER-DECISION`, and list it in the report.

## 7. Out of scope — say so, don't fake it

Physical printer, cash drawer, USB/Bluetooth scanner, real camera decoding; legal/tax compliance (the legal register is unsigned — tests prove the implemented rules behave as documented, not that they are legally correct); Android release build. List each as "needs manual verification by the owner" with a short checklist.

## 8. Defect protocol

When a test fails because of a product defect (not a test bug):
1. Minimise it to the smallest reproducing test; keep it failing, on its own commit/file section, clearly named.
2. Write an entry in `docs/testing/DEFECTS.md`: ID, severity (money-wrong / data-loss / security / cosmetic), repro, expected vs actual, suspected root cause with file and line.
3. If the fix is local and unambiguous (e.g., a rounding step, a missing guard) and **not** a policy decision, fix the root cause, confirm the test flips green and the full suite stays green, then note it in the report. Money/auth/payment fixes: show the diff and reasoning in the report so the owner can review.
4. If the fix needs a policy decision, stop that thread, report, continue with other work. Never mark an expected failure and move on.

## 9. Final report (concise)

- **Changed:** files added/changed by area.
- **Verified:** exact commands and results from section 4 Phase 7; numbers of tests/invariants/scenarios/E2E specs added; mutation score (killed/total).
- **Defects:** table from `DEFECTS.md` with status.
- **Open / unverified:** owner decisions, manual hardware checks, anything not run.
- **Traceability:** counts of AGENTS.md bullets and fix-log rows with proving test vs none.
- Append non-obvious project facts you learned (commands, gotchas) to `AGENTS.md` in one or two lines each.

Start with Phase 0 now: restate the goal in 2–3 lines, reproduce the baseline, and write `COVERAGE_MAP.md` before building anything.
