# Defects found by the verification campaign

Each entry has a minimal repro, expected vs actual, and the root cause. All
fixes are local and behaviour-preserving for documents already frozen; no
historical row is rewritten.

## D-01 — virtual bundle sale/refund did not move component stock

- Severity: money/stock (inventory valuation wrong).
- Repro: `tests/verification/scenarios/pos.scenarios.test.ts` P08 sells
  `bundle-1` through `POST /api/sales`; before the fix the sale returned 201
  but `stock_moves` had no `SALE_BUNDLE_COMPONENT` rows and `stock_levels` for
  `sku-a`/`sku-b` were unchanged. Refunding that line then threw
  `STOCK_NOT_TRACKED` because the bundle SKU has `track_stock = 0`.
- Expected: one component move per component (`qty_base × component.qty`), and
  the refund restores the same components.
- Actual: no component move; refund 500.
- Root cause: `server/services/saleService.ts` only looked at the line's own
  SKU and skipped `track_stock = 0`; the catalog-v2 sale path had the bundle
  logic but the POS path did not. `server/routes/sales.ts` restored stock to
  the bundle SKU, not to its components.
- Fix: `saleService` computes the kit base quantity and records component
  moves; `sales.ts` refund restores components (or the SKU for a normal line)
  at the original sale cost.

## D-02 — POS sales and purchases had no audit row

- Severity: audit/security (AU1).
- Repro: create a cash sale with `POST /api/sales` then query
  `audit_log WHERE action = 'SALE_CREATED'`; zero rows. Same for
  `POST /api/purchases` and `PURCHASE_CREATED`.
- Expected: every money/stock write has a hash-chained audit entry
  (`AGENTS.md` AU1).
- Actual: only override/negative/late entries existed on the POS path; the
  catalog-v2 path had `SALE_CREATED`, the POS path did not.
- Root cause: audit writes were added per-exception, not once per sale.
- Fix: `writeAudit` inside the sale transaction for every sale; `POST
  /api/purchases` writes `PURCHASE_CREATED` after the transaction.

## D-03 — full supplier credit could fail with a CHECK constraint

- Severity: money (credit application refused).
- Repro: return goods to create supplier credit, then
  `POST /api/suppliers/:id/credit/apply` with the full credit amount. The
  `credit_balance >= 0` CHECK rejects a `-8.88e-16` residue.
- Expected: applying the full available credit succeeds and leaves 0.
- Actual: 400 `Échec de l’application du crédit fournisseur`.
- Root cause: `supplierCreditService` subtracts two `REAL` values without
  rounding the stored result.
- Fix: `MAX(0, ROUND(credit_balance - ?, 3))`.

## D-04 — production output cost lost a millime

- Severity: money (finished-goods valuation).
- Repro: `tests/verification/invariants/harness.ts` S8 after several
  purchases changed the component average; output move total 6.953 vs
  consumed 6.954.
- Expected: output value = consumed value.
- Actual: 1 millime lower.
- Root cause: `productionV2Service` computed `totalInputCost` with the raw
  `value/qty` average while `recordStockMove` values the outbound move at the
  rounded average.
- Fix: use `round3(avg)` for the consumed value.

## D-05 — half-millime rounding could go down

- Severity: money (1 millime on a weighted average).
- Repro: `toM(1801.944 / 464)`; the mathematical value is 3.8835 but the
  binary quotient is 3.8834999999999997 and `(x + Number.EPSILON) * 1000`
  rounds to 3883 instead of 3884.
- Expected: half-up to 3884.
- Actual: 3883; the weighted-average move stored 3.883 instead of 3.884.
- Root cause: `Number.EPSILON` is an absolute epsilon that is smaller than one
  ulp at money magnitudes.
- Fix: relative epsilon `EPSILON × max(1, |scaled|)` in every `toMillimes`
  copy and in the oracle. The nudge is positive to preserve `Math.round`'s
  half-up direction for negative stock values.

## D-06 — stock value cache drifted from the ledger

- Severity: money (stock valuation).
- Repro: `stock_levels.value` was recomputed as `round3(current + qty*cost)`
  while each move stores `round3(qty*cost)`; a sequence of fractional
  quantities could differ by a millime from `SUM(stock_moves.total_cost)`.
- Expected: cache value = Σ move total cost (S1/S6).
- Actual: one-millime mid-run divergence.
- Root cause: two different rounding points for the same product.
- Fix: `applyLevel` adds the move's rounded `total_cost`.

## D-07 — refunds restored stock at zero cost; AVF left at average

- Severity: money/stock (inventory value understated).
- Repro: sell a SKU at cost 4.000, refund it, then read the `REFUND` stock move
  and the stock valuation. Before the fix the move had `unit_cost = 0`; after
  a purchase return the move used the current weighted average instead of the
  original receipt cost.
- Expected: refunded goods return at the cost they left at; a purchase return
  reverses the original purchase line cost (matching the AVF credit).
- Actual: zero cost / average cost.
- Root cause: `sales.ts` hardcoded `unitCost: 0`; `recordStockMove` always
  overrides an outbound cost with the current average.
- Fix: look up the original `SALE`/`SALE_BUNDLE_COMPONENT` move cost for a
  refund; add `useProvidedCost` for purchase returns.

## D-08 — restore drill used the pre-v2 product columns

- Severity: tooling (regression command crashes).
- Repro: `npm run ops:restore-drill` → `table products has no column named
  stock_quantity`.
- Expected: the drill runs on the v2 schema and verifies a SKU row.
- Actual: crash.
- Root cause: the script was not migrated with the v2 schema.
- Fix: insert a `products` + `skus` pair and verify the SKU after restore.

## D-09 — checkout had no in-flight guard

- Severity: money/duplicate sale (two receipts for one click/F12 burst).
- Repro: two rapid clicks on `Valider et ouvrir le tiroir` or two F12 key
  events; each call generated a new `client_request_id`, so the server
  idempotency key could not collapse them.
- Expected: exactly one sale.
- Actual: potentially two sales.
- Root cause: `completeSale` has no synchronous guard; React state is not
  updated between the two events.
- Fix: a `saleInFlight` ref around `completeSale` in `PosApp.tsx`.

## D-10 — active cart draft could be dropped on a slow catalogue load

- Severity: UX/data (cashier loses the cart on reload/checkout).
- Repro: e2e `09` hold/resume: add a product, reload, cart line count 0;
  the draft localStorage key was never written.
- Expected: the draft is persisted and restored.
- Actual: if the cashier added lines while `data.loading` was still true, the
  save effect returned early; when loading finished the restore pass set
  `skipSave` and skipped the already-populated cart, so nothing was written.
- Root cause: `PosApp` save effect had `if (!draftKeyRef.current ||
  data.loading) return;` and the skip pass dropped a non-empty cart.
- Fix: the save effect waits only for `draftKeyRef.current`; on the skip pass it
  skips only an empty cart and persists a non-empty one. The E2E hold/resume
  test now waits for the localStorage write before reloading.

## Open / owner decisions

- The 1-millime drift between two partial refunds' VAT split and one full
  refund's split (`refunded_tva` can differ by 0.001 while the refunded total
  is exact) is documented, not changed: the current rule reverses each
  component by the refunded amount ratio, and changing it would need an
  accountant decision on the rounding basis.
- A production order of more than one unit can still round the output unit
  cost to a millime; value conservation across a multi-unit output needs a
  policy decision (residual on the last unit or exact unrounded unit cost).
  The harness always produces one unit, where conservation is exact.
