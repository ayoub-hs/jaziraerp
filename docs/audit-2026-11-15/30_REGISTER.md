# 30 — Phase 3: Register cash and the blind count

**Date:** 2026-11-15
**Scope:** `server/routes/register.ts` (open/current/active/open-sessions/movement/close/sessions/report-x), `server/services/registerService.ts`, `accounting` expenses paid from the drawer.
**Method:** two probe scripts against isolated databases (`probe-register.mts`, `probe-register2.mts`; outputs `register-out.json`, `register2-out.json`). Production data untouched.
**Baseline:** 117 files / 979 tests green before probing.

---

## 1. What holds

| # | Invariant | Evidence |
| --- | --- | --- |
| 1 | Expected cash formula: opening + cash sales − cash refunds + cash in − cash out | Scripted session: 100 + 30 − 10 − 15 + 7 − 3 = **109**; close returned expected 109, counted 109, difference 0 |
| 2 | `cash_paid` is net applied cash (change excluded) | Sale 30 with 50 tendered → cash sales contribution 30, not 50 |
| 3 | Wallet top-ups and wallet payments never touch the drawer | Wallet sale 15 after a 50 top-up → expected unchanged |
| 4 | Refunds are subtracted from the session that paid them | `refunds.session_id` filter; 10 DT cash refund reduced expected by 10 |
| 5 | A `REGISTER_CASH` expense creates exactly one `CASH_OUT` movement in the same transaction | Expense 15 → cash_out contribution 15; deleting it removes the movement (probe 09) |
| 6 | Expenses paid from the drawer require an open session | closed/absent session → **400** |
| 7 | Opening float is counted once | Formula, probe 1 vs 100 base |
| 8 | Movements: type restricted, amount strictly positive, reason required, session must be OPEN | −5, 0 and a closed session → **400** |
| 9 | Movement idempotency | same `client_request_id` twice → same movement id, one row |
| 10 | One open session per counter (DB partial unique index) | second open → **400** with the first session id |
| 11 | Counted cash validated; close is one-shot | negative / `'abc'` → **400**; second close → **400** `already closed` |
| 12 | Close response includes the full audit breakdown and payment split | expected/counted/difference + 8 tender totals |

The arithmetic is sound: a scripted session with cash sale, cash refund, drawer expense, cash in and cash out reconciled to the millime.

---

## 2. Findings

### G-01 `[High]`
`server/routes/register.ts:104-112, 124-130, 160-164, 419-437, 452-460` + `:273-277` | **The blind-count invariant is not enforced by the API.** `expected_cash` is returned for **OPEN** sessions by `GET /register/current`, `/register/active`, `/register/open-sessions`, `/register/sessions/:id`, `/register/sessions/:id/report-x`, and inside every `POST /register/movement` response (`live_cash_status.expected_cash`) | While the session was open, all five GETs returned `expected_cash: 139`; a movement response returned `live_cash_status.expected_cash: 112`. `GET /register/sessions` was the only endpoint that did not (column is NULL until close) | Omit `expected_cash` from every OPEN-session payload and from movement responses; keep it in the `POST /close` response (after the count is submitted) and for CLOSED sessions. The X-report must either lose the expected figure or be restricted to admins (see §3).

**Why High:** `AGENTS.md` declares the blind count a non-negotiable: expected cash and discrepancy must stay hidden until the cashier submits the physical count. Today a cashier can read the target from the network tab (or any client) and count to it, which defeats the control the invariant exists to provide. The UI happens not to render it in the close dialog — the `variance` state is computed at `SessionModal.tsx:218-222` but never displayed — yet the data reaches the browser and the backoffice shows "Espèces Attendues" for open sessions (`Backoffice.tsx:3072`).

### G-02 `[Medium]`
`server/routes/accounting.ts:120-133` | Deleting a `REGISTER_CASH` expense after its session has closed removes the linked `CASH_OUT` movement without touching the stored session totals | Probe 09: close stored expected 139 / counted 134 / difference −5; after `DELETE /api/accounting/expenses/:id` the stored row was unchanged while the session's live movement net dropped by 15, so any recomputation (`/sessions/:id`, reports) shows a different expected cash than the Z-report of record | Refuse to delete (or require an explicit "correction" flow) when the linked movement belongs to a CLOSED session; alternatively keep the movement and post a reversing one so history is append-only.

### G-03 `[Medium]`
`server/routes/accounting.ts:11-18` + `server/routes/register.ts:229` | Expense dates and cash-movement dates are taken from the request body and never validated; `accounting/cash-flow` filters expenses by `date` | Probe C: a 50 DT expense dated `2099-06-01` was accepted, its movement carried the same date, the current period showed 75 DT out (all-time) and the 2099 period showed 50 DT | Validate the timestamp and keep it inside the open session window (same rule as sales S-02 / refunds R-02).

### G-04 `[Low]`
`server/routes/register.ts:305-343` | Close reads the session and computes expected cash **outside** a transaction, then updates without `AND status = 'OPEN'`, so correctness depends on the whole handler running synchronously in one process | Not reproducible in the current single-process, synchronous `better-sqlite3` deployment; would matter with two server processes sharing the file or any future `await` inside the handler | Wrap read-compute-update in `db.transaction()` and add `WHERE id = ? AND status = 'OPEN'`, treating `changes === 0` as "already closed".

---

## 3. Decision taken (G-01)

**Option 1 — strict**, chosen on 2026-11-15: expected cash is withheld from every OPEN-session payload, from movement responses and from the X report. It is revealed only by the `POST /close` response (after the cashier submits the count) and for CLOSED sessions.

The options below are kept for the record.

The blind-count invariant and the X-report feature are in direct conflict: an X report is normally printed mid-shift **with** expected cash, while `AGENTS.md` says expected cash stays hidden until the count is submitted.

1. **Strict (recommended)** — strip `expected_cash` from every OPEN-session response, movement responses and the X-report; it appears only in the `POST /close` response and on CLOSED sessions. The X report still shows sales, refunds, cash in/out and tender totals, just not the expected figure.
2. **Admin-only X report** — keep expected cash for an admin view, but there is no server-side identity today (Phase 0 showed the register lock is the only gate), so "admin" would mean "unlocked register" — the cashier.
3. **Amend the invariant** — keep the current behaviour and change `AGENTS.md`. Not recommended: the control would exist only by convention.

Recommendation: **option 1**, plus keep the backoffice "Espèces Attendues" only for CLOSED sessions.

---

## 4. Deferred

- **Register reconciliation with multiple counters open** — covered partially (two sessions, explicit `session_id` for cash refunds); full multi-counter day scenario belongs to the reports audit (Phase 8).
- **`sales.status != 'CANCELLED'` filters** on a CHECK that forbids `CANCELLED` — map observation #17, no effect.
- **`GET /cashiers/:id/history`** queries non-existent columns (map observation #1) — separate route, still broken; worth fixing with Phase 8 or as a standalone bug.
- **Sync-created movements** (`sync.ts:702`) share the unvalidated date and no session-state check; Phase 6.

---

## 5. Limits

- Single-process, synchronous SQLite; close-vs-sale and movement-vs-close races are not reproducible in this deployment (G-04 is static reasoning).
- No browser run; UI claims are from source inspection (`SessionModal.tsx`, `Backoffice.tsx`).
- Hardware disabled (`HARDWARE_DISABLED=1`); Z-report printing not exercised, only its payload.

---

## 6. Remediation status (applied 2026-11-15)

Decision: **G-01 option 1 — strict.** Expected cash is server-side only until the count is submitted.

| Finding | Status | Implementation |
| --- | --- | --- |
| G-01 blind count | **Fixed** | `redactExpectedCash` / `redactSessionRow` strip `expected_cash` (plus the always-null `difference` / `counted_cash` on the session row) from `GET /register/current`, `/active`, `/open-sessions`, `/sessions/:id`, `/sessions`, `/sessions/:id/report-x` and from the `live_cash_status` of movement responses while the session is OPEN. `POST /close` still returns it after the count; CLOSED sessions keep it. UI: the backoffice shows "—" for open sessions and the Z-report buttons are only offered for closed sessions; the close dialog no longer falls back to the opening float when computing its variance state |
| G-02 drawer-expense history | **Fixed** | deleting an expense whose linked movement belongs to a CLOSED session returns **400** (`… rattachée à la session clôturée …`); open-session corrections still work |
| G-03 unvalidated dates | **Fixed** | expense and cash-movement dates must be parseable, not in the future, and (drawer expenses / movements) not on a business day before the session opened, with one hour of clock skew. The lower bound compares Tunis business days, so the UI's date-only `YYYY-MM-DD` input (midnight UTC) is not mistaken for "before the session" |
| G-04 close consistency | **Fixed** | read → compute → update now run in one `db.transaction()` with `WHERE id = ? AND status = 'OPEN'`; `changes === 0` is reported as "already closed" |

**Knock-on:**
- The interim **Rapport X** no longer includes expected cash (it still shows opening float, sales, refunds, cash in/out and tender totals). This is the explicit consequence of option 1.
- A **Rapport Z** can only be printed/reprinted for a CLOSED session; the button is hidden otherwise.
- Backoffice "Espèces Attendues" is a closed-session figure.

**Tests:** `server/routes/register.hardening.test.ts` (6 cases: all redacted endpoints, reveal at close, closed-session expense deletion, expense/movement date bounds, one-shot close). Three existing tests that asserted expected cash on open payloads now assert it is absent and read the value from `calculateSessionExpectedCash` instead.

---

## 7. Limits

- Single-process, synchronous SQLite; close-vs-sale and movement-vs-close races are not reproducible in this deployment (G-04 is static reasoning).
- No browser run; UI claims are from source inspection (`SessionModal.tsx`, `Backoffice.tsx`).
- Hardware disabled (`HARDWARE_DISABLED=1`); Z-report printing not exercised, only its payload.
