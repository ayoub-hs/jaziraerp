# Fiscal verification of the ERP — 2026-11-27

> **Status: technical verification, not a legal opinion and not a sign-off.**
> This document checks the implemented calculations against the Tunisian texts
> and against the 2026 administrative/practitioner sources available on
> 2026-11-27. It does not replace an expert-comptable (OECT) or an avocat
> fiscaliste. The legal register remains the authority for status; the rows
> listed as OPEN at the end are still OPEN.

Scope: sale VAT, FODEC, timbre, purchase VAT/FODEC, withholding (RS), the VAT
return draft, the Z report, the invoice/avoir mentions and the document-number
guards. Out of scope: payroll, income tax, customs, e-invoice transport (not
implemented) and any sector-specific exemption not configured by the owner.

> **Reverification — 2026-11-30 (engineering only).** At `d84eb6e`, the full
> suite passed **243 files / 1,571 tests**, E2E **61/61**, the build with 78
> precompressed siblings, and the 5k browser budgets. The verdict matrix,
> fixed defects and OPEN items below remain the **2026-11-27 technical
> record**; no fiscal rule was changed and no legal status was promoted. The
> D-row numbers in this document are the legal-register withholding/TEJ rows;
> Gate 2's “D4/D5 matrix” is a separate print-time numbering/document label.

## 1. Texts and sources read this session

| Ref | Text | Use |
|---|---|---|
| P1 | Code de la TVA, edition 2026 (Arabic, jibaya mirror), art. 6-I, 7, 18-II, 19 bis | VAT base, rates, invoice mentions, 25 % VAT retention |
| P2 | Code des droits d'enregistrement et de timbre, edition 2025 (French), art. 117-I-6°, 117-I-10°, 118-29 | 1.000 DT invoice timbre, 0.100 DT large-surface ticket, export exemption |
| P3 | Code de l'IRPP et de l'IS, edition 2026 (French), art. 52-I-a, 52-I-b/b bis, 52-I-g | Ordinary withholding rates, 3 % honoraires, 5 % hotel/artists, RS7 1.5/1/0.5/0 % and the 1.000 DT threshold |
| P4 | Loi n° 2025-17 du 2025-12-12 (LF 2026), art. 20-6 and 53; JORT n° 148 | Large-surface timbre 1.5/2 DT; e-invoice extension to services from 2026-01-01 |
| S1 | BFC (OECT-registered firm) LF 2026 presentation | Independent summary of P4 and of the e-invoice scope |
| S2 | Clic2Up "Fiscalité de la facture 2026", checked 2026-11-27 | Corroborates 19/13/7, 1.000 DT timbre, 118 export exemption, 1.5/1/0.5 RS7, 3/10/5 RS, 25 % VAT retention, 100–500 DT e-invoice fine |
| S3 | eFactureTN FODEC guide, updated 2026-11-20 | FODEC 1 % of HT, VAT base = HT + FODEC, services excluded, monthly declaration with VAT |
| S4 | Clic2Up MF verifier, rules checked 2026-10-25 | MF structure, control letter (7..1, mod 23, alphabet without I/O/U), TVA codes A/B/D/N/P, category C/M/N/P/E |

P1–P3 are primary texts (P1 in Arabic, P2/P3 in French). S1–S4 are secondary
and are used only to corroborate a primary text or to record the 2026
administrative reading where the primary text is not in the repository. The
JORT LF 2026 link cited by the earlier register is
`https://jort.tn/view/journal-officiel/fr/2025/148/loi-2025-17/`.

## 2. Verdict matrix

Legend: **CONFIRMED** = the code matches the cited text for the implemented
flow; **FIXED** = a divergence was found and corrected in this session;
**OPEN** = the rule is real but the ERP does not implement it, or the owner/
accountant must decide a scope question.

| # | Rule | Code location | Source | Verdict |
|---|---|---|---|---|
| 1 | VAT rates 19 / 13 / 7 %; 0 % export | Configurable `tax_components` / `tax_profiles`; no hardcoded rate in the sale engine | P1 art. 7 | **CONFIRMED** (rate mechanism; classification per SKU is the accountant's) |
| 2 | Sale prices TTC, VAT extracted from the TTC price | `shared/tax.ts` `computeSaleLineTax` / `computeLineTax` | P1 art. 6-I; documented business choice | **CONFIRMED** |
| 3 | FODEC 1 % of HT, on FODEC-liable industrial goods only | Sale profile may carry one VAT + one FODEC; per-SKU assignment | P1 art. 6-I (base includes taxes); S3; law 99-101 / decree 2000-634 | **CONFIRMED** mechanism; product list is **OPEN** |
| 4 | VAT base = HT + FODEC (not HT alone) | `computeSaleTax`, sync snapshot, refund/avoir, purchase tax | P1 art. 6-I ("all taxes and fees except VAT"); S3 | **FIXED** (the stored VAT base was HT; amounts were already right, the declared base was not) |
| 5 | Timbre 1.000 DT per **facture** only | `computeSaleTimbre` `STANDARD` + `document_type` | P2 art. 117-I-6°; S2 | **FIXED** — a TICKET sale carries no 1.000 DT; a FACTURE sale does |
| 6 | Large-surface timbre 1.5 DT for 50–100 DT, 2 DT above 100 DT; 1.000 DT below 50 DT | `computeSaleTimbre` `LARGE_SURFACE` | P4 art. 20-6; S1/S2 | **CONFIRMED** bracket arithmetic; **OPEN** the legal definition (surface/authorisation) |
| 7 | Large-surface *ticket de vente*: 0.100 DT per ticket | `computeSaleTimbre` `TICKET` + `largeSurfaceTicket` | P2 art. 117-I-10° | **FIXED** — `large_surface_ticket_timbre` |
| 8 | Export invoices exempt from timbre | `computeSaleTimbre` `isExport`; `sales.is_export` | P2 art. 118-29 | **FIXED** — an export sale is timbre-exempt and must use a 0 % VAT profile |
| 9 | Timbre outside VAT and RS bases | `computeSaleTimbre` adds after `total_ttc`; RS base excludes timbre | S2; note commune 12/2015 cited by the register | **CONFIRMED** |
| 10 | RS7 purchases ≥ 1.000 DT TTC: 1.5 / 1 / 0.5 / 0 % | `shared/tejOperations.ts`, `withholding.ts`; threshold enforced | P3 art. 52-I-g | **CONFIRMED**; rate/code binding enforced |
| 11 | Ordinary RS: 10 % honoraires/commissions/loyers; 3 % honoraires to IS/reel; 5 % hotel/artists; 15 % non-residents | `WITHHOLDING_RATES`, UI select | P3 art. 52-I-a/b | **FIXED** — 3 % was missing; labels for 1 %, 5 % and 15 % were wrong |
| 12 | RS base TTC, timbre excluded | Certificate base = `purchases.total_amount − timbre` | P3 art. 52; note commune 12/2015 | **CONFIRMED** |
| 13 | 25 % VAT retention by the State/local authorities/public establishments on ≥ 1.000 DT TTC | `sales.vat_retention_paid`; `server/utils/payments.ts`; refund reversal | P1 art. 19 bis | **FIXED** — non-cash tender, net collected, invoice/Z/VAT draft, per-sale `NONE` override; exclusions still the accountant's |
| 14 | Invoice mentions: operation date, customer identity + address + MF, supplier MF, designation, price **HT**, VAT rates and amounts | `InvoicePrintModal.tsx` | P1 art. 18-II | **FIXED** — customer address/MF, per-line HT, VAT rate column and per-rate table, structured shop address and public-client RIB added |
| 15 | Daily global invoice for retail sales to unnamed customers | Not implemented; the Z is a cash report, not a facture globale | P1 art. 18-II | **OPEN** — owner decision to park; legally required for retail sales to unnamed customers, N/A if every sale is to a named customer |
| 16 | MF: 7 digits + control letter, weights 7..1, mod 23, alphabet without I/O/U; TVA codes A/B/D/N/P; category C/M/N/P/E | `shared/tunisianMf.ts` | S4 (checked 2026-10-25); real accepted MF `1168830/P/A/M/000`; TEJ XSD `\d{7}[A-Z]` | **CONFIRMED** — `1168830` gives `P`; example `1234567` gives `R` |
| 17 | Invoice/receipt/BL/avoir numbers ≤ 30 chars, alphanumeric start | `shared/documentNumber.ts` | TTN October 2026 rule (secondary, S2d in the earlier check) | **CONFIRMED** as an operational guard; not a JORT text |
| 18 | Avoir reverses VAT and FODEC, not the timbre | `computeRefundTax`, `sales.ts` | P1/P2 (the timbre is a document duty, not a refundable price) | **CONFIRMED** conservative; accountant to confirm full-cancellation treatment |
| 19 | Z report shows the frozen VAT/FODEC/timbre | `escpos.ts` `formatZReport`, `PosRegisterModal`, `SessionsTab` | Fiscal control practice; not a rate rule | **FIXED** — timbre and per-rate VAT/FODEC added; tenders now reconcile to "Total à payer" |
| 20 | VAT return draft: output VAT − input VAT, FODEC separate, returns netted | `server/routes/reports.ts` `/vat-return` | P1; S3 | **CONFIRMED** arithmetic after #4; it is a **DRAFT**, not a filed return. Since 2026-11-27 the draft follows fiscal scope **A**: purchases with invoice, ventes facturées and issued deferred invoices, minus fiscal refunds/avoirs; tickets and stock libre are excluded |
| 21 | E-invoicing (TTN/El Fatoora/TEIF 1.8.9) | Module label only; no adapter | P4 art. 53; S1/S2 | **OPEN** — not implemented; a paper invoice where e-invoice is mandatory risks 100–500 DT per invoice, cap 50.000 DT |
| 22 | Fiscal-period lock on dated writes; late offline replay | `fiscal_periods`, `ensurePeriodOpen` | Internal policy + LFs | **CONFIRMED** mechanism; late-offline policy is **OPEN** for the accountant |

## 3. Defects fixed in this session

| # | Severity | Defect | Fix | Regression |
|---|---|---|---|---|
| D1 | High | The VAT component's stored `base` was the HT on FODEC lines, in `sales.tax_breakdown_json`, the sync snapshot, refunds and purchases; the VAT return therefore declared a base that excluded FODEC even though the VAT amount included it. | `taxService.ts`, `saleService.ts`, `sales.ts` now store `base = HT + FODEC` for VAT and `base = HT` for FODEC. The money amounts are unchanged. Existing rows keep the old base; the live DB is fresh/unconfigured, so no backfill is needed, but a FODEC sale created before this fix would need a one-off `base = subtotal_ht + fodec_amount` backfill (amounts are already correct). | `saleFodecTimbre.test.ts`, `taxService.purchaseFodec.test.ts` |
| D2 | High | Purchase VAT depended on the component `sort_order`: a profile stored VAT before FODEC computed VAT on HT alone. | `computePurchaseTax` sorts VAT last and tracks each component's base. | purchase FODEC test with a deliberately reversed order |
| D3 | High | A purchase FODEC/timbre component could be saved as recoverable, overstating deductible VAT. | Only VAT is recoverable; every non-VAT purchase tax is forced to a cost. | purchase FODEC test (FODEC row saved with recoverable = 1) |
| D4 | Medium | After D1, the session/Z summary would have double-counted FODEC (it derived HT from the rate bases and then added FODEC again). | `sessionTaxService` now takes HT/FODEC/VAT/TTC from the frozen sale/refund columns; the rate rows are display only. | register/Z tests |
| D5 | Medium | The A4 invoice did not print the customer address/MF, the per-line HT, the VAT rate per line, the per-rate VAT table, the structured shop address or the public-client RIB. | `InvoicePrintModal.tsx` and `SaleSummary` types extended; test asserts the mentions. | `InvoicePrintModal.test.tsx` |
| D6 | Medium | The 58 mm ticket did not print the structured shop address or the per-rate VAT. | `ReceiptPrintModal.tsx` | existing print tests |
| D7 | Medium | The avoir did not print the city/postal/country of the shop or customer. | `CreditNotePrintModal.tsx` + `CreditNote` type | `CreditNotePrintModal.test.tsx` |
| D8 | Medium | The Z (UI and thermal) did not show the timbre or the VAT/FODEC breakdown; the tender lines exceeded "Total Ventes TTC" by the timbre without an explanation. | `PosRegisterModal.tsx`, `escpos.ts`; a closed-session Z now prints "Timbre", "Total à payer" and the frozen VAT/FODEC rows. | `escpos.test.ts` |
| D9 | Medium | The 3 % honoraires rate of Code art. 52-I-a was rejected by the API and the DB CHECK; the UI labels said 5 % = honoraires, 15 % = professions libérales and 1 % = IS 15 %. | 3 % added to the API, schema, migration and UI; labels corrected to 1 % = IS 20 %, 5 % = hotels/artists, 15 % = non-residents/real-estate gains. | `withholdingRateMigration.test.ts`, `WithholdingView.test.tsx` |
| D10 | Low | The backoffice Z reprint did not receive the payments/tax summary. | Closed-session detail returns `payments` and `tax_summary`; `SessionsTab` passes them to the printer. | register tests |
| D11 | High | The 1.000 DT timbre was applied to every sale, including the POS ticket; the Code taxes **factures** (art. 117-I-6°), while a large-surface ticket is 0.100 DT (art. 117-I-10°). | `sales.document_type` (TICKET/FACTURE); the 1.000 / 1.5 / 2 DT scale applies only to FACTURE; `large_surface_ticket_timbre` adds 0.100 DT to a TICKET; an invoice request for a TICKET sale is rejected while a facture mode is on. | `saleFodecTimbre.test.ts` |
| D12 | High | An export sale would still receive the timbre. | `sales.is_export` bypasses the timbre; an export sale must use a 0 % VAT profile; the A4 invoice prints the export mention. | `saleFodecTimbre.test.ts` |
| D13 | High | No 25 % VAT retention for public entities (Code TVA art. 19 bis). | `sales.vat_retention_paid` is a non-cash tender: 25 % of the VAT on a public-entity sale ≥ 1.000 DT TTC; the customer pays the net; the invoice/Z/VAT draft show the retention; a full refund reverses it; a per-sale `NONE` override covers the legal exclusions. | `saleVatRetention.test.ts`, `payments.test.ts` |

## 4. Open items — do not present these as compliant

1. **25 % VAT retention (Code TVA art. 19 bis) — implemented; exclusions open.**
   A public-entity sale ≥ 1.000 DT TTC withholds 25 % of the VAT as a non-cash
   tender; the customer pays the net, and a full refund reverses the retention.
   The accountant must confirm which public entities the shop serves and the
   legal exclusions (telephone/water/electricity/gas subscriptions, leasing,
   etc.); the cashier can set the per-sale override to `NONE`.
2. **Timbre document type — implemented; large-surface definition open.** The
   1.000 DT duty is per **facture** (P2 art. 117-I-6°); a large-surface
   **ticket** is 0.100 DT (art. 117-I-10°), and the 1.5/2 DT LF 2026 scale is
   for **factures**. The POS selects TICKET or FACTURE at checkout; the A4
   invoice of a TICKET sale is refused while a facture timbre mode is on. The
   owner must confirm the legal large-surface criteria before enabling either
   mode.
3. **Export exemption — implemented; evidence open.** `is_export` bypasses the
   timbre and requires a 0 % VAT profile; the invoice prints the export mention.
   The customs/export evidence and the 0 % profile assignment remain the
   accountant's.
4. **Daily global invoice — parked by the owner; not optional in law for a
   retailer.** P1 art. 18-II requires a daily global invoice for sales to
   unnamed customers. If every sale is to a named customer/B2B, it is N/A; if
   the POS sells anonymously, the legal obligation remains and the feature is
   still to be designed.

5. **FODEC on services / quick-add lines.** Quick-add lines (delivery, custom
   item) carry no tax profile and fall back to the default SALE profile. If
   that default carries FODEC, a service would be taxed with FODEC, which S3
   says is wrong. Keep the default profile VAT-only and assign FODEC per SKU.
6. **Purchase-linked RS threshold.** `POST /api/withholding/from-purchase/:id`
   rejects a base below 1.000 DT TTC for every purchase. That threshold is the
   RS7 rule (P3 art. 52-I-g); the 3 %/10 % honoraires withholding applies from
   the first dinar. Use the manual certificate for honoraires below 1.000 DT,
   or make the threshold operation-code aware.
7. **Purchase void/return with an issued certificate.** Voiding a purchase or
   returning it does not block or reverse an existing withholding certificate.
   The certificate and its supplier-debt allocation would survive the return.
8. **Late offline sales in a locked month.** The sync path accepts them and
   marks `late_offline`; the VAT return for the original month then includes a
   sale that may already have been declared. The accountant must decide the
   rectificative procedure.
9. **Cash rounding.** The POS accepts millimes; no cash-rounding rule is
   applied. Confirm the coin circulation/business policy before a cash-heavy
   rollout.
10. **E-invoice adapter.** LF 2026 art. 53 extends the obligation to services
    from 2026-01-01, with the forfaitaire 500 DT threshold and the ancillary-
    service exclusions; the TTN/TEIF 1.8.9 transport is not implemented. The
    sanctions cited by S2 are 100–500 DT per invoice, capped at 50.000 DT.
11. **Rate assignment and FODEC product list.** The engine can express
    19/13/7/0 and FODEC, but which SKU carries which rate and whether it is
    FODEC-liable is still the accountant's decision (register B1–B4, C1).
12. **Large-surface / VAT-retention flags.** Register F1/F2/B9 remain OPEN.
13. **Invoice date vs issuance year.** The invoice prints the operation date
    (P1 art. 18-II) while the `FAC-YYYY` sequence uses the issuance year. An
    invoice printed in January for a December sale can show a December date
    with a January-year number. This is an edge case to review, not a rate
    error.
14. **Timbre on a credit note.** The ERP does not reverse the timbre on an
    avoir. That is the conservative reading (the duty was due on the original
    invoice), but a full cancellation should be confirmed by the accountant.
15. **Shop MF.** The shop-level MF is only warned, not blocked. A valid 8- or
    13-character MF and the 20-digit RIB must be entered in Settings →
    Entreprise before any e-invoice or public-client invoice.

## 5. What this verification does and does not establish

**Establishes:** for the implemented flows, the VAT extraction, the FODEC
1 %/HT/VAT-base treatment, the timbre arithmetic, the RS7 rates/threshold, the
ordinary 3/5/10/15 % RS rates, the MF control letter and the 30-character
document guard match the cited texts. The A4 invoice now carries the Code TVA
art. 18-II mentions for a named customer (operation date, customer identity and
address, MF, designation, price HT, VAT rates/amounts); the ticket, avoir and Z
carry the corresponding tax detail; the 25 % VAT retention is a non-cash tender
with refund reversal; the 1.000 DT timbre is facture-only, the 0.100 DT
large-surface ticket is separate, and export is exempt. The regression tests
listed in §3 pass.

**Does not establish:** legal compliance, a filed VAT return, e-invoice
compliance, the daily global invoice, the large-surface legal definition, the
FODEC product list, the non-RS7 TEJ operation-code mapping, or the owner's
policy choices. Those remain OPEN in `tn-2026-legal-register.md` and require a
Tunisian expert-comptable or avocat fiscaliste.

## 6. Verification commands

Run on 2026-11-27:

- `npx tsc -b` — exit 0.
- `npx vitest run server/routes/saleVatRetention.test.ts server/routes/saleFodecTimbre.test.ts server/utils/payments.test.ts server/services/taxService.purchaseFodec.test.ts` — retention, ticket/facture, export, payments and purchase-FODEC cases passed.
- `npx vitest run` (focused batch: sales, suppliers, purchase returns, sync,
  sync parity, register, register hardening, fiscal reports, tax, golden
  fixtures) — 135 passed.
- `npx vitest run src/components/shared/InvoicePrintModal.test.tsx
  src/components/shared/CreditNotePrintModal.test.tsx
  src/services/hardware/escpos.test.ts` — 18 passed.
- `npx vitest run server/db/withholdingRateMigration.test.ts
  server/routes/withholding.test.ts server/routes/tejLifecycle.test.ts` — 21
  passed.
- `npx vitest run` (full suite) — **196 files / 1384 tests passed**, exit 0,
  269.3 s.
- `npm run test:invariants` — **20 seeds × 300 steps, 0 failures**, 43.2 s.
- `npm run build` — exit 0, built in 7.13 s.
- `npm run test:e2e` — **39 passed**, exit 0, 1.7 min.
- `npm run ops:restore-drill` — passed (backup, restore, marker, SKU,
  supplier, integrity).

## 7. What would close the remaining rows

1. The owner/accountant decides the public-entity exposure (25 % VAT
   retention), the ticket-vs-facture policy, the large-surface status and the
   export flag.
2. The accountant signs the FODEC product list, the rate assignment per SKU
   and the non-RS7 withholding table.
3. The daily global invoice and the 25 % VAT retention are implemented and
   tested if the shop needs them.
4. The TTN/TEIF adapter is scheduled if the shop is in the e-invoice scope.
5. The legal register rows are signed by an OECT expert-comptable or a
   Tunisian avocat fiscaliste. The engineering review in this document is not
   that signature.

## 8. Addendum — stock origin and deferred invoice (2026-11-27)

This addendum is engineering verification, not a legal opinion.

- **Stock facturé / stock libre:** each stock move carries `stock_origin`
  (`INVOICE`/`NO_INVOICE`) and updates one pool; the total is the sum. An achat
  avec facture feeds stock facturé, an achat sans facture feeds stock libre with
  no input VAT/FODEC/RS and an internal `RET` return instead of an `AVF`.
- **Vente facturée / vente comptoir:** a vente facturée can only consume stock
  facturé (online only); a vente comptoir consumes stock libre first with a
  per-line facturé toggle. The ticket is outside the VAT return until a deferred
  invoice; the stock-libre part never enters it.
- **Facture différée:** partial per ticket, “Client Passager” allowed, one
  1.000 DT timbre per facture (large-surface scale if configured), 25 % public
  retention when the invoice is ≥ 1.000 DT TTC, frozen price/tax/discount,
  `FAC-YYYY-0001` shared with immediate invoices, audited cancellation without
  renumbering, and an avoir linked to the deferred invoice. The invoice does
  not move stock again.
- **VAT return A:** output VAT at the deferred-invoice date, input VAT only for
  purchases with invoice; tickets and stock libre excluded. The draft remains
  DRAFT and is not a filed return.
- **Open:** the accountant must sign the register rows B12–B16 and F3
  (opening policy, deferred timing, per-partial timbre, retention threshold and
  payment timing, daily global invoice). The TTN/TEIF adapter and mixed-origin
  bundles/production remain parked with explicit guards; this addendum does not
  establish legal compliance.
