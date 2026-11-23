# 90 — Verification index (closing the audit)

> **Correction (2026-11-23):** this is the historical 2026-11-15/16 audit. The
> 2026-11-23 audit found two claims below are incomplete:
> `P3-G-01` “blind count fixed (strict)” only redacts `expected_cash`; the OPEN
> session API still returns `opening_cash`, `cash_sales`, `cash_refunds`,
> `cash_in` and `cash_out`, so expected cash is computable. `P1-S-03` cashier
> attribution still falls back to a client-supplied `cashier_id` when no bearer
> session is present. See `docs/audit-2026-11-23/00_SUMMARY.md`.

**Date:** 2026-11-16
**Scope:** every finding recorded in Phases 0–8, its fix commit, its test, and the final verification gate.

---

## 1. Final gate (run on the final tree)

| Check | Command | Result |
| --- | --- | --- |
| Test suite | `npx vitest run` | **123 files / 1 020 tests passed** (2026-11-16, 186 s) |
| Type-check | `npx tsc -b` | exit 0 |
| Phase 0 regression probe (production DB copy) | `probe-regression.mts` | **13 / 13 PASS** — settings takeover, locked writes, restore credential, CSRF, raw printer bytes, PIN reset, backup exposure all still blocked |
| ZIP export | `unzip -t` on a generated TEJ archive | "No errors detected", entries readable |
| Schema drift | fresh `schema.sql` vs `getDb()` migrations | **0 column differences across 47 tables** |

Test count progression: 935 (pre-audit) → 961 (P0) → 971 (P1) → 979 (P2) → 985 (P3) → 990 (P4) → 995 (P5) → 1004 (P6) → 1010 (P7) → 1014 (P7 multi-leg) → **1020 (P8)**.

---

## 2. Findings and fixes

IDs are prefixed with the phase because Phase 2 (refunds) and Phase 8 (instruments) both used `R-xx`.

### Phase 0 — access boundary (`01_ACCESS.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P0-F-01 | Critical | `GET /api/settings` exposed `pin_hash`, `master_password_hash`, `install_salt` | Fixed | `da4ce2f` |
| P0-F-02 | Critical | `POST/PUT /api/settings` upserted any key, enabling auth takeover | Fixed | `da4ce2f` |
| P0-F-03 | Critical | Unauthenticated restore accepted an attacker-authored SQLite file | Fixed | `51c4f48` |
| P0-F-04 | High | `is_locked` not enforced anywhere | Fixed | `58649ba` |
| P0-F-05 | High | `set-pin` reset any cashier PIN without authority | Fixed | `2d12d49` |
| P0-F-06 | High | Plaintext PINs, no brute-force limit | Fixed | `2d12d49` |
| P0-F-07 | Medium | `backups/test-path` acted as a filesystem oracle | Fixed | `51c4f48` |
| P0-F-08 | Medium | Cross-site bodyless writes (CSRF on `/api/auth/lock`) | Fixed | `58649ba` |
| P0-F-09 | Medium | Printer accepted arbitrary `rawBytes` | Fixed | `43751bf` |
| P0-F-10 | Low | Backup history enumerable while locked | Fixed | `51c4f48` |
| P0-F-11 | Low | No CSP / no `no-store` on API responses | Fixed | `58649ba`, `43751bf` |

Tests: `server/middleware/apiSecurity.test.ts`, `settings.test.ts`, `backup.test.ts`, `cashiers.test.ts`, `hardware.test.ts`.

### Phase 1 — sales (`10_SALES.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P1-S-01 | Medium | Price overrides accepted but never persisted/reported | Fixed (persist + report) | `e399606` |
| P1-S-02 | Medium | Sale date unvalidated (period shifting) | Fixed | `e399606` |
| P1-S-03 | Medium | Cashier attribution client-supplied and unvalidated | Partially fixed (2026-11-23: falls back to client `cashier_id` when no session) | `e399606` |
| P1-S-04 | Medium | `credit_limit` advisory only | Fixed (binding) | `e399606` |
| P1-S-05 | Low | Duplicate cheque/traite numbers accepted | Fixed | `e399606` |
| P1-S-06 | Low | No magnitude ceiling | Fixed | `e399606` |

Tests: `server/routes/sales.hardening.test.ts` (10).

### Phase 2 — refunds (`20_REFUNDS.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P2-R-01 | High | Cheque/card/traite/transfer sales had zero refund capacity | Fixed (cash out for any tender) | `3dd2ab7` |
| P2-R-02 | Medium | Refund date unvalidated | Fixed | `3dd2ab7` |
| P2-R-03 | Low | `refund_method` accepted but ignored | Fixed (derived server-side) | `3dd2ab7` |
| P2-R-04 | Low | Commercial paper untouched by refunds | Fixed (+ deposited-paper preservation) | `3dd2ab7`, `730fcec` |
| P2-R-05 | Info | Wallet payout may exceed wallet-paid (store credit) | Kept by decision | — |

Tests: `refunds.test.ts` (+8).

### Phase 3 — register cash (`30_REGISTER.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P3-G-01 | High | Blind count not enforced by the API (expected cash exposed on open sessions, movements, X report) | Partially fixed (2026-11-23: only `expected_cash` redacted; components still exposed) | `0475a58` |
| P3-G-02 | Medium | Deleting a drawer expense after close rewrote session history | Fixed (refused) | `0475a58` |
| P3-G-03 | Medium | Expense/movement dates unvalidated | Fixed | `0475a58` |
| P3-G-04 | Low | Close computed expected outside a transaction | Fixed (transactional) | `0475a58` |

Tests: `server/routes/register.hardening.test.ts` (6).

### Phase 4 — debt and wallet (`40_DEBT_WALLET.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P4-D-01 | Medium | Wallet top-up replayable (no idempotency) | Fixed | `8db455a` |
| P4-D-02 | Medium | Payment/top-up dates unvalidated | Fixed | `8db455a` |
| P4-D-03 | Low | Supplier instrument written after the allocation commit | Fixed (same transaction) | `8db455a` |
| P4-D-04 | Low | Duplicate supplier paper numbers | Fixed | `8db455a` |
| P4-D-05 | Info | Cash debt repayments outside drawer cash (spec) | Kept + UI hint | `8db455a` |
| P4-D-06 | Info | No supplier statement | Deferred (Phase 8 reporting gap) | — |

Tests: `server/routes/debt.hardening.test.ts` (5).

### Phase 5 — stock (`50_STOCK.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P5-K-01 | Medium | Adjustment log omitted purchases/production | Fixed (unified ledger) | `8a6bbdd` |
| P5-K-02 | Low | Adjustment/purchase/sync dates unvalidated | Fixed | `8a6bbdd` |
| P5-K-03 | Medium | Offline stock edits accepted unbounded deltas | Fixed (±1 000 000) | `8a6bbdd` |
| P5-K-04 | Info | Negative stock by design | No change | — |

Tests: `server/routes/inventory.movements.test.ts` (5).

### Phase 6 — offline sync (`60_SYNC.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P6-Y-01 | High | Offline cheque/traite sales could never sync (paper before sale FK) | Fixed | `7f7381a` |
| P6-Y-02 | High | Credit limit bypassed offline | Fixed | `7f7381a` |
| P6-Y-03 | Medium | Cashier attribution dropped offline | Fixed | `7f7381a` |
| P6-Y-04 | Medium | Late sales lost their session | Fixed (attach + adjust Z with note) | `7f7381a` |
| P6-Y-05 | Medium | Container `correction` unlogged; online container route not idempotent | Fixed (reason + marker + idempotency) | `7f7381a` |
| P6-Y-06 | Medium | Stale offline price edits overwrote newer prices | Fixed (base-price compare) | `7f7381a` |
| P6-Y-07 | Low | Movement/container dates unvalidated | Fixed | `7f7381a` |
| P6-Y-08 | Low | Sync skipped ceilings and duplicate-paper check | Fixed | `7f7381a` |
| P6-Y-09 | Low | Paper words/name placeholders offline | Fixed | `7f7381a` |

Tests: `server/routes/sync.parity.test.ts` (9).

### Phase 7 — orders and delivery (`70_ORDERS.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P7-O-01 | High | Order items unavailable to the UI (detail 500 on `ps.name`, list omitted items) | Fixed | `7a32df9` |
| P7-O-02 | Low | Unused `access_token` exposed | Fixed (stripped) | `7a32df9` |
| P7-O-03 | Info | Fee-only refused delivery | Fixed (refusal reason + flag) | `7a32df9` |
| P7-O-04 | Info | Cancel allowed from OUT_FOR_DELIVERY | Kept by decision | — |
| P7-O-05 | Medium | Partial delivery closed the order; remainder undeliverable | Fixed (multi-leg) | `9ad28ca` |
| P7-O-09 | High | UI/API contract mismatch: every UI-created order failed 400 | Fixed (aliases + expected date column + containers) | `7a32df9` |
| P7-O-06…O-08 | Info | Container strictness, free-text `delivered_by`, hard-coded counter name | Informational | — |

Tests: `server/routes/orders.contract.test.ts` (10).

### Phase 8 — instruments and reports (`80_INSTRUMENTS_REPORTS.md`)

| ID | Sev | Finding | Status | Commit |
| --- | --- | --- | --- | --- |
| P8-R-01 | Medium | Cash-flow mixed cash-only inflows with all-tender outflows | Fixed (all-tender + splits) | `706b14c` |
| P8-R-02 | Medium | Paper lifecycle unvalidated, duplicates, no idempotency | Fixed | `706b14c` |
| P8-R-03 | High | TEJ XML not escaped (invalid XML) | Fixed | `706b14c` |
| P8-R-04 | Medium | Monthly XML export endpoint missing | Fixed (ZIP per certificate) | `706b14c` |
| P8-R-05 | Medium | Withholding enums unvalidated → 500 with raw CHECK text | Fixed | `706b14c` |
| P8-R-06 | Low | Duplicate withholding certificates | Fixed (idempotency) | `706b14c` |
| P8-R-07 | Info | Email send is a log-only stub | Unchanged | — |
| P8-R-08 | Info | Restore forgets recent idempotency keys | Unchanged (documented) | — |

Tests: `server/routes/instruments.hardening.test.ts` (6).

---

## 3. Deferred / residual (explicitly not fixed)

| Area | Item | Why |
| --- | --- | --- |
| Identity | No per-user authentication; tailnet devices are administrators | Requires a session-token design; Phase 0 §5 |
| Multi-process | Single-process synchronous SQLite assumption (races, stock lost updates) | Deployment is one server; would need transactions/locks if that changes |
| Sync | Legacy queue items without a session id sync with `session_id = NULL` | Deliberate: never reassign to another counter |
| Orders | `PARTIALLY_DELIVERED` is a flag + `OUT_FOR_DELIVERY`, not a new status value | Avoided a risky CHECK-constraint table rebuild |
| Orders | Cancelling a partially delivered order drops the remainder | Business rule unchanged |
| Instruments | Supplier statement endpoint absent | Reporting feature, not a defect |
| Instruments | Email dispatch is simulated | No SMTP integration in scope |
| Instruments | TEJ field names/`TypeRetenue` not checked against the official spec | Outside code audit |
| Out of scope | Android native code, `usb_printer.py`, UI rendering/accessibility, business policy in `erp-spec.md` | Per `00_MAP.md` §9 |

---

## 4. Commit index (audit work)

| Phase | Fix commits | Documentation |
| --- | --- | --- |
| 0 | `da4ce2f`, `58649ba`, `51c4f48`, `2d12d49`, `43751bf` | `ea73971` |
| 1 | `e399606` | `7964cae`, `af26d8d` |
| 2 | `3dd2ab7`, `730fcec` | `63e2a07`, `962511f` |
| 3 | `0475a58` | `a94813e`, `da4d496` |
| 4 | `8db455a` | `25aad09`, `1be80e2` |
| 5 | `8a6bbdd` | `625850f`, `b5a1271` |
| 6 | `7f7381a` | `ce2278e`, `2c2c628` |
| 7 | `7a32df9`, `9ad28ca` | `ac0ca84`, `20168bb`, `1071a90` |
| 8 | `706b14c` | `ec82128`, `9c07964` |

Pre-audit baseline: `5aa6308` (feature work) and `b9ae737` (docs).

---

## 5. Evidence index

- Findings with reproduction and remediation: `01_ACCESS.md`, `10_SALES.md`, `20_REFUNDS.md`, `30_REGISTER.md`, `40_DEBT_WALLET.md`, `50_STOCK.md`, `60_SYNC.md`, `70_ORDERS.md`, `80_INSTRUMENTS_REPORTS.md`.
- Probe sources (20 scripts, isolated DBs, production never touched): `evidence/probes/`.
- Final security regression output (13/13): `evidence/outputs/regression-final.json`.
- Raw probe outputs contained live-catalog excerpts and were left in `/tmp/opencode/audit-phase0/`; rerun the scripts to regenerate them.

**Method note:** every finding was reproduced against a database copy or an isolated fixture DB before being written, and every fix carries a test. No production row was modified during the audit.

---

## 6. How to re-verify

```bash
npx vitest run          # 123 files / 1 020 tests
npx tsc -b              # exit 0
# Phase 0 regression on a copy of the live DB (never the live file):
cp data/erp.sqlite     /tmp/opencode/audit-phase0/erp-regression.sqlite
cp data/erp.sqlite-wal /tmp/opencode/audit-phase0/erp-regression.sqlite-wal
cp data/erp.sqlite-shm /tmp/opencode/audit-phase0/erp-regression.sqlite-shm
NODE_ENV=test npx tsx docs/audit-2026-11-15/evidence/probes/probe-regression.mts
# expect: exit 0, "total 13 failed 0"
```
