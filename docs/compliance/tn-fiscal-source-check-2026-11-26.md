# Tunisian fiscal sources — secondary-source check (2026-11-26)

> **Status: SECONDARY SOURCES ONLY — NOT A LEGAL SIGN-OFF.**
> Both sources are commercial software publishers' blogs, not the JORT, DGI or
> TTN. Nothing here changes a legal-register row from `OPEN`/`PARTIAL` to
> `VERIFIED`, and no tax rate, base or threshold was changed in the code.
> The purpose is to record what two independent practitioners publish, where
> they agree, where they contradict each other, and what that means for this
> ERP.

## Sources read

| Ref | URL | Published | Updated |
|---|---|---|---|
| S1 | https://compta.tn/blog | blog index | — |
| S2 | https://efacturetn.com/fr/blog/categorie/fiscalite | category index | — |
| S1a | https://compta.tn/blog/tva-tunisie-guide-complet-taux-declarations/ | 2026-01-08 | — |
| S1b | https://compta.tn/blog/retenue-a-la-source-tunisie-guide-pratique/ | 2025-12-15 | — |
| S1c | https://compta.tn/blog/loi-de-finances-2026-tunisie-mesures-fiscales/ | 2026-01-15 | — |
| S1d | https://compta.tn/blog/facturation-electronique-tunisie-2026-el-fatoora/ | 2026-01-20 | — |
| S2a | https://efacturetn.com/fr/blog/taux-tva-tunisie-2026 | 2026-06-25 | 2026-11-20 |
| S2b | https://efacturetn.com/fr/blog/timbre-fiscal-fodec-retenue-source-facture-tunisie | 2026-08-11 | 2026-11-20 |
| S2c | https://efacturetn.com/fr/blog/fodec-tunisie-guide-complet | 2026-03-14 | 2026-11-20 |
| S2d | https://efacturetn.com/fr/blog/nouvelles-regles-ttn-facture-electronique-octobre-2026 | 2026-10-13 | 2026-11-20 |

Access date: 2026-11-26.

## A. Facts both sources state consistently

| Topic | Converging statement | S1 | S2 |
|---|---|---|---|
| VAT rates | 19 % standard, 13 % intermediate, 7 % reduced; 0 % for exports (exoneration with right to deduction) | S1a lists 7/13/19 and treats exports as 0 % with deduction | S2a lists 0/7/13/19 explicitly |
| VAT principle | VAT is collected on sales minus deductible VAT on purchases; monthly return | S1a | S2a (monthly return) |
| RS threshold/rates on purchases | ≥ 1,000 DT TTC: 1.5 %, 1 %, 0.5 %, and 0 % for exempt suppliers. S1b states the general purchase regime; S2b states the State/public-enterprise payments regime. | S1b (IS 35/40 → 1.5, IS 20 → 1, IS 10 → 0.5) | S2b (0.5/1/1.5 for public-sector payments) |
| RS base | TTC, not HT | S1b says the purchase withholding is on the TTC | S2b says TTC explicitly |
| E-invoicing | Structured invoice via TTN/El Fatoora, not a PDF; TTN validates and archives | S1d | S2a/S2d |

The RS7 mapping already implemented in this ERP
(`RS7_000001 = 1.5 %`, `RS7_000002 = 1 %`, `RS7_000003 = 0.5 %`,
`RS7_000006 = 0 %`) is corroborated by both S1b and S2b on the rate values.
The operation-code binding itself came from the TEJ portal (legal register
D1/D4), not from these blogs.

## B. Statements supported by only one source (do not treat as settled)

| Topic | Claim | Source | Why it stays provisional |
|---|---|---|---|
| FODEC | 1 % of net HT, industrial goods only, decided line by line | S2b/S2c | S1 has no FODEC article in this set; single publisher. Externally corroborated by law 99-101, decree 2000-634 and Code TVA art. 6 (see D), but the product list still needs the accountant. |
| FODEC/VAT order | VAT base = HT net **+ FODEC**; FODEC is not a service tax | S2b/S2c | Single publisher; externally corroborated by Code TVA art. 6 / DGI note 29/2007 (see D). |
| Timbre | 1.000 DT per invoice, added once at the foot, after TTC; not in VAT or RS base; due on e-invoices | S2b | Single requested source; externally corroborated by Code des droits d'enregistrement et de timbre art. 117-I-6° (see D). Not a flat rule above 50 DT for large surfaces. |
| Timbre exemptions | Exports, intragroup fully-exporting invoices, credit notes | S2b | Single source with "generally" wording; export exemption is in Code art. 118, credit-note treatment needs the accountant |
| VAT filing deadline | Individuals 15th, companies 28th of the following month | S1a | Single source; not checked against the DGI calendar |
| VAT late penalty | 0.75 % per month; 20 % for failure to declare | S1a | Single source |
| Retail VAT threshold | 100,000 DT annual turnover; services/industry from the first dinar | S1a | Single source; regime-dependent |
| LF 2025 reclassification | Many 13 % lines moved to 19 %; domestic electricity 7 %; coffee/tea temporarily 0 % | S1a | Needs the LF 2025 text (law 2025-48 of 2024-12-09 per S1a) and the DGI lists |
| E-invoice sanctions | **100 to 500 DT per paper/non-compliant invoice**, capped at 50,000 DT per control | S1c/S1d say 500 DT flat; Clic2Up/Idaraty state the 100–500 DT range under Code des droits et procédures fiscaux art. 94 / LF 2025 art. 71 | S1's "500 DT" is the ceiling, not the fixed amount; the range is the better reading but the exact text should be checked |
| E-invoice scope | Services from 2026-01-01, with exclusions: ancillary services declared as secondary activity, forfaitaire BIC only above 500 DT of services, transition while the TTN application is pending | S1d says all services/380,000; S2d says in force since January 2026 | S1d is overbroad; use Note commune 2/2026 / KPMG / Exacom / Idaraty before deciding the shop's scope |
| TTN October 2026 rules | MF control letter, full address + city + postal code, invoice number ≤ 30 chars starting alphanumeric, uniqueness per issuer, TND total on FX invoices, public-client RIB, TEIF 1.8.9 | S2d | Single source (TTN publication cited but not linked); operationally testable, legally secondary |
| TTN MF control letter | Weights 7..1, sum mod 23, letter rank in `ABCDEFGHJKLMNPQRSTVWXYZ` | S2d | Single source; the algorithm is concrete and should be verified against the official TTN specification before implementation |

## C. Contradiction resolved by external corroboration

The two requested sources disagree on the ordinary withholding table:

| Payment | S1b (compta.tn) | S2b (efacturetn) |
|---|---|---|
| Honoraires, réel | 15 % | 3 % |
| Honoraires, forfait | not stated | 10 % |
| Commissions / courtages | 15 % | 10 % |
| Loyers | 15 % | 10 % |
| Loyers hôteliers | 15 % | 5 % |
| Dividendes | 10 % | 10 % |
| Intérêts | 20 % | 20 % |
| Jetons de présence | 20 % | 20 % |
| Vacations | not stated | 15 % |
| Artistes | not stated | 5 % |
| Fournisseur sans matricule | not stated | 15 % |
| Plus-value immobilière | not stated | 2.5 % |

**External check (not one of the two requested blogs):** the Code de
l'IRPP et de l'IS (2026 edition, article 52-I) and several independent 2026
practitioner tables agree with **S2b**, not S1b:

- Honoraires: **3 %** for a réel/IS beneficiary, **10 %** for the forfait
  d'assiette; no threshold.
- Commissions, courtages, non-commercial remuneration, rents: **10 %**.
- Hotel rents: **5 %**.
- Purchases of goods/equipment/services ≥ 1,000 DT TTC: **1.5 %** general,
  **1 %** for IS 20 %, **0.5 %** for IS 10 %/two-thirds deduction, **0 %** for
  exempt suppliers.
- Base: **TTC**; the timbre is excluded (note commune 12/2015; TEJ computes on
  HT + TVA).
- Article 52 was not changed by LF 2026 on these rates.

Corroborating 2026 sources read: Iberis
(`finances.iberis.io/fr/blog/retenue-a-la-source-tunisie-2026-taux`), Dhamen
(`dhamen.tn/guides/retenue-a-la-source`, updated 2026-10-30), Chiffre Conseil
(`chiffreconseil.net/blog/retenue-a-la-source-tunisie/`, 2026-09-08), Gesty
(`gesty.tn/blog/retenue-a-la-source-tunisie-guide`, updated 2026-10-05), Finco
(`finco.tn/blog/retenue-a-la-source-tunisie-2026`), Factipro
(`factipro.com/declaration-tej-retenue-source/`, 2026-11-19) and Clic2Up
(`clic2up.com/outils/calculateur-retenue-source/`). They disagree with S1b's
15 % line.

**Conclusion:** S1b's 15 % honoraires/commissions/loyers table is the outlier
and should not be used. S2b's 3 %/10 % table is corroborated by the Code and
multiple independent tables. This is still **not a legal sign-off**: the
register keeps D1 `PARTIAL` (RS7 only) and the other families `OPEN` until the
accountant signs the table and the TEJ operation codes are mapped.

## D. External corroboration of the other key points

| Point | Corroborating text / source | What it confirms |
|---|---|---|
| VAT rates | Code de la TVA 2026, art. 7 (19/13/7); export 0 % | S1a/S2a |
| Standard timbre | Code des droits d'enregistrement et de timbre, art. 117-I-6°: 1.000 DT per invoice; art. 118: export exemption | S2b |
| Large-surface timbre | Loi n° 2025-17 du 2025-12-12 (LF 2026), JORT n° 148, art. 20: 1.5 DT for 50–100 DT, 2 DT above 100 DT; replaces the 1.000 DT for those invoices, which stays due under 50 DT | S1c, and corrects the impression that 1.000 DT always applies |
| FODEC | Law 99-101 of 1999-12-31 (LF 2000), decree 2000-634 list; Code de la TVA art. 6; DGI note 29/2007; TEIF code I-162 | S2b/S2c: 1 % HT net, VAT base = HT + FODEC, listed industrial products, not pure services/resellers |
| E-invoice legal basis | LF 2026 art. 53 (JORT n° 148) extends the obligation to services from 2026-01-01; Note commune 2/2026 and KPMG circular detail the scope | S1d/S2d: services are in scope, but with exclusions/transition |
| E-invoice sanctions | Code des droits et procédures fiscaux art. 94 / LF 2025 art. 71: **100 to 500 DT per invoice**, cap 50,000 DT; Clic2Up and Idaraty state the range, not a flat 500 | S1c/S1d's "500 DT" is the **ceiling**, not the fixed amount |
| RS7 rates | Code de l'IRPP et de l'IS art. 52-I-g; TEJ form/codes; Factipro's code table | 1.5/1/0.5 %, 1,000 DT TTC threshold; RS7_000001/2/3 mapping |
| TTN October 2026 controls | Only S2d in this set; TTN publication not linked | Still single-source, verify against TTN before encoding |

### E-invoice scope caveat (important)

S1d says the obligation covers **all services, regardless of regime or size**.
The official/administrative sources are narrower:

- services from 2026-01-01, including liberal professions and services
  ancillary to goods sales (transport, installation, maintenance) when they
  are part of the taxable activity;
- forfaitaire BIC taxpayers are concerned only when the value of services
  exceeds **500 DT** (Exacom summary of the LF 2026);
- services linked to the main goods activity may be outside the e-invoice
  system unless declared as a secondary activity (Idaraty / Note commune
  2/2026);
- taxpayers with a pending TTN membership application may keep paper invoices
  during the transition (Idaraty / KPMG circular).

So S1d's "380,000 professionals / everyone" is an overstatement. The exact
scope for this shop must be confirmed by the owner/accountant.

### Primary references used for the external check

| Ref | Text | URL |
|---|---|---|
| JORT | Loi n° 2025-17 du 2025-12-12 (LF 2026), JORT n° 148, art. 20 (large-surface timbre) and art. 53 (e-invoice services) | https://jort.tn/view/journal-officiel/fr/2025/148/loi-2025-17/ |
| Code IRPP/IS | Code de l'IRPP et de l'IS, 2026 edition, art. 52 (withholding rates/base) | https://jibaya.tn/wp-content/uploads/2026/03/Code_IRPP_IS_2026_fr.pdf (documentation mirror) |
| Code TVA | Code de la TVA, 2026 edition, art. 6 (VAT base includes FODEC) and art. 7 (rates) | https://jibaya.tn/wp-content/uploads/2026/05/Code-TVA-2026.pdf (documentation mirror) |
| Code timbre | Code des droits d'enregistrement et de timbre, 2025 edition, art. 117-I-6° (1.000 DT) and art. 118 (exemptions) | https://jibaya.tn/wp-content/uploads/2025/04/Code-des-Droits-dEnregistrement-et-de-Timbre-2025.pdf (documentation mirror) |
| Note commune 2/2026 | Scope of the e-invoice extension to services | Summarised by KPMG: https://kpmg.com/tn/fr/insights/circulaires-fiscales/extension-champ-application-facture-electronique.html and Idaraty: https://www.idaraty.tn/public/fr/procedures/utilisation-de-la-facture-electronique |
| FODEC list | Law 99-101 (LF 2000), decree 2000-634 list, DGI note 29/2007 | Summarised by Gesty: https://gesty.tn/blog/fodec-tunisie-calcul-facture |
| One-page invoice summary | TVA/timbre/RS figures with text references | https://clic2up.com/fiscalite-facture-tunisie/ |
| RS tables | Code art. 52 rates and TEJ codes | https://gesty.tn/blog/retenue-a-la-source-tunisie-guide and https://factipro.com/declaration-tej-retenue-source/ |

These are still secondary/mirror references; the legal register requires the
accountant/lawyer to sign against the JORT texts.

## E. Implemented slice and remaining impact (2026-11-26)

| Register row | Source finding | Implemented behaviour | Remaining gap / action |
|---|---|---|---|
| C1 FODEC | 1 % line-level, VAT base includes FODEC | Sale profiles may now carry one VAT + one FODEC (or FODEC alone). The sale line extracts HT = TTC / ((1+FODEC%)×(1+VAT%)), FODEC on HT, VAT on HT+FODEC; `sales.fodec_amount`, `sale_items.fodec_amount/tva_amount`, refund `refunded_fodec` and avoir `fodec_amount` are frozen. Existing VAT-only profiles are unchanged. Tests: `server/routes/saleFodecTimbre.test.ts`, `sales.test.ts` FODEC case. | Which SKUs are FODEC-liable and at what rate is still the accountant's product-list decision; the default catalogue remains FODEC-free. |
| C3 Timbre | 1.000 DT per invoice after TTC, not in any base; due on e-invoices; large-surface LF 2026: 1.5 DT for 50–100 DT, 2 DT above 100 DT | `sale_timbre_mode` (`NONE`/`STANDARD`/`LARGE_SURFACE`, default `NONE`) computes the document timbre after TTC, stores `sales.timbre_amount`, validates tenders against `total_ttc + timbre`, prints it separately, and never includes it in VAT/RS or refunds. Tests: `saleFodecTimbre.test.ts`, `efacturePrereqs.test.ts`. | Default is off until the owner/accountant confirms invoice scope and the large-surface definition. Do not confuse the electronic signature/stamp with the 1.000 DT tax duty. |
| B2/B3 | 13 % and 7 % exist but their scope is narrow and LF 2025 moved lines to 19 % | Rates remain configurable per tax profile; no product legal classification | The rate mechanism is fine; the **assignment** of a rate to a SKU remains an accountant decision |
| B4 | 0 % export with right to deduction | 0 % profile can be created with no component | Distinguish 0 % export from out-of-scope; legal mentions/evidence still open |
| D2 RS base | TTC, timbre excluded (Code art. 52; note commune 12/2015; TEJ uses HT + TVA) | Certificate base = `purchases.total_amount − timbre` | Consistent with the source and the Code; still needs sign-off |
| D1 RS7 | 1.5/1/0.5/0 % on ≥ 1,000 DT TTC (Code art. 52-I-g) | Implemented and portal-checked | Corroborated; non-RS7 families: S2b's 3 %/10 % table is corroborated by the Code and independent 2026 tables, S1b's 15 % is an outlier; still needs accountant sign-off and TEJ code mapping |
| E8 E-invoicing | TTN/El Fatoora, TEIF, structured data; services from 2026-01-01 with exclusions and transition; sanctions 100–500 DT/invoice capped at 50,000 DT | Still no TTN/TEIF adapter; the prerequisites below are implemented | Not e-invoice compliant. The legal archive is a reproducibility bundle, not a TTN filing. Confirm the shop's exact scope (services, forfaitaire 500 DT, ancillary services, pending TTN application) |
| A2 MF | 8 chars (7 digits + control letter) or 13 chars; TTN checks the control letter | `computeMfControlKey` implements weights 7..1 / mod 23 / the no-I-O-U alphabet. Customer and supplier writes reject a structured-looking MF with the wrong letter; the company form warns; the shop `tax_id` remains settable because historical fixtures/legacy values exist. Tests: `tunisianMf.test.ts`, `efacturePrereqs.test.ts`. | The shop-level MF is only warned, not blocked, until the owner enters a valid value; the TTN adapter must enforce it before submission. |
| E2 Invoice mentions | Full address, city, postal code, country; client ID type; public-client RIB; invoice number ≤ 30 chars | Added `shop_city/postal_code/country/rib`, customer `city/postal_code/country/public_entity`, sale/avoir address snapshots and UI fields. `shared/documentNumber.ts` validates all `FAC/BL/AV/AVF/REC` numbers (≤ 30, alphanumeric start, hyphen/underscore only); receipt device ids are capped at 10 chars. Tests: `documentNumber.test.ts`, `efacturePrereqs.test.ts`. | Client ID type and the TTN public-client RIB submission are still part of the parked adapter; the fields are stored but not sent anywhere. |
| G5 Currency | FX invoices must still show a TND total | TND only; no FX sales | No action unless FX is enabled |

## F. What was changed

- **Code**: MF control-letter computation/validation; structured shop and
  customer address + RIB + public-entity fields; sale/avoir address snapshots;
  document-number validator; sale-side FODEC and timbre engine (timbre default
  off); refund/avoir FODEC reversal; VAT/Z FODEC reporting; POS/checkout/print
  display.
- **Tests**: `server/utils/tunisianMf.test.ts`,
  `server/utils/documentNumber.test.ts`, `server/routes/efacturePrereqs.test.ts`,
  `server/routes/saleFodecTimbre.test.ts`, plus the updated sales/refund/
  settings/customer suites.
- **Docs**: this source check, the legal register engineering sign-off and
  verification-log line.
- **No legal rate was changed**: the 19/13/7/0 VAT defaults, the RS7 rates and
  the standard timbre remain the same data; FODEC/timbre are opt-in mechanisms.
- The legal register still requires the expert-comptable/avocat signatures;
  the engineering signature is explicitly not a legal opinion.

## G. What would close the remaining rows

1. Obtain the JORT texts: LF 2025, LF 2026 (article 53 e-invoicing, article 69
   amnesty, large-surface timbre), the FODEC decree/list, and the TTN/TEIF
   1.8.9 specification.
2. Have the accountant complete the existing questionnaire, especially the
   FODEC product list, timbre scope (standard vs large-surface), and the
   non-RS7 withholding table.
3. Only then enable the timbre mode for the shop and build the TTN/TEIF
   adapter; the data model, snapshots and numbering guard are ready.
