# Phase 5 closure report (2026-12-16)

Baseline code: `inventory-v2` @ `c98abe7`. Closure branch:
`fix/phase5-audit-report`. **No product code was changed in this closure**
(diff vs baseline: tests + documentation only — 6 files: the 9-test
regression file, the fault-injection spec, the audit summary, this closure
report, the hardware checklist, a README model correction, and the
performance-budgets measurement record). Live database untouched (all runs
on throwaway test/scale databases); no deploy, no dependency changes, no
Phase 6 work.

## Acceptance criteria

| Criterion | Verdict | Evidence |
|---|---|---|
| Nine regression tests permanently included and passing | **Met** | `server/routes/phase5Regression.test.ts` — 9 tests, green in the full suite (below) |
| Browser performance measured against existing budgets | **Met (measured; one budget fails)** | Two `test:5k:measure` runs recorded in `docs/testing/performance-budgets.md` (2026-12-16 section): desktop warm/cold PASS, search PASS, DOM PASS; **throttled steady-state warm FAILS** (1,288 / 1,390 ms vs 1,000 ms budget) on this loaded host |
| Hardware checklist completed with actual results | **Not met — outstanding** | Checklist prepared (`01-hardware-checklist.md`, POS58-corrected); no physical hardware exists in this environment, so no result is claimed. Owner execution session still required |
| Offline fault-injection tests completed or explicitly accepted as outstanding | **Met (completed)** | `e2e/27-offline-fault-injection.spec.ts`: two-tab exactly-once sync, storage-full quarantine, update survival — all passing (desktop project) |
| No unresolved critical transaction-integrity defects | **Met within probed scope** | 19 audit probes + 9 promoted regressions + 3 fault-injection tests; zero confirmed defects (see limitations) |

## P5.1 — nine permanent regression tests

`server/routes/phase5Regression.test.ts` (439 lines, additive only):

1. Supplier FIFO credit spanning two open tickets (+ statement reconciliation)
2. Sequential partial returns settling a credit ticket to exactly 0.000
3. Libre-first origin pools + stock value through sales into negative stock (`ENABLED` mode)
4. Stocktake finalize after an intervening sale (posted variance 0)
5. Production reversal after output sold (all-or-nothing)
6. Portal replay with tampered quantity (stored order unchanged)
7. Order conversion keeps the ordered price after a catalog price change
8. Long-queue flush: 300 offline sales reconciled in one request
9. Expired device token no longer authenticates (pull degrades to anonymous)

## P5.2 — browser performance (measurement only, no optimization)

Environment: `jazicloud`, Linux x86_64, Intel i3-4170 @ 3.70 GHz (4 threads),
Node v22.22.3, machine under concurrent load (live service + Vite dev
running; ~1.6 GiB available). Dataset: throwaway 5,000-UUID-SKU DB
(`/tmp/opencode/pos-5k-measure`, deleted per run). Two consecutive runs —
full tables in `docs/testing/performance-budgets.md`:

| Metric | Budget | Run 1 | Run 2 | 2026-11-30 idle |
|---|---:|---:|---:|---:|
| Warm steady-state, desktop | < 1,000 ms | 656 ✓ | 698 ✓ | 473 ✓ |
| Warm steady-state, 4× CPU | < 1,000 ms | **1,288 ✗** | **1,390 ✗** | 868 ✓ |
| Cold, desktop | < 2,500 ms | 1,542 ✓ | 1,436 ✓ | 628 ✓ |
| Cold, 4× CPU | < 2,500 ms | 2,492 ✓ | 2,362 ✓ | 1,191 ✓ |
| Search after debounce | < 150 ms | 108 ✓ | 96 ✓ | 53 ✓ |
| DOM cards | ≤ 100 | 100 ✓ | 100 ✓ | 100 ✓ |

The throttled-warm miss is consistent across runs but confounded by host
load; server-side scale timings the same day all improved vs baseline.
Attribution (load vs code regression since 2026-11-30) needs one
idle-machine re-run — ticketed below, not optimized here per instructions.

## P5.3 — hardware

- Checklist prepared: `01-hardware-checklist.md` (POS58 prints, drawer
  rules, wedge + camera scanners, full Android journey, power-cut and
  network-drop recovery), with pass/fail blanks for the owner session.
- Model correction applied where documents asserted a tested **MPT-II**:
  README now names the shop's **POS58** (58 mm). Historical audit/plan
  documents keep their dated text.
- Code-side remnant (**finding, fix needs approval — not applied**):
  `src/services/hardware/nativeSpp.ts` defaults its bonded-device hint to
  `'MPT-II'` and its “no bonded printer” message names that model. The
  `devices[0]` fallback keeps the single-printer case working; with
  several bonded devices the wrong one could be selected. Proposed
  one-line correction: default hint `POS58`, neutral message.
- No physical verification is claimed anywhere above.

## P5.4 — offline fault injection

`e2e/27-offline-fault-injection.spec.ts` (desktop project; mobile projects
run only spec 05 by config), disposable seeded DB + browser profile:

1. **Two tabs:** both opened online, network dropped, one offline sale
   queued per tab → reconnect → both receipts reconciled exactly once,
   stock −2. ✓
2. **Storage-full:** `QuotaExceededError` injected at the
   `pending_sync_queue` store boundary during offline checkout → error
   visible to the cashier, **nothing queued, local stock untouched**
   (single-transaction rollback verified), normal queueing restored
   after fault removal. ✓
3. **Update with pending sale:** sale queued offline → flush held off,
   service worker unregistered + caches wiped + reload → queue row
   survives intact → reconnect → syncs exactly once. ✓

Limitations (explicit): quota failure is injected at the store boundary,
not by exhausting real disk quota; the “update” is SW/cache wipe + reload,
not a deployed new build; two-tab ran in desktop Chromium, not Android
WebView.

## Final gate (this branch, local runs)

- `npx tsc -b` ✓
- `npm test` — **2,068/2,068 (341 files)** on rerun (first run: one
  SuppliersTab pagination timeout at exactly 5,000 ms under full-suite
  load; passes standalone and on rerun — load flake, unrelated files)
- `npm run test:invariants` — 20×300 ✓
- `npm run build` ✓
- `npm run test:e2e` — **94/94** (91 previous + 3 fault-injection)

## Unverified items and remaining risks

1. **Hardware validation outstanding** (Area 8 / P5.3): POS58 prints,
   drawer, scanners, Android device, power-cut — owner session required;
   `nativeSpp` model-default fix pending approval (above).
2. **Throttled warm-start budget miss** — needs an idle-machine re-run to
   attribute load vs regression before any performance work is ticketed.
3. **Fault-injection depth**: real quota exhaustion, real build-to-build
   app update, and Android WebView two-tab behavior remain unverified.
4. **Probed-paths limitation**: “no defects” means none in the 19+9+3
   executed scenarios; it is not proof of absence elsewhere (exchange
   refunds were covered only by pre-existing suites).
5. Pre-existing programme items unchanged: accountant sign-offs
   (T10/T16/late-offline), legal register unsigned, branch protection not
   yet enabled (owner GitHub settings), dependency majors (vitest 5,
   Capacitor 9) and Cypress removal decision pending, MANAGER
   back-office surface partial.

**No unresolved critical transaction-integrity defect was found.** No
product-code changes were made during closure; the only code-adjacent
correction proposed above (nativeSpp model default) awaits approval.
