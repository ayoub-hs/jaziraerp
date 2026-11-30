# Questionnaire fiscal — validation expert-comptable

**Version imprimable A4 (1 page) :** `docs/compliance/accountant-questionnaire-1page.html`

**Installation / société :** ______________________________  
**Matricule fiscal :** ______________________________  
**Date :** ____ / ____ / ________  
**Rempli par :** ______________________________

> **Scope:** one questionnaire per installation. An installation is **one
> legal entity** (one MF, one VAT/withholding regime). The `business_preset`
> and enabled modules configure that business’s operational parameters; they
> do not create a second legal entity or a second tax profile. Complete the
> legal/tax answers for this installation only, and attach the relevant module
> parameter sheets.

> **Revised 2026-11-30:** the provisional choices now match the implemented
> mechanisms (FODEC/timbre and the RS rate families). No value is `VERIFIED`;
> the signature block at the end is still empty.

> This form validates the **tax policy** used by the ERP. It is not a code audit.
> Answer every line; write **N/A** where the business is not concerned.
> A rate entered in the software stays `DRAFT` until this form is signed.
> If a list is long (products, suppliers), tick “liste jointe” and attach it.
> Cite the finance-law article, decree or official note for every rate/threshold.

---

## 1. Business profile, entity and regime

| Question | Answer |
| --- | --- |
| Business preset | ☐ STORE ☐ BOOKSHOP ☐ MANUFACTURING ☐ RESELLER ☐ ALL ☐ Custom |
| Enabled modules | ☐ manufacturing ☐ bookshop ☐ reseller ☐ commercial_paper ☐ management_reporting ☐ tej_withholding ☐ online_ordering |
| Taxpayer category | ☐ PM (personne morale)　☐ PP (personne physique patentée) |
| Resident in Tunisia | ☐ Yes　☐ No |
| Activity label/code used on tax documents (this installation) | ________________________________________ |
| Fiscal year starts | ☐ 1 January　☐ Other: ____ / ____ |
| VAT regime | ☐ Réel　☐ Forfaitaire　☐ Exportateur　☐ Exonéré　☐ Partial exemption |
| VAT / withholding filing frequency | ☐ Monthly　☐ Quarterly　☐ Other: ____________ |
| Withholding agent (`agent de retenue`) | ☐ Yes　☐ No |
| Large-surface criteria met | ☐ Yes　☐ No　☐ N/A — consequence: ______________________ |
| Imports in scope | ☐ Yes　☐ No |
| Foreign-currency sales/purchases | ☐ No (TND only)　☐ Yes — details: ______________________ |
| Matricule fiscal format | ☐ `7 digits + uppercase letter`　☐ Branch/suffix rule: ______________ |

**Legal references / notes :**

---

## 2. VAT (TVA)

### 2.1 Rate matrix

Tick the rates used and attach the product/service list if needed.

| Rate | Used? | Products / services concerned | Legal reference |
| --- | --- | --- | --- |
| 19% | ☐ | | |
| 13% | ☐ | | |
| 7% | ☐ | | |
| 0% / export | ☐ | | |
| Exempt | ☐ | | |
| Out of scope | ☐ | | |

☐ Product/service list attached (name → rate → reference).

### 2.2 Pricing, rounding and discounts

| Question | Answer |
| --- | --- |
| Retail prices | ☐ TTC　☐ HT |
| Wholesale / B2B prices | ☐ TTC　☐ HT　☐ Same as retail |
| VAT rounding | ☐ Per line　☐ Per document　☐ Other: ______________ |
| Last-millime allocation | ☐ Largest remainder　☐ Last line　☐ Other: ____________ |
| Global discount taxable base | ☐ Discount applied before VAT　☐ After VAT　☐ Other: ________ |
| Line discount taxable base | ☐ Before VAT　☐ After VAT　☐ Same as global |
| VAT retention applicable | ☐ No　☐ Yes — rate: ____%　base: ________　threshold: ________ |
| VAT on services | ☐ Same as goods　☐ Specific mapping attached |

**Legal references / notes :**

---

## 3. Other taxes and levies

| Tax | Applicable? | Goods / documents | Rate or amount | Base | Included in VAT base? | Legal reference |
| --- | --- | --- | --- | --- | --- | --- |
| FODEC | ☐ Yes ☐ No | | | | ☐ Yes ☐ No | |
| Excise / droit de consommation | ☐ Yes ☐ No | | | | ☐ Yes ☐ No | |
| Timbre fiscal | ☐ Yes ☐ No | | | | ☐ Yes ☐ No | |
| Other: ____________ | ☐ Yes ☐ No | | | | ☐ Yes ☐ No | |

| Timbre detail | Answer |
| --- | --- |
| Documents concerned | ☐ Tickets　☐ Factures　☐ Avoirs　☐ Other: ____________ |
| Threshold / exemption | ________________________________________________ |
| E-invoice treatment | ☐ Stamped　☐ Not stamped　☐ Specific rule: ____________ |
| TEJ `TaxeAdditionnelle` code(s) | Code: ________　Taux: ________ |

☐ FODEC/excise list attached (good → rate → base → reference).

---

## 4. Withholding tax and TEJ

### 4.1 Rates, base and threshold

| Operation nature | Rate | Base (HT/TTC/other) | Threshold | Legal reference |
| --- | --- | --- | --- | --- |
| Goods / supplies | ____% | | | |
| Professional fees with VAT | ____% | | | |
| Professional fees without VAT | ____% | | | |
| Rent | ____% | | | |
| Other: ____________ | ____% | | | |

| Question | Answer |
| --- | --- |
| Is the rate list closed? | ☐ Yes　☐ No — additions: ______________________________ |
| Threshold scope | ☐ Per invoice　☐ Per supplier/year　☐ Other: ____________ |
| VAT included in threshold? | ☐ Yes　☐ No |
| Withholding base includes VAT? | ☐ Yes　☐ No　☐ Depends on operation |

### 4.2 TEJ mapping

| Supplier / expense category | TEJ code (`RSx_xxxxxx`) | CNPC | P_Charge | Notes |
| --- | --- | --- | --- | --- |
| | | ☐ 0 ☐ 1 | ☐ 0 ☐ 1 | |
| | | ☐ 0 ☐ 1 | ☐ 0 ☐ 1 | |
| | | ☐ 0 ☐ 1 | ☐ 0 ☐ 1 | |

| Beneficiary identity | Answer |
| --- | --- |
| Local company | ☐ MF　☐ CIN　☐ Other: ____________ |
| Local individual | ☐ CIN　☐ MF　☐ Other: ____________ |
| Foreign individual/company | ☐ Passport　☐ Residence card　☐ Other: ____________ |
| Date of birth required? | ☐ Yes — for: ____________　☐ No |
| Default category | ☐ PP　☐ PM　☐ Per supplier |
| Default residence | ☐ Resident　☐ Non-resident　☐ Per supplier |
| Activity label | ________________________________________________ |
| Email + phone required by TEJ | ☐ We will collect both |

### 4.3 Declaration and correction

| Question | Answer |
| --- | --- |
| Declared period based on | ☐ Payment date　☐ Invoice date　☐ Filing period |
| TEJ month must match | ☐ Payment dates　☐ Invoice dates |
| Rectifying declaration trigger | ________________________________________________ |
| Modification / cancellation method | ________________________________________________ |
| Internal certificate reference accepted | ☐ `CRS-YYYY-NNNN`　☐ Other format: ____________ |
| TEJ obligation confirmed | ☐ Yes　☐ No |

---

## 5. Documents, numbering and reports

| Question | Answer |
| --- | --- |
| Mandatory ticket mentions | ________________________________________________ |
| Mandatory invoice mentions | ________________________________________________ |
| Avoir mandatory when | ________________________________________________ |
| Avoir must reference original invoice | ☐ Yes　☐ No |
| Numbering rule | ☐ Per document/year　☐ Per register　☐ Other: ____________ |
| Gaps/cancellations allowed | ☐ No　☐ Yes — method: ______________________________ |
| Retention period | Tickets: ______　Invoices: ______　TEJ: ______　Audit: ______ |
| VAT return layout | ________________________________________________ |
| Withholding return grouping | ☐ By operation code　☐ Other: ____________ |
| Fiscal-year lock date | ____ / ____　Reopen allowed? ☐ No ☐ Yes — who: ____________ |
| Statutory vs management reports | ________________________________________________ |

---

## 6. Approve or reject the current provisional choices

| # | Choice | Approve | Reject / replace with |
| --- | --- | --- | --- |
| 1 | Draft 19% sale profile as starting default | ☐ | |
| 2 | VAT extracted per line from TTC prices | ☐ | |
| 3 | Global discount allocated pro rata, rounded to the millime | ☐ | |
| 4 | One VAT component per sale line for now | ☐ | |
| 5 | FODEC and timbre are opt-in through tax profiles / `sale_timbre_mode`; no rate or document policy is signed | ☐ | |
| 6 | RS7 `1.5 / 1 / 0.5 / 0` and ordinary `1 / 3 / 5 / 10 / 15` | ☐ | |
| 7 | TEJ threshold `≥ 1,000 DT including VAT` | ☐ | |
| 8 | `CRS-YYYY-NNNN` as internal certificate reference | ☐ | |

---

## 7. Sign-off

**I have reviewed the items above and confirm the values, bases, rates and references stated in this questionnaire.**

| | |
| --- | --- |
| Name | ________________________________________________ |
| Firm / registration | ________________________________________________ |
| Role | ☐ Expert-comptable　☐ Avocat fiscaliste　☐ Other: ____________ |
| Date | ____ / ____ / ________ |
| Signature / stamp | |
| Scope limitations | ________________________________________________ |

> Attachments: ☐ product/rate list　☐ FODEC/excise list　☐ supplier/operation-code list　☐ other: __________
>
> Record the signed result in `docs/compliance/tn-2026-legal-register.md` (verification log + affected rows).
