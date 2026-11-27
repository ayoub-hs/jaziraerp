# Mutation log — money/stock critical points

Each mutant was applied to a scratch copy of the working tree, the listed test was run,
and the file restored. `KILLED` means the test failed (the test caught the bug).
`EQUIVALENT` means the mutant is mathematically indistinguishable because a later
guard or identity makes the changed statement a no-op; `SURVIVED` means a real
missing test.

Result: **30 killed / 30 non-equivalent mutants** (0 survived, 2 equivalent, 0 invalid).

Equivalent-mutant proofs:

- **M05** (refund final branch returns the full line): `calculateRefundItems`
  immediately caps `alreadyRefunded + amountRefunded` at `netLineTotal`, so the
  later cap produces the same result. Verified by reading
  `server/routes/sales.ts` `calculateRefundItems` and P09.
- **M13** (`applyLevel` re-rounds `qty × cost`): the accumulated cache value is
  always a whole millime and `round3(k/1000 + y) = k/1000 + round3(y)`, so the
  two forms are mathematically identical after the relative-epsilon `round3`
  fix. The code keeps the `total_cost` form to make the ledger identity explicit.


| ID | Area | File | Test | Result |
|---|---|---|---|---|
| M01 | money.round3 half-up | `server/utils/money.ts` | money.test.ts computed half millime | **KILLED** |
| M02 | global discount largest-remainder order | `shared/tax.ts` | P02 mixed discount | **KILLED** |
| M03 | VAT extraction formula | `shared/tax.ts` | P02 mixed discount | **KILLED** |
| M04 | sale global discount ignored | `server/services/taxService.ts` | P02 mixed discount | **KILLED** |
| M05 | refund final remainder over-refunds | `server/routes/sales.ts` | P09 sequential refunds | **EQUIVALENT** |
| M06 | cash refund cap disabled | `server/routes/sales.ts` | P09 cashier cash cap | **KILLED** |
| M07 | customer FIFO order reversed | `server/services/debtService.ts` | P05 FIFO across tickets | **KILLED** |
| M08 | register expected cash adds cash-out | `server/services/registerService.ts` | P01 blind close / expected cash | **KILLED** |
| M09 | AVF cumulative subtraction removed | `server/services/purchaseReturnService.ts` | E03 two partial AVF returns | **KILLED** |
| M10 | supplier credit clamp removed | `server/services/supplierCreditService.ts` | invariants seed 3 (full credit apply) | **KILLED** |
| M11 | purchase landed cost excludes non-recoverable tax | `server/routes/suppliers.ts` | E02 landed cost | **KILLED** |
| M12 | production uses unrounded average | `server/services/productionV2Service.ts` | E04 production costing | **KILLED** |
| M13 | stock cache value re-rounds qty × cost | `server/services/stockLedgerService.ts` | invariants seed 5 (S1/S6) | **EQUIVALENT** |
| M14 | sale total uses subtotal instead of taxed total | `server/services/saleService.ts` | P02 mixed discount | **KILLED** |
| M15 | online sale fiscal guard removed | `server/services/saleService.ts` | E10 fiscal lock matrix | **KILLED** |
| M16 | sync duplicate replay guard removed | `server/routes/sync.ts` | P11 duplicate flush | **KILLED** |
| M17 | cheque excluded from receivable ticket | `server/services/saleService.ts` | P03/P06 one ticket per receivable | **KILLED** |
| M18 | virtual bundle component moves removed | `server/services/saleService.ts` | P08 bundle components | **KILLED** |
| M19 | BLOCK stock policy ignored | `server/services/saleService.ts` | P12 BLOCK atomic rejection | **KILLED** |
| M20 | SALE_CREATED audit action renamed | `server/services/saleService.ts` | atomicity SALE_CREATED audit | **KILLED** |
| M21 | PURCHASE_CREATED audit action renamed | `server/routes/suppliers.ts` | short invariant AU1 | **KILLED** |
| M22 | offline tax snapshot ignored | `server/services/saleService.ts` | P11 frozen tax | **KILLED** |
| M23 | withholding base includes timbre | `server/routes/withholding.ts` | E09 withholding base | **KILLED** |
| M24 | RS7 rate mapping changed | `shared/tejOperations.ts` | E09 RS7 rate | **KILLED** |
| M25 | refund stock restored at zero cost | `server/routes/sales.ts` | P09 refund cost | **KILLED** |
| M26 | AVF uses average instead of original cost | `server/services/purchaseReturnService.ts` | E03 AVF stock value | **KILLED** |
| M27 | reseller discount inverted | `shared/pricing.ts` | P07 reseller price | **KILLED** |
| M28 | change_given always zero | `server/utils/payments.ts` | P01 cash change | **KILLED** |
| M29 | blind open session payload leaks | `server/routes/register.ts` | P01 blind payload | **KILLED** |
| M30 | purchase payable drops timbre | `server/services/taxService.ts` | E02 timbre payable | **KILLED** |
| M31 | production output cost divides by planned + 1 | `server/services/productionV2Service.ts` | E04 output cost | **KILLED** |
| M32 | refund VAT ratio fixed at 50 % | `server/routes/sales.ts` | P09 refund tax | **KILLED** |
