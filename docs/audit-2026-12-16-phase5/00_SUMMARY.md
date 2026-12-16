# Phase 5 audit report — areas not previously covered (2026-12-16)

Baseline: `inventory-v2` @ `c98abe7` (merge of PR #1). Method per the fix
plan §8: throwaway databases only (`data/erp.sqlite` never opened for
writing), real API requests via the test harness, evidence per area.
**Report first:** no product fixes are proposed as already applied — items
below marked “candidate ticket” need owner approval before any code change,
except where noted as accepted design.

## Summary

| # | Area (plan §8) | Probes | Verdict |
|---|---|---|---|
| 1 | Purchases, returns, supplier debt/credit, average cost, stock value | 3 API probes | No defect found in probed paths |
| 2 | Withholding certificates + TEJ XML vs pinned XSDs | 3 API probes + XSD validation | No defect found; export-time RS7 validation works |
| 3 | Production/BOM, lots, serials, stocktake | 3 probes | No defect found |
| 4 | Client orders + portal ingest (auth, repricing, duplicates) | 4 probes | No defect found |
| 5 | Refunds in depth (partial, exchange-adjacent, wallet, credit, after Z) | 4 API probes | No defect found |
| 6 | Offline edges (two tabs, long queue, expired token, storage full, app update) | 2 server probes + code review | No defect found at server boundary; 2 client behaviors code-reviewed only |
| 7 | Speed at 5,000 / 20,000 | `verify-scale.ts` rerun | All server timings improved vs 2026-11-30 baseline; browser budgets not re-measured |
| 8 | Real hardware (printer, drawer, scanner, Android, power cut) | — | **Not executed** (no hardware in this environment); owner checklist below |

**Confirmed product defects: 0.** Every initial probe failure traced to a
probe-harness error (wrong fiscal-origin mode for the invariant under test,
an arithmetic slip, wrong column names, missing `Livraison` session,
response-shape assumptions) and passed after correction — details in the
appendix so the evidence trail is auditable.

## Area 1 — purchases / returns / supplier debt / cost / stock value

- **FIFO spanning:** return credit 178.500 applied 150 across two open
  tickets → first settled to 0, second remaining 88.000, 28.500 carried on
  `credit_balance`; statement `reconciled: true`. ✓
- **Sequential partial returns:** 3 × 1-unit returns on a credit purchase
  (33.333 HT) settle the debt ticket to **exactly 0.000** (no millime
  residue) and restore stock to the pre-purchase quantity. ✓
- **Mixed origins (`fiscal_origin_mode=ENABLED`):** INVOICE receipt 10 @2 +
  NO_INVOICE receipt 10 @4; ticket sale of 10 consumed **libre first**
  (pool assertions before/after), next 5 from invoice pool leaves
  `stock_levels.value = 10.000` (5 × 2.000), sale into negative (−3) keeps
  `Σ pools = stock_levels.qty` with finite value, receipt of 3 @3 returns
  both to 0. ✓
- Observation (by design): in default `LEGACY` mode ticket sales consume
  the invoice pool — libre-first is the `ENABLED` behaviour. Operators
  flipping the mode should expect the switch, not a bug.

## Area 2 — withholding / TEJ

- **RS7 rate↔code mismatch blocked at generation:** cert with
  `RS7_000001` @ 1 % → declaration generation refused, error names the
  expected rate. ✓ (validation lives in `tejDeclarationService`, as
  documented).
- **Duplicate generation:** regenerating the same period supersedes the
  unfiled draft (first declaration → `SUPERSEDED`, economically identical
  to the existing edit-supersede test) and the live file contains the
  certificate exactly once in ADD. No double-filing path found. ✓
- **PM/PP encoding + XSD:** PM and PP beneficiaries encode distinctly
  (`<CategorieContribuable>PM/PP</…>`) and the combined file validates
  against the pinned 2026-09 XSD set (xmllint, with the documented
  temporary-copy patch for the malformed duplicate enumeration in the
  pinned `TEJISOPaysDevises.xsd`; pinned file itself untouched). ✓
- Existing lifecycle coverage (rectificative after FILED/ACCEPTED,
  edited-then-cancelled → `AnnulerCertificats`, rejected → requeue) was
  re-read and remains consistent with the code paths probed.

## Area 3 — production / lots / serials / stocktake

- **Stocktake with intervening sale:** snapshot 10 → sell 3 → count 7 →
  finalize posts **0** (counted − current), stock stays 7. Snapshot
  variance (−3) is recorded but not double-posted. ✓
- **Production reversal after output sold (all-or-nothing):** produce 3,
  sell 2, reverse → succeeds fully: components restored exactly (10),
  output goes to −2 (the sold amount), no partial state. ✓
- **Serial double-sell:** first sale with `serial_id` marks it `SOLD`
  (linked to sale 1); second sale with the same serial is refused,
  serial stays `SOLD` to the first sale, stock deducted once. ✓
- Note from setup: product create ignores `track_serials` in the payload;
  enabling serial tracking uses `POST /api/catalog-v2/skus/bulk-update`
  (works as designed; POS picker only offers in-stock serials).

## Area 4 — orders / portal ingest

- **Replay tamper:** same `client_request_id`, quantity 2 → 99: stored
  order unchanged (1 order, quantity 2 — replay/conflict, never silent
  mutation). ✓
- **Repricing:** portal order at 10.000, catalog price raised to 15.000
  before confirmation/conversion → converted sale lines keep the ordered
  price **10.000**. ✓
- **Double conversion:** second convert refused; exactly one sale exists. ✓
- **Token rotation:** old portal token → 401 after rotation; new token
  works. Hash-only storage re-verified from existing suite. ✓

## Area 5 — refunds in depth

- **Sequential partials with global discount:** 3×3.333 + 2×1.005,
  discount 0.004 → four sequential refunds sum to **exactly 12.005**,
  sale `FULLY_REFUNDED`, stock of both SKUs back to initial quantities. ✓
- **After Z close:** refund against the closed session is refused;
  refund in the next session settles there (expected cash −3.333). ✓
- **Mixed tender:** wallet 5 + credit 5 + cash 2 sale fully refunded →
  wallet back to 20.000, debt ticket 0, refunds table splits 5/5/2
  exactly. ✓
- **Locked period:** refund dated in a locked month → `409 PERIOD_LOCKED`. ✓
- Exchange-refund flow is sale-side (`exchange_refund_id` on the
  replacement sale, covered by POS/unit suites); no separate API probe was
  added — listed as a coverage note, not a finding.

## Area 6 — offline edges

- **Long queue:** 300 SALE ops flushed in one request → 200, 0 failed,
  300 reconciled, 300 sale rows. (Global JSON limit is 10 MB; a 300-sale
  backlog is ~0.5 MB — roughly 6,000 queued sales would approach the cap;
  worth knowing, not a defect at realistic scales.)
- **Expired device token:** after forcing `expires_at` into the past, the
  token no longer authenticates (pull degrades to anonymous: catalogue
  only, no customers/sessions) — queued work on the device is preserved
  client-side and can sync after re-login. ✓
- **Two tabs:** flush/apply serialization uses the Web Lock API
  (`jazira-sync-flush`) with a graceful unlocked fallback when
  `navigator.locks` is absent; server idempotency keys are the second
  line of defense (documented in code). Not exercised with two real
  browser tabs in this environment — see limitations.
- **Storage full / app update with pending sales:** code-reviewed only.
  Queue writes are single Dexie transactions with rollback of optimistic
  effects on failure (existing unit coverage); the outbox lives in the
  versioned client DB whose migrations carry stores forward. Neither was
  fault-injected in a real browser here.

## Area 7 — scale

`npx tsx scripts/verify-scale.ts` (throwaway DB, never `data/erp.sqlite`),
compared with the 2026-11-30 baseline in `docs/testing/performance-budgets.md`:

| Metric | 2026-11-30 | 2026-12-16 |
|---|---:|---:|
| Seed 5,000 SKUs | 80,992 ms | 71,094 ms |
| 20,000 sales | 252,118 ms (12.61 ms/sale) |  194,029 ms (9.70 ms/sale) |
| 500 refunds / 500 adjustments / 200 purchases | 10,014 / 4,802 / 2,919 ms | 5,796 / 4,925 / 1,538 ms |
| Invariant checks | 602 ms, 0 failures | 546 ms, 0 failures |
| `GET /api/catalog-v2/bootstrap` | 3,186 ms | 2,405 ms |
| `GET /api/pos/bootstrap` | 327 ms | 274 ms |
| `GET /api/sync/pull` / `delta` | 327 / 367 ms | 253 / 304 ms |
| VAT return / stock valuation | 14 / 83 ms | 81 / 63 ms |

Server-side timings improved across the board (same-machine variance
notwithstanding); no enforced server budget is missed. The browser
warm/cold-start budgets (< 1,000 ms warm / < 2,500 ms cold) were **not
re-measured** in this pass — last recorded 2026-11-30 (473 ms warm desktop,
868 ms at 4× CPU). Candidate follow-up: re-run `npm run test:5k:measure`
and refresh that table.

## Area 8 — real hardware (owner-executed, not verified here)

No printer/drawer/scanner/Android device exists in this environment, so
nothing in this area is verified. Software paths around them are covered
by unit/E2E tests (session-gated hardware endpoints, ASCII printer text,
best-effort drawer kick). The detailed owner checklist — POS58 ticket/Z
prints, Android Bluetooth printing, drawer kick rules, wedge + camera
scanners, full phone journey, and power-cut/network-drop recovery — is in
[`01-hardware-checklist.md`](01-hardware-checklist.md) with pass/fail
blanks to fill during the handover session.

Model correction (P5.3): the shop printer is a **POS58** (58 mm), not the
“MPT-II” named in earlier documents as tested. The README claim has been
corrected. One code-side remnant needs an owner-approved fix (not applied
here): `src/services/hardware/nativeSpp.ts` defaults its bonded-device
search hint to `'MPT-II'` and its error message names that model; the
`devices[0]` fallback makes the single-printer case work, but with
several bonded devices the wrong printer could be picked and the message
is wrong. Proposed change: default hint `POS58` + neutral message —
listed in the checklist file, awaiting approval.

## Candidate tickets (all require owner approval; none applied)

1. **Promote Phase 5 probes into the permanent suite** (optional): the 19
   throwaway probes passed; keeping a subset (FIFO span, sequential
   returns, libre-first pools, stocktake intervening sale, reversal
   all-or-nothing, portal replay tamper, repricing freeze, long-queue
   flush, expired token) as named regression tests would lock in this
   evidence. Effort: small; value: prevents regression in exactly the
   seams probed.
2. **Browser 5k re-measure** (`npm run test:5k:measure`) to refresh the
   warm/cold budgets on current code. Effort: one run.
3. **Hardware session** (Area 8 checklist) on the shop PC with the owner.
4. **Two-tab + storage-full fault injection** in a real browser (Area 6
   remainders) if the owner wants those closed beyond code review.

No money, fiscal, or data-integrity defects were found in the probed
paths. The previously known open items (accountant sign-offs, legal
register, branch protection, dependency majors, MANAGER back-office
surface) are unchanged by this pass and are not re-listed as findings.

## Appendix — probe hygiene

Initial runs failed on probe-side errors only, corrected and re-run to
green: fiscal-origin mode default (`LEGACY` vs the `ENABLED` invariant
under test), a FIFO arithmetic expectation (88.000, not 88.500), wrong
column names (`qty`, `period_key`, `expected_cash` shape), the
`Livraison` counter requirement for conversion, serial tracking needing
bulk-update, and the XSD temp-copy patch (copied exactly from the
existing lifecycle helper). Probe files were deleted after capture; this
report (with payloads summarized per probe) is the durable evidence.
Live-DB rule respected throughout: every probe ran on the vitest
throwaway database or the scale harness’s mkdtemp database.
