# 80 — Phase 8: Instruments, compliance, reports, backups

**Date:** 2026-11-16
**Scope:** commercial paper lifecycle, withholding/TEJ, reports, valuation, accounting cash-flow, backup/restore, schema parity.
**Method:** probe script against an isolated database (`probe-phase8.mts`), plus a schema-drift comparison between `schema.sql` and the runtime migrations.
**Baseline:** 122 files / 1014 tests green before probing.

---

## 1. What holds

| # | Invariant | Evidence |
| --- | --- | --- |
| 1 | Reports net refunds on HT, TVA and TTC | Sale 200 gross + 40 refund → `gross 200`, `refunded 40`, `net 160`; HT 134.455 + TVA 25.545 = 160 exactly (probe 07) |
| 2 | Inventory valuation is cost-based and complete | `unit_cost 10 × 988 units = 9 880`, retail valuation in parallel, grand total in the summary (probe 08) |
| 3 | Instrument amounts are not double-counted in reports | Sale tenders live on `sales`; `commercial_paper` carries the instrument for lifecycle/printing; reports read sales only |
| 4 | TEJ free-text fields are CDATA-wrapped | Names, addresses and amount-in-words use `<![CDATA[…]]>` (probe 05) |
| 5 | Restore keeps the app runnable (Phase 0 fix) | Validation, rollback and post-swap schema init are covered by `server/routes/backup.test.ts`; older backups missing newer tables get them from `CREATE TABLE IF NOT EXISTS` on reopen |
| 6 | Schema and runtime migrations agree | Fresh `schema.sql` DB vs `getDb()` migrations → **zero column drift** across all 47 tables |
| 7 | Withholding arithmetic | Gross 100 at 1.5 % → withheld 1.500, net 98.500, certificate numbered and stored |

---

## 2. Findings

### R-01 `[Medium]`
`server/routes/accounting.ts:212-267` | **Cash-flow mixes two bases.** Money **in** counts only `sales.cash_paid` (plus customer payments of *any* method and wallet top-ups); money **out** counts paid purchases of any method, supplier payments of any method and `BANK_OTHER` expenses as if they left the drawer | Probe 01: a 100 DT sale split 20 cash / 30 cheque / 10 card / 20 traite / 20 transfer shows `total_in 20`. Probe 02: a 50 DT customer payment **by cheque** is counted as money-in. Probe 03: a 40 DT cheque purchase and a 15 DT `BANK_OTHER` expense are both counted as money-out. Net reads 15 DT on a day where the shop received 150 DT of tenders | Decide the basis (see §3) and make the endpoint symmetric: either all-tender money in (cheque/card/traite/transfer at sale, payments by method) or cash-only on both sides.

### R-02 `[Medium]`
`server/routes/commercialPaper.ts:103-222, 225-278` | **Commercial paper lifecycle is unvalidated and not idempotent.** Manual creation accepts any `status` (including `ENCAISSE` / `IMPAYE`) without deposit or clearance dates; the status endpoint allows any transition (probe 04: `ENCAISSE → EN_PORTEFEUILLE`, deposit date cleared); two posts with the same `paper_number` create two rows; no `client_request_id` | Probe 04: two `CHQ-MANUAL-1` rows, backward transition **200**, and no effect on the cash ledger | Add a status state machine (`EN_PORTEFEUILLE → DEPOSE|ANNULE`, `DEPOSE → ENCAISSE|IMPAYE|ANNULE`, terminal `ENCAISSE`/`ANNULE`), require consistent dates, reject a duplicate `paper_number` per type (as S-05 does for sales), and add the idempotency gate.

### R-03 `[High]`
`server/routes/withholding.ts:224-252` | **The TEJ XML is not escaped.** Names/addresses/words are CDATA, but `NumeroCertificat`, `DateOperation`, `MatriculeFiscal`, `ReferenceFacture` and `TypeRetenue` are interpolated raw. A value containing `&` or `<` produces invalid XML | Probe 05: invoice reference `FAC-1 & <2>` produced `<ReferenceFacture>FAC-1 & <2></ReferenceFacture>` — `xmllint` rejects it. Tax IDs with `&` would break the same way | Entity-escape every interpolated value (`& < > " '`), or wrap all of them in CDATA and split any `]]>` sequence. Keep the existing CDATA for long text.

### R-04 `[Medium]`
`src/components/backoffice/WithholdingView.tsx:160-165` vs `server/routes/withholding.ts:203` | **The monthly XML export is broken.** The UI opens `/api/withholding/export/tej-xml?year=…&month=…`; no such route exists, and the request is captured by `GET /:id/tej-xml` with `id="export"` | Probe 06: **404** `Certificat de retenue introuvable` | Add the bulk endpoint (see §3 for the shape) or change the UI to download each certificate of the month.

### R-05 `[Medium]`
`server/routes/withholding.ts:79-161` | `direction` and `party_type` are not validated before insert; the DB CHECK rejects them as a **500 with the raw constraint text** | Probe 05: `direction: NOPE` → **500** `CHECK constraint failed: direction IN ('RECEIVED', 'ISSUED')` | Validate both enums (and `rate_percent`, already done) and return 400 with a readable message; never let a CHECK surface raw.

### R-06 `[Low]`
`server/routes/withholding.ts:79-161` | Certificate creation has no idempotency key and no uniqueness on `(invoice_reference, party, operation_date)`, so a double submit creates two certificates | Probe 05: two identical certificates written | Add the `beginIdempotentRequest` gate; a unique index is riskier because the same invoice can legitimately be certified twice after a correction.

### R-07 `[Info]`
`server/routes/withholding.ts:263-293` | `POST /:id/send-email` only logs the dispatch and returns success | UI shows "Email envoyé avec succès" although nothing was sent | Either wire SMTP or label the action as a simulation.

### R-08 `[Info — restore edge]`
`server/services/backupService.ts` | Restoring an older backup also restores its `processed_requests` table, so idempotency keys issued after that backup no longer exist | A client retrying an old key after a restore could create a duplicate | Acceptable for a disaster-recovery action; worth a warning in the restore confirmation.

---

## 3. Decisions taken (2026-11-16)

All three were resolved with the recommended option: **R-01 all-tender basis**, **R-04 ZIP of one XML per certificate**, **R-02 strict lifecycle**. Options considered:

1. **R-01 basis:** cash-only on both sides, or all-tender (treasury) on both sides?
   - Recommended: **all-tender**, with a per-method breakdown (`sales_check`, `sales_card`, `sales_traite`, `sales_transfer`) and `purchases` split by `payment_method` / `payment_source`. The shop already records non-cash tenders, and the current 20 DT "in" on a 100 DT day is misleading.
2. **R-04 bulk export shape:** ZIP with one TEJ XML per certificate (no new dependency needed — store-only ZIP with `zlib.crc32`), or a single combined XML envelope?
   - Recommended: **ZIP per certificate**, which matches how TEJ files are usually uploaded, and keeps each file valid.
3. **R-02 lifecycle:** strict state machine with duplicate-number rejection (recommended), or keep free transitions and only add the duplicate check?

R-03, R-05 and R-06 have no policy fork and can be fixed as-is.

---

## 4. Remediation status (applied 2026-11-16)

| Finding | Status | Implementation |
| --- | --- | --- |
| R-01 cash-flow basis | **Fixed** | `basis: 'ALL_TENDERS'`; sales split into cash/cheque/card/traite/transfer (`sales_total` + `sales_*`), customer payments gain `customer_debt_by_method`, purchases `purchases_by_method`, expenses `expenses_by_source`. Wallet/credit are not counted as inflows (money entered through the top-up; credit was never received) |
| R-02 paper lifecycle | **Fixed** | creation only accepts `EN_PORTEFEUILLE`, duplicate `paper_number`+`type`+`direction` rejected, `client_request_id` idempotency, strict state machine (`EN_PORTEFEUILLE→DEPOSE/ANNULE`, `DEPOSE→ENCAISSE/IMPAYE/ANNULE`, `IMPAYE→DEPOSE/ANNULE`, terminal states), same-status retry is a no-op, deposit/clearance dates validated |
| R-03 TEJ escaping | **Fixed** | every interpolated value goes through `escapeXml` (no CDATA); `xmllint` accepts references containing `&`, `<`, `>` |
| R-04 monthly export | **Fixed** | `GET /api/withholding/export/tej-xml?year&month` returns a ZIP (one `<certificate>-TEJ.xml` per certificate) using a new dependency-free stored-ZIP writer (`server/utils/zip.ts`, `zlib.crc32`); validated with `unzip -t` |
| R-05 enum validation | **Fixed** | `direction`/`party_type` validated with readable 400s; `operation_date` must be a real day; no raw CHECK text reaches the client |
| R-06 certificate idempotency | **Fixed** | `beginIdempotentRequest`/`completeRequest` on create; the backoffice sends a request key and clears it on success |
| R-07 email stub | **Unchanged** | still logs only; labelled as informational |
| R-08 restore and idempotency keys | **Unchanged** | disaster-recovery edge, documented |

**Tests:** `server/routes/instruments.hardening.test.ts` (6 cases: all-tender cash-flow with method splits, full paper lifecycle + duplicates + idempotency, TEJ escaping, ZIP export validity and parameters, enum validation, certificate replay).

---

## 5. Limits

- Reports were probed for netting and valuation; other report endpoints (register sales, debt payments) are covered by existing tests but not re-probed here.
- Backup restore was verified through the existing suite and the Phase 0 probe, not by restoring a production-sized database.
- The schema-drift check compared fresh `schema.sql` against `getDb()`; the live production DB could still carry historical column drift.
- TEJ schema expectations (field names, `TypeRetenue` values) were not validated against an official specification.
