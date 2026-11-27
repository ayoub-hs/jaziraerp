# Legal sign-off packet — 2026-11-26

This packet is ready to hand to a Tunisian **expert-comptable** (OECT) or
**avocat fiscaliste**. It does not replace their signature. The engineering
review is already recorded in `tn-2026-legal-register.md`; this page lists what
still needs a human legal signature and the evidence to review.

## Who can sign

- An expert-comptable registered with the Ordre des Experts-Comptables de
  Tunisie, or
- a Tunisian tax lawyer (avocat fiscaliste).

The owner (business) signs the policy choices in the last section. An AI or
software engineer cannot lawfully fill the expert-comptable/avocat rows.

## What to sign in `tn-2026-legal-register.md`

| Row | Decision needed | Current default |
|---|---|---|
| A1–A8 | Entity identity, MF, taxpayer category, VAT regime, filing frequency | Settings are configurable; shop MF is not blocked, only warned |
| B1–B4 | 19/13/7/0 % assignment per product/service; export vs out-of-scope | 19 % default sale profile; other rates configurable |
| B9 | VAT retention / large-surface status | Not enabled |
| C1 | FODEC product list, rate 1 %, line-level, VAT base = HT + FODEC | Mechanism implemented; no product is FODEC-liable until a profile is assigned |
| C2 | Excise list and base | Not implemented |
| C3 | Timbre scope: standard 1.000 DT vs large-surface 1.5/2 DT; e-invoice treatment | `sale_timbre_mode` default `NONE`; standard/large-surface available |
| C5 | TEJ `TaxeAdditionnelle` codes for FODEC/excise/timbre | Not mapped |
| D1 | Non-RS7 withholding table (3 %/10 %, hotel 5 %, etc.) and TEJ codes | RS7 1.5/1/0.5/0 implemented; other families open |
| D2 | RS base TTC excluding timbre | Implemented as `total_amount − timbre` |
| E2 | Invoice mentions, numbering, client ID type, public-client RIB | Fields and ≤30-char numbering implemented; legal wording open |
| E8 | E-invoice scope and TTN timetable | Adapter parked; prerequisites implemented |
| F2 | Large-surface flag consequences | Module flag only |

## What engineering already verified (tests run 2026-11-26 and 2026-11-27)

- MF control letter: weights 7..1, sum mod 23, alphabet without I/O/U;
  customer/supplier writes reject a wrong structured MF.
- Structured shop/customer address, public-entity flag, shop RIB; sale/avoir
  snapshots.
- Document numbers `FAC/BL/AV/AVF/REC`: ≤30 chars, alphanumeric start,
  hyphen/underscore only (device id ≤10).
- Sale-side FODEC: one VAT + one FODEC per line, TTC extraction, frozen on
  sale/item/refund/avoir.
- Sale-side timbre: standard and large-surface brackets, after TTC, outside
  VAT/RS/refund bases.
- VAT return and Z expose FODEC separately; VAT rates remain frozen per
  document.

Full suite: 196 files / 1384 tests passed. Invariants 20×300. E2E 39 passed.
Build and restore drill green.

## Sources the accountant should confirm against

- JORT, loi n° 2025-17 du 2025-12-12 (LF 2026), art. 20 (large-surface timbre)
  and art. 53 (e-invoice services):
  https://jort.tn/view/journal-officiel/fr/2025/148/loi-2025-17/
- Code de l'IRPP et de l'IS 2026, art. 52 (withholding):
  https://jibaya.tn/wp-content/uploads/2026/03/Code_IRPP_IS_2026_fr.pdf
- Code de la TVA 2026, art. 6/7 (base and rates):
  https://jibaya.tn/wp-content/uploads/2026/05/Code-TVA-2026.pdf
- Code des droits d'enregistrement et de timbre, art. 117-I-6°/118:
  https://jibaya.tn/wp-content/uploads/2025/04/Code-des-Droits-dEnregistrement-et-de-Timbre-2025.pdf
- FODEC: law 99-101 (LF 2000), decree 2000-634 list, DGI note 29/2007.
- TTN/TEIF 1.8.9 and the October 2026 invoice-number rules (request the
  official TTN note; the blog summary is not a legal text).

Full analysis: `docs/compliance/tn-fiscal-source-check-2026-11-26.md`.
Code-level verification of 2026-11-27: `docs/compliance/fiscal-verification-2026-11-27.md`
(the fixed defects and the still-open 25 % VAT retention, daily global invoice,
ticket-vs-facture timbre and e-invoice adapter are listed there).

## Owner-only policy choices

1. Is the business a large surface (LF 2026 art. 20)? If yes, select
   `LARGE_SURFACE`; otherwise `STANDARD` or `NONE`.
2. Which products are FODEC-liable? Assign a SALE profile with FODEC only to
   those SKUs; leave the rest VAT-only.
3. Is the business in the e-invoice service scope (including the forfaitaire
   500 DT threshold and ancillary-service exclusions)? If yes, schedule the
   TTN membership and adapter.
4. Which non-RS7 withholding families apply to the business?

Until the accountant signs, keep `sale_timbre_mode = NONE` unless the owner
explicitly accepts the provisional setting, and do not present any tax figure
as legally verified.
