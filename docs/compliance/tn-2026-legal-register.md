# Tunisian tax & compliance — legal verification register

> **Status:** OPEN — no item is verified until the named signatory initials it.
> **Opened:** 2026-11-18
> **Last engineering reverification:** 2026-11-30 (`d84eb6e`) — code facts
> updated, no legal status promoted.
> **Scope:** one legal entity per installation, Tunisia only, TND only.
> **Business profile:** `business_preset` (STORE / BOOKSHOP / MANUFACTURING /
> RESELLER / ALL) and the enabled modules configure this installation’s
> operational parameters. They do **not** create a second legal entity, MF or
> tax regime.
>
> This register is the gate for Phase B. Code may implement the *mechanism* for a
> rule before it is verified, but no official document, filing file or customer-
> facing tax statement may be treated as compliant, nor may a legal rate be
> presented as final, until the corresponding row is signed.

## How to use this register

1. Every legal value used by the ERP has a row here.
2. A row is **VERIFIED** only when an accountant or tax lawyer has signed the
   `Sign-off` block with a name, date and source reference.
3. The printable accountant form is
   `docs/compliance/accountant-questionnaire.md` (detailed) and
   `docs/compliance/accountant-questionnaire-1page.html` (A4 one-page decision
   sheet). Have it completed and signed, then copy the answers into the rows
   below and the verification log.
4. If a row is `UNVERIFIED` or `DISPUTED`, the app must:
   - label the value as provisional where an admin can see it;
   - keep the value configurable, never hard-coded in a calculation;
   - refuse to generate an official filing artefact that depends on it, or
     watermark the artefact `BROUILLON — À VALIDER`.
4. A change in law creates a new row or a new dated revision; old rows are not
   deleted because historical documents must remain reproducible.

## Sign-off block

| Role | Name | Firm / registration | Date | Signature / reference |
| --- | --- | --- | --- | --- |
| Expert-comptable | _pending_ | | | |
| Avocat fiscaliste | _pending_ | | | |
| Owner (business) | _pending_ | | | |
| Engineering compliance reviewer (not a legal sign-off) | OpenCode AI agent | Software engineering review against the cited JORT/Code/TTN sources | 2026-11-26 | `docs/compliance/tn-fiscal-source-check-2026-11-26.md` + tests listed there |

> **Scope of the engineering signature:** it confirms that the code implements
> the mechanisms and source-checked rules described in this register, and that
> the cited tests pass. It does **not** make the entity legally compliant, does
> not verify rates for a particular business, and does not replace the
> expert-comptable or avocat fiscaliste. Their rows remain pending.

## Pinned external specifications

| Ref | Artefact | Version / date | Source | SHA-256 |
| --- | --- | --- | --- | --- |
| S1 | TEJ declaration XSD set (`TEJDeclarationRS_v1.0.xsd`, `TEJISOPaysDevises.xsd`, `TEJRSCodesOperations_v1.0.xsd`) | September 2026 archive, schema `1.0` | `https://jibaya.tn/wp-content/uploads/2026/09/plateforme-TEJ-shemas-xsd.zip` (published by JIBAYA / DGI documentation) | zip `8df3544dfb331b258a24c8e5e74694de753e06ba9a6d152c52e31b8f23873461` |
| S2 | TEJ declaration schema file | `1.0` | `docs/compliance/tej-2026-09/TEJDeclarationRS_v1.0.xsd` | `cab627ee31e2ffbb75fa36414f8639550790376817af0eca5f52087ddddbfb5f` |
| S3 | TEJ operation-code list | `1.0` | `docs/compliance/tej-2026-09/TEJRSCodesOperations_v1.0.xsd` | `32e85cc1b7d80a49e1d5f7db7832c93a07bcaf773e743ea0067bbf1182d24803` |
| S4 | ISO country/currency code list | as shipped with S1 | `docs/compliance/tej-2026-09/TEJISOPaysDevises.xsd` | `7ea55379c680f3ccb58560049ca13c4aca52a563f241ef3478ec6c97020df407` |

**Open question S1-Q:** confirm with the DGI/TEJ portal that the September 2026
archive is the version currently accepted for filing, and record the official
download URL in this table. JIBAYA is a documentation mirror, not the tax
administration.

**Known archive defect:** `TEJISOPaysDevises.xsd` contains a duplicated
`</xs:enumeration>` tag after the `IDR` entry, so the raw archive is not
well-formed. Files are kept verbatim; validation tests patch a temporary copy.
Confirm with the publisher/DGI and re-pin if a corrected archive is issued.

## Register

Legend: `OPEN` = no decision; `DRAFT` = implemented as a configurable default,
needs sign-off; `VERIFIED` = signed; `DISPUTED` = conflicting sources;
`N/A` = confirmed not applicable to this install.

### A. Entity, registration and filing identity

| ID | Item | Current code / assumption | Question to settle | Status | Blocks |
| --- | --- | --- | --- | --- | --- |
| A1 | Legal name, address, phone, email | `shop_name`, `shop_address`, `shop_city`, `shop_postal_code`, `shop_country`, `shop_phone`, `email`, `legal_form` in `settings`; legal mentions are admin settings and default blank | Which exact legal mentions must appear on tickets, invoices and TEJ files? | OPEN | Documents, TEJ |
| A2 | Matricule fiscal (MF) | Shop `tax_id` is warned in settings, but FAC issuance is blocked unless the derived status is `VALID`; customer/supplier MF is parsed and control-letter validated by `shared/tunisianMf.ts` | Is the required format always `7 digits + uppercase letter` (XSD `TypeMatriculeFiscal`), and what about branches/suffixes? | OPEN | TEJ, invoices |
| A3 | Taxpayer category | `taxpayer_category` setting (PM/PP) | Is the entity `PM` (personne morale) or `PP` (personne physique patentée)? TEJ requires one. | OPEN | TEJ |
| A4 | Residence | `tax_residence` setting; supplier TEJ defaults also carry a residence flag; TEJ defaults `Resident=1` | Confirm Tunisian residence for the entity and the default for local counterparties. | OPEN | TEJ |
| A5 | Activity code / label | `activity` setting; supplier `beneficiary_activity` | Which activity label is expected in TEJ beneficiary/declarant data? | OPEN | TEJ |
| A6 | Fiscal year start | `fiscal_year_start_month` setting; year close locks 12 months from that month | Confirm fiscal year (likely 1 January) and whether a change is allowed mid-install. | OPEN | Reports, TEJ |
| A7 | VAT regime | `vat_regime` setting; default SALE profile seeded at 19 % (DRAFT), other rates configurable per SKU | Is the entity réel, forfaitaire, exportateur, exonéré, or partially exempt? Which regime applies per activity? | OPEN | Sales tax, reports |
| A8 | Filing frequency | absent; `withholding_agent` flag exists | Monthly or quarterly VAT/withholding filings? Does it vary by regime? | OPEN | Reports, TEJ |

### B. VAT (TVA)

| ID | Item | Current code / assumption | Question to settle | Status | Blocks |
| --- | --- | --- | --- | --- | --- |
| B1 | Standard rate | Default SALE profile 19 % (configurable component/profile); no hard-coded rate in the sale engine | Confirm 19% remains the standard rate for the install's goods/services in 2026. | OPEN | Sales, receipts, reports |
| B2 | Intermediate rate | Configurable via a tax profile; 13 % is not seeded | Which products/services use 13%? | OPEN | Catalogue, sales |
| B3 | Reduced rate | Configurable via a tax profile; 7 % is not seeded | Which products/services use 7%? | OPEN | Catalogue, sales |
| B4 | Zero-rated / exempt / outside scope | A 0 % profile can be created; `sales.is_export` requires a 0 % profile and exempts the timbre; exemption/out-of-scope codes and evidence are not fully modelled | Distinguish exports, exemptions and out-of-scope items; which mentions and evidence are required? | OPEN | Catalogue, documents |
| B5 | Rate assignment per SKU | Per-SKU `tax_profile_id`, else the default SALE profile | Should the rate live on the SKU, the family, a tax profile, or the category? Who may change it? | OPEN | Catalogue |
| B6 | Price convention | retail/wholesale prices are TTC; tax is extracted from the total | Confirm all customer prices are TTC and whether any B2B price is HT. | OPEN | Sales, invoices |
| B7 | Rounding | `round3` to millimes, tax extracted from TTC | Confirm per-line vs per-document rounding and the treatment of a global discount. | OPEN | Sales, reports |
| B8 | VAT on discounts | global discount reduces TTC after line totals | Confirm the taxable base when a global or line discount is applied. | OPEN | Sales |
| B9 | VAT retention | Implemented: a sale to a `public_entity` customer at ≥ 1,000 DT TTC withholds 25 % of the VAT as a non-cash tender (`sales.vat_retention_paid`); the customer pays the net. A per-sale `NONE` override covers the legal exclusions (telephone/water/electricity/gas, leasing…). The invoice/avoir and the VAT draft report the retention separately; the full VAT remains declared. | Confirm the exclusions for this business and whether every public entity must be flagged; accountant sign-off. | DRAFT | Sales, reports |
| B10 | VAT on imports | not modelled | Which imports create VAT, FODEC and excise, and at which customs value? | OPEN | Purchases |
| B11 | VAT on services | `is_service` exists; the rate comes from the assigned profile (default 19 %); service classification is not enforced | Which services are 19/13/7/exempt? | OPEN | Catalogue |
| B12 | Achats avec facture / achats sans facture | `purchases.has_invoice` (1 = supplier invoice, input VAT/FODEC/RS/AVF; 0 = full price is cost, stock libre, no input VAT/RS/AVF). The VAT draft includes only `has_invoice=1` purchases and `is_fiscal=1` returns. | Confirm that a purchase without a supplier invoice is a cost (no input VAT) and that its internal return/void adjusts stock and supplier payable without a fiscal credit note. | DRAFT | Purchases, VAT return |
| B13 | Stock facturé / stock libre — traçabilité | `stock_origin_levels` splits quantity and value per SKU/location/lot; every `stock_moves` row carries `stock_origin`; total `stock_levels` remains the sum. Opening stock can be entered once per pool. No “déclaré / non déclaré” label is used. | Confirm the traceability/audit expectation and the optional opening-count policy before enabling. | DRAFT | Stock, sales, reports |
| B14 | Ventes facturées — stock facturé only | `sales.document_type='FACTURE'` consumes only the `INVOICE` pool and is refused with `STOCK_FACTURE_INSUFFICIENT`; it is online-only (`FACTURE_ONLINE_ONLY` on sync). Immediate A4 invoice. | Confirm that a facture may never be backed by stock libre and that online-only is acceptable for the counter. | DRAFT | Sales, invoices, VAT return |
| B15 | Ventes comptoir — TVA différée / hors facturation (modèle A) | `sales.document_type='TICKET'` splits each line into `invoice_qty` (stock facturé, “à facturer”) and `libre_qty` (“hors facturation”). Default priority is stock libre; per-line toggle to stock facturé. The ticket is outside the VAT return until a deferred invoice is issued; stock libre never enters it. | Confirm model A (VAT at deferred-invoice date, not at ticket date), the stock-libre/stock-facturé split, and the ticket wording. | DRAFT | Sales, VAT return, reports |
| B16 | Facture différée — partielle, timbre, retenue | `fiscal_invoices`/`items`/`sources` share `FAC-YYYY-0001` with immediate invoices; partial invoices allowed per ticket; “Client Passager” allowed; 1.000 DT timbre per facture (large-surface scale if configured); 25 % public-entity retention when the invoice is ≥ 1.000 DT TTC; cancellation is audited and never renumbered; an avoir links to the deferred invoice. | Confirm partial/global policy, the 1 DT timbre per partial invoice, the retention threshold/payment timing, and how an avoir/cancellation reverses the deferred invoice. | DRAFT | Invoices, VAT return, archive |

### C. Other taxes and levies

| ID | Item | Current code / assumption | Question to settle | Status | Blocks |
| --- | --- | --- | --- | --- | --- |
| C1 | FODEC | A SALE profile may carry one VAT + one FODEC (1 %, `LINE_NET`, price included); VAT base = HT + FODEC; per-SKU assignment; no product list seeded | Exact list of goods subject to FODEC, rate(s), base, and interaction with VAT. | DRAFT | Catalogue, purchases, sales |
| C2 | Excise (droit de consommation) | absent | Exact list, rates, base, and whether it is included in the VAT base. | OPEN | Catalogue, purchases, sales |
| C3 | Timbre fiscal | `sale_timbre_mode` applies to **factures** (STANDARD 1.000 DT; LARGE_SURFACE 1.5/2 DT); tickets carry no 1.000 DT, and a large-surface ticket can carry 0.100 DT (`large_surface_ticket_timbre`). Export is exempt (`is_export`). A ticket sale cannot be invoiced as a facture while a facture timbre mode is on. | Confirm the large-surface legal definition, the ticket/facture policy, and whether an e-invoice carries the duty. | DRAFT | Invoices, receipts |
| C4 | Other parafiscal taxes | absent | Any contribution specific to the activity (e.g. tourism, telecom, environment)? | OPEN | Catalogue |
| C5 | Tax codes for TEJ `TaxeAdditionnelle` | absent | Which `Code` / `Taux` values does TEJ expect for FODEC, excise and timbre? | OPEN | TEJ |

### D. Withholding tax (retenue à la source) and TEJ

| ID | Item | Current code / assumption | Question to settle | Status | Blocks |
| --- | --- | --- | --- | --- | --- |
| D1 | Rates | RS7 **acquisitions of goods/equipment/services ≥ 1,000 DT TTC** checked in the TEJ form 2026-11-20: `RS7_000001 = 1.5%`, `RS7_000002 = 1%`, `RS7_000003 = 0.5%`, `RS7_000006 = 0%`. Chiffre Conseil's 2026 table maps these to IS 20% → 1%, other IS rates → 1.5%, IS 10%/2/3 → 0.5%, exempt → 0%. `3 / 5 / 10 / 15` apply to the ordinary article 52-I-a/b families; the 3 % honoraires rate is now accepted by the API, schema and UI. | Confirm the other operation families and whether the list is closed. | PARTIAL | Certificates, TEJ |
| D2 | Taxable base | Certificate base = purchase `total_amount − timbre`; amount = base × rate. VAT is included in the TTC base and timbre is excluded. | Is RS computed on HT, on TTC, or on a specific base per operation type? How is VAT treated? | DRAFT | Certificates, TEJ |
| D3 | Threshold | The RS7 ≥ 1,000 DT TTC threshold is enforced for purchase-linked certificates; ordinary 1/3/5/10/15 % withholding has no such threshold. Per-supplier/year scope is not modelled. | Current TEJ codes mention `>= 1,000 D including VAT` for goods/services; confirm the threshold, its scope and whether it is per invoice or per supplier/year. | DRAFT | Certificates, TEJ |
| D4 | Operation code | UI exposes the official code list; RS7 rate mapping checked in the TEJ form | Which `RSx_xxxxxx` code applies to each purchase/supplier category used by this business outside the RS7 family? | PARTIAL | TEJ |
| D5 | CNPC | absent | When is the non-double-taxation convention flag `1`? Which countries and evidence? | OPEN | TEJ |
| D6 | P_Charge | absent | When is "prise en charge" `1`? | OPEN | TEJ |
| D7 | Beneficiary identity | Supplier TEJ defaults and certificate fields: ID type (`MF/CIN/PASSPORT/RESIDENCE/OTHER`), MF parser, birth date, phone/email; local individual rules still open | Which ID type is required for local suppliers (MF, CIN, passport, residence card, other)? Is date of birth required for individuals? | DRAFT | TEJ |
| D8 | Beneficiary category / residence | `beneficiary_category` (PP/PM), resident flag, country, activity, phone and email are stored on the supplier and frozen per certificate; the full 13-character MF derives `M`→PM and `C`/`P`→PP | `PP` vs `PM`, resident vs non-resident, activity label, email and phone (all required by XSD). | DRAFT | TEJ |
| D9 | Declaration period | `operation_date` defaults to `purchases.payment_date` (invoice date when unset) with an explicit override; the monthly ZIP filters `operation_date` | Which month/year is declared: payment date, invoice date, or filing period? TEJ `MoisDepot` must match payment dates. | DRAFT | TEJ |
| D10 | Initial vs rectifying declaration | absent | When must a filing be `ActeDepot=1` (rectificative), and how are modifications/cancellations reported? | OPEN | TEJ |
| D11 | Certificate numbering | An explicit unique reference is accepted (for example the supplier invoice number); otherwise `CRS-YYYY-NNNN` is generated | Is an internal reference acceptable as `Ref_certif_chez_declarant`? Any format/length limit? | DRAFT | TEJ |
| D12 | Filing deadline and penalties | not modelled | Deadline by regime, late-filing penalty, and whether the app must warn before it. | OPEN | TEJ |
| D13 | TEJ obligation | `withholding_agent` flag | Which businesses must use TEJ from 2026, and does the flag correctly capture the obligation? | OPEN | TEJ |
| D14 | Official XML acceptance | SODEMAP `20262803` PM XML accepted by TEJ on 2026-11-20 (user-confirmed, no portal reference captured); SHA-256 `c4b3a2d0…` | Capture the formal portal receipt/reference and confirm the remaining code families. | PARTIAL | TEJ |

#### D-findings from the pinned schema (not legal advice)

The initial builder emitted `CertificatRetenueSource` files that were **not
schema-valid**. That gap has been fixed in code:

1. The builder now emits `DeclarationsRS VersionSchema="1.0"` with `Declarant`,
   `ReferenceDeclaration` and the `AjouterCertificats` /
   `ModifierCertificats` / `AnnulerCertificats` batches; one monthly file is
   produced and validated against the pinned XSD.
2. Amounts are emitted as integer millimes and `DatePayement` as `DD/MM/YYYY`.
3. Beneficiary ID type, `Resident`, activity, phone/email and the declarant MF
   (`7 digits + letter`) are stored and validated; the filename follows
   `[MATRICULEFISCAL]-[EXERCICE]-[MM]-[CODE_ACTE].xml`.
4. The non-RS7 operation-code mapping, the CNPC/P_Charge policy, the
   `TaxeAdditionnelle` code values and the formal portal receipt remain open.
   `AnneeFacturation` is emitted from the certificate period.

**Remaining consequence:** the export is a `BROUILLON` and must not be filed as
compliant until the accountant signs the rates/codes and a formal portal
receipt is captured. Do not "fix" it by guessing operation codes or bases.

### E. Documents, numbering and archiving

| ID | Item | Current code / assumption | Question to settle | Status | Blocks |
| --- | --- | --- | --- | --- | --- |
| E1 | Receipt mentions | Thermal ticket prints the structured shop address, MF, per-rate VAT and timbre; legal wording/mentions are settings | Mandatory mentions on a ticket de caisse (MF, RC, address, date, ticket number, VAT breakdown, cashier). | DRAFT | Receipts |
| E2 | Invoice mentions | A4 invoice prints customer address/MF, per-line HT, per-rate VAT, structured shop address, public-client RIB, retention and timbre; legal wording/company mentions are settings | Mandatory mentions on facture (MF, RC, legal form, capital, bank, payment terms, VAT breakdown). | DRAFT | Invoices |
| E3 | Numbering | Receipts `REC-<device>-YYYYMMDD-NNNN`; invoices `FAC-YYYY-0001` (annual); `BL-YYYYMMDD-XXXX`; refunds `AV-YYYYMMDD-XXXX`; purchase returns `AVF-YYYYMMDD-XXXX` / internal `RET-…`; atomic `document_sequences` | Required sequence per document type, per year, and per register; gaps/cancellations. | OPEN | Documents |
| E4 | Credit note (avoir) | Refunds create a numbered `AV-YYYYMMDD-XXXX` avoir with shop/customer snapshots and frozen VAT/FODEC reversal; cancellation is audited and never renumbers | When is an avoir mandatory; must it reference the original invoice; numbering rules. | OPEN | Refunds, documents |
| E5 | Delivery note (BL) | `BL-YYYYMMDD-XXXX`, 1:1 with sale, atomic sequence | Legal value of a BL without a prior order; signature/mentions. | OPEN | Delivery |
| E6 | Cancellation / correction delay | Admin-only cancellation with reason, actor/timestamp, audit and fiscal-period guard; the number is preserved and an “ANNULÉ” banner is printed; no delay rule | Allowed delay and method to cancel or rectify an invoice/ticket. | OPEN | Documents |
| E7 | Retention | `document_retention_years` / `document_retention_note` settings and a reproducible legal-archive export (manifest + SHA-256); no automatic deletion | Legal retention period for tickets, invoices, TEJ certificates and audit logs. | OPEN | Backups, archiving |
| E8 | E-invoicing (TTN) | Absent; only the data prerequisites (MF, structured address, ≤30-char numbering, frozen tax) are implemented | Is the business in scope, and on what timetable? Which format/platform? | OPEN | Documents |
| E9 | Cash register certification | no certification | Does the install need a certified fiscal cash register (NACEF) in addition to this software? | OPEN | POS |

### F. Large-surface and operational flags

| ID | Item | Current code / assumption | Question to settle | Status | Blocks |
| --- | --- | --- | --- | --- | --- |
| F1 | Large-surface definition | `large_surface` module is operational only | Confirm whether the business meets the legal "grande surface" criteria (surface, turnover, activity). | OPEN | VAT retention, TEJ |
| F2 | Consequence of the flag | The `large_surface` module is UI/operational only; `sale_timbre_mode=LARGE_SURFACE` and `large_surface_ticket_timbre` drive the timbre scale. VAT retention is driven by the `public_entity` customer flag, not by `large_surface`. | Does the flag trigger VAT retention, TEJ scope, or specific mentions? | OPEN | Sales, reports |
| F3 | Daily global invoice | Parked: `POST /api/fiscal-invoices/global` returns `501 GLOBAL_INVOICE_PARKED`; the deferred invoice is per ticket and “Client Passager” is supported. | Confirm whether the shop sells to unnamed customers at retail and therefore needs a daily global invoice (Code TVA art. 18-II); owner/accountant decision. | OPEN | Invoices, VAT return |

### G. Reporting and fiscal year

| ID | Item | Current code / assumption | Question to settle | Status | Blocks |
| --- | --- | --- | --- | --- | --- |
| G1 | VAT return layout | Draft VAT return computed from frozen sale/purchase breakdowns, with per-rate VAT/FODEC and fiscal scope A; not a filed return | Which official return/annex layout and rate breakdown are required? | DRAFT | Reports |
| G2 | Withholding return | Certificate list + monthly `DeclarationsRS` XML snapshot (SHA-256), draft watermark | Which totals and operation-code grouping are required? | DRAFT | Reports, TEJ |
| G3 | Fiscal year close | `fiscal_periods` month locks and year close; 12 months locked from `fiscal_year_start_month`; writes guarded by `ensurePeriodOpen` | When must the year be locked; what may still be posted afterwards? | DRAFT | Reports |
| G4 | Revenue/expense reports | management reporting only | Which figures are statutory vs management, and how are they reconciled? | OPEN | Reports |
| G5 | Currency | TND only; no FX sale/purchase | Confirm no foreign-currency sale/purchase; TEJ `Devise` is optional. | OPEN | TEJ, sales |

## Verification log

| Date | Row | Decision | Source | Verified by |
| --- | --- | --- | --- | --- |
| 2026-11-18 | S1–S4 | Pinned September 2026 TEJ XSD archive and recorded checksums. Mirror source only; official confirmation still open. | JIBAYA download; archive contents inspected | Engineering (not a legal sign-off) |
| 2026-11-18 | D14 | Disabled the legacy TEJ XML endpoints (`TEJ_EXPORT_NOT_COMPLIANT`) because the emitted `CertificatRetenueSource` does not validate against S1. UI now says "en attente". | Pinned XSD inspection | Engineering (safety guard) |
| 2026-11-18 | B1–B9 | Implemented the per-line TTC tax mechanism, pro-rata global-discount allocation, frozen sale/refund breakdowns and rate-grouped receipts. Rates, bases, rounding and mixed-tax policy remain **UNVERIFIED**; this is an engineering implementation, not a tax opinion. | Code + tests | Engineering (provisional) |
| 2026-11-19 | D14 / S1 | Built the official `DeclarationsRS` XML builder for issued certificates and validated a generated file against the pinned XSD (temporary copy with the archive’s duplicate tag removed). Export is labelled **BROUILLON**; TEJ portal acceptance is still untested. | Code + `xmllint` + pinned XSD | Engineering (provisional) |
| 2026-11-19 | D14 / S1.1 | Added `AjouterCertificats` / `ModifierCertificats` / `AnnulerCertificats` batches, immutable declaration snapshots with SHA-256, `GENERATED → FILED → ACCEPTED/REJECTED` lifecycle, audit entries and a `TaxeAdditionnelle` UI. TEJ portal acceptance and legal rates/codes remain unsigned. | Code + lifecycle tests + pinned XSD | Engineering (provisional) |
| 2026-11-19 | D14 / S1.2 | Added TEJ certificate edit/cancel UI. Editing a filed certificate queues a rectificative; cancelling queues `AnnulerCertificats`, including after a correction. TEJ portal acceptance remains untested. | Code + tests + browser smoke | Engineering (provisional) |
| 2026-11-19 | E4 | Every refund now creates a numbered `AV-YYYYMMDD-XXXX` avoir with shop/customer snapshots, original receipt reference and frozen tax reversal. Legal mentions, numbering policy and retention remain unsigned. | Code + refund tests | Engineering (provisional) |
| 2026-11-19 | E1–E3 | Added atomic annual invoice numbering (`FAC-YYYY-0001`) on first print and admin-editable ticket/invoice/BL mentions. Defaults are blank; legal wording, sequences and cancellation rules remain unsigned. | Code + browser smoke | Engineering (provisional) |
| 2026-11-19 | E1–E4 / E6 | Added admin-only invoice, BL and avoir cancellation that preserves the number, stores reason/actor/time, writes an audit entry and prints an “ANNULÉ” banner. Added a reproducible legal archive export (documents, TEJ snapshots, fiscal periods, audit entries, manifest + SHA-256) and retention year/note settings. Cancellation/rectification policy and retention duration remain unsigned; no automatic deletion. | Code + tests + browser smoke | Engineering (provisional) |
| 2026-11-19 | B4.1 | Added purchase returns / internal supplier credit notes (`AVF-YYYYMMDD-XXXX`), proportional stock and input-tax reversal, debt-first settlement, supplier credit balance and return VAT netting. Legal format, supplier acceptance, retention and numbering policy remain unsigned. | Code + tests + browser smoke | Engineering (provisional) |
| 2026-11-19 | B4.2 | Added applying supplier credit FIFO to open debt tickets and a supplier statement reconciling purchases, payments, returns, open debt and credit. Accounting policy for offsets remains unsigned. | Code + tests + browser smoke | Engineering (provisional) |
| 2026-11-19 | G3 / H1 | Completed the dated-write fiscal-lock matrix (production, containers, register open, offline cash/container/stock edits) and added hash-chained audit entries for payments, wallet top-ups, expenses, inventory adjustments, register sessions/movements, production batches, container transactions and commercial-paper lifecycle. Policy/retention questions remain unsigned. | Code + tests | Engineering (provisional) |
| 2026-11-19 | D1 | Goods withholding rate set to **1% current**; **1.5% kept for historical certificates only**. A migration rebuilds the old CHECK constraint. Accountant sign-off and the full rate table remain OPEN. | Code + migration test | Engineering (provisional) |
| 2026-11-19 | D1 / D4 / D7 / S1 | Real TEJ platform XML confirmed working for SATER (`1819647Q`, 2026-11, `RS7_000002`, 1%, beneficiary `0029548J` declared PP). Our generator reproduces it canonically and validates against the pinned XSD, including the exact VAT millime (`561283`) and a custom certificate reference (`39665`). This confirms this specific operation/category/rate, not the whole rate table. | Real portal XML + code + XSD | Engineering (provisional) |
| 2026-11-20 | D7 / D8 | Real SODEMAP invoice `20262803`: the first XML with `PM` was accepted by TEJ, and the full MF `1168830/P/A/M/000` decodes to category `M` = PM. Earlier PP note corrected. File: TTC base `3094.000`, RS `30.940`, operation `RS7_000002`, filename `1819647Q-2026-11-0.xml`. | Real accepted XML + TEJ XSD | Engineering (provisional) |
| 2026-11-20 | D7 / D8 | Added a shared MF parser: full 13-character MF category codes `M`/`C`/`P`/`N`/`E`, with `M` → PM and `C`/`P` → PP; core 8-character MF returns no category. The certificate form auto-fills PP/PM from a full MF and stores the 8-character identifier required by TEJ. | Code + tests | Engineering (provisional) |
| 2026-11-20 | D1 / D4 / D14 | Checked the TEJ certificate form directly: the RS7 family binds rate to code — `RS7_000001 = 1.5%`, `RS7_000002 = 1%`, `RS7_000003 = 0.5%`, `RS7_000006 = 0%`. The app now auto-fills the rate from the selected RS7 code and validates the pair at export. Other RS families/rates remain open. | TEJ portal form + code/tests | Engineering (provisional) |
| 2026-11-20 | D1 / D4 | Confirmed the RS7 mapping is restricted to acquisitions of goods, equipment and services ≥ 1,000 DT TTC; it is not a general withholding table. Cross-checked with Chiffre Conseil's 2026 guide: IS 20% → 1%, other IS rates → 1.5%, IS 10%/2/3 → 0.5%, exempt → 0%. The portal code labels still mention 15%/10% but the rate field is the operative value. | TEJ form + Chiffre Conseil 2026 | Engineering (provisional) |
| 2026-11-20 | B8 / C0 | Engineering C0 complete: live migration, browser smoke, full suite, E2E, preflight and restore drill passed. Real SODEMAP `20262803` PM XML accepted by TEJ (user-confirmed; no formal portal reference captured). Legal sign-off, formal portal receipt, statutory report layouts and the remaining non-gated slices stay open. | Live DB + tests + browser + TEJ acceptance | Engineering (provisional) |
| 2026-11-19 | G1–G4 | Added month locks, year close, write guards and draft VAT/withholding returns computed from frozen breakdowns. Fiscal-year start, report layout, statutory reconciliation and close policy remain unsigned. | Code + tests | Engineering (provisional) |
| 2026-11-26 | B1–B4, C1–C3, D1–D2, E2, E8, A2 | Secondary-source check recorded in `docs/compliance/tn-fiscal-source-check-2026-11-26.md`. The requested sources agree on 19/13/7/0 % VAT, RS7 0.5/1/1.5/0 % on ≥ 1,000 DT TTC, RS base TTC, and TTN e-invoicing. External corroboration (Code IRPP/IS art. 52, Code TVA art. 6/7, Code timbre art. 117, JORT LF 2026 art. 20/53) confirms S2b's 3 %/10 % ordinary withholding table and rejects S1b's 15 % outlier; it also shows S1's "500 DT" e-invoice fine is a ceiling (100–500 DT) and S1's "all services" scope is overbroad. FODEC 1 % (VAT base = HT + FODEC) and the 1.000 DT timbre are externally corroborated; the large-surface timbre is 1.5/2 DT (1.000 DT remains under 50 DT). No register status or code was changed. | compta.tn, efacturetn.com, JORT, Code IRPP/IS/TVA/timbre (URLs and dates in the source-check document) | Engineering (secondary sources, not a legal sign-off) |
| 2026-11-27 | B1–B4, C1, C3, D1–D2, E1–E2, B9, E8, A2 | Full code-level fiscal verification in `docs/compliance/fiscal-verification-2026-11-27.md`. Confirmed against the 2026 Code TVA (art. 6-I, 7, 18-II, 19 bis), Code timbre (art. 117-I-6°/10°, 118-29), Code IRPP/IS (art. 52-I-a/b/g), LF 2026 art. 20-6/53 and the 2026 practitioner corroboration. Fixed: VAT base now includes FODEC in sales/sync/refunds/purchases; purchase VAT no longer depends on component order; FODEC/timbre forced non-recoverable; invoice/avoir/ticket mentions; Z timbre/VAT; 3 % honoraires RS rate and its UI labels. Follow-up implementation (2026-11-27): 25 % VAT retention (art. 19 bis) as a non-cash tender with a per-sale NONE override; the 1.000 DT timbre is facture-only and the 0.100 DT large-surface ticket is separate; export is timbre-exempt. Still OPEN: daily global invoice (owner decision to park), FODEC product list, non-RS7 TEJ coding, e-invoice adapter. No status was promoted to VERIFIED. | Primary texts + tests listed in the verification document | Engineering (not a legal sign-off) |
| 2026-11-27 | B12–B16, F3 | Implemented stock facturé / stock libre origin pools, achats avec/sans facture (internal RET returns), vente facturée stock guard (online-only), vente comptoir split, deferred/partial FAC invoices, deferred timbre/retention, cancellation/avoir linkage, fiscal-scope VAT return (model A), pending/origin reports, legal archive, optional opening stock and offline split. Register rows remain **DRAFT**; the accountant/owner decisions (opening policy, deferred invoice timing, partial timbre, retention threshold/payment timing, global invoice) are not signed. | Code + new tests (`stockOrigin`, `purchaseInvoiceMode`, `purchaseReturnInternal`, `saleComptoirSplit`, `saleFactureStock`, `fiscalInvoice`, `fiscalInvoiceRefund`, `vatReturnDeferred`, `fiscalReportsOrigin`, `fiscalOriginPermissions`, `fiscalOriginLock`, E2E 13) | Engineering (not a legal sign-off) |
| 2026-11-30 | A1–A8, B4, B11, C1, D2–D3, D7–D9, D11, E1, E3–E7, F2, G1–G3 | Engineering reverification at `d84eb6e`. Corrected stale code facts: entity/regime settings now exist; export/0 % profile modelled; TEJ schema gaps (root, batches, millimes, dates, beneficiary fields, declarant MF, filename) are fixed; RS base/threshold/operation date/reference and document numbering/retention settings reflect the code. Statuses updated only to **DRAFT** where a mechanism exists; no row is **VERIFIED**. Full suite **243 files / 1,571 tests**, E2E **61/61**, build with 78 precompressed siblings, 5k browser budgets green. The accountant/avocat/owner signatures remain pending. | Code + tests + docs (no new legal source) | Engineering (not a legal sign-off) |

## Engineering verification — 2026-11-26

This is an **engineering** check of the mechanisms, not a legal opinion. It was
performed against the cited JORT/Code/TTN sources and is reproducible with the
tests below.

| Area | What was verified | Test |
|---|---|---|
| MF control letter | Weights 7..1, sum mod 23, alphabet without I/O/U; customer/supplier writes reject a wrong structured MF | `server/utils/tunisianMf.test.ts`, `server/routes/efacturePrereqs.test.ts` |
| Structured address / RIB | Shop city/postal/country/RIB and customer city/postal/country/public-entity are stored and frozen on the sale/avoir | `server/routes/efacturePrereqs.test.ts` |
| Document numbers | `FAC/BL/AV/AVF/REC` are ≤ 30 chars, start alphanumeric, use only letters/digits/`-`/`_`; device ids capped at 10 | `server/utils/documentNumber.test.ts` |
| Sale-side FODEC | One VAT + one FODEC per line; HT = TTC/((1+FODEC)(1+VAT)); FODEC on HT, VAT on HT+FODEC; frozen on the sale/item/refund/avoir | `server/routes/saleFodecTimbre.test.ts`, `sales.test.ts` |
| Sale-side timbre | `sale_timbre_mode` NONE/STANDARD/LARGE_SURFACE; added after TTC, outside VAT/RS/refunds; tender validated against total due | `server/routes/saleFodecTimbre.test.ts` |
| Reports | VAT return exposes `fodec` separately; Z summary includes FODEC and keeps VAT rates frozen | `reports.test.ts`, `goldenFixtures.test.ts`, `register.hardening.test.ts` |

**Still requires the named expert-comptable / avocat fiscaliste:** the FODEC
product list, the applicable timbre mode (standard vs large-surface), the
non-RS7 withholding table, the shop's e-invoice scope, and the legal wording.
The engineering row above must not be presented as their signature.

## Fiscal verification — 2026-11-27

Full report: `docs/compliance/fiscal-verification-2026-11-27.md`.

**Confirmed against the cited texts:** VAT 19/13/7 (art. 7); FODEC 1 % of HT
with VAT base = HT + FODEC (art. 6-I); timbre 1.000 DT per facture (art.
117-I-6°) and 1.5/2 DT large-surface brackets (LF 2026 art. 20-6); export
invoice timbre exemption (art. 118-29); RS7 1.5/1/0.5/0 % ≥ 1.000 DT TTC (art.
52-I-g); ordinary RS 10/3/5/15 % (art. 52-I-a/b); invoice mentions (art. 18-II);
MF control letter and TVA/category codes; 25 % VAT retention on public entities
(art. 19 bis), implemented as a non-cash tender with the per-sale exclusion
override; the facture/ticket timbre split (1.000 / 1.5-2 / 0.100 DT) and the
export exemption.

**Fixed in code in this session:** the stored VAT base now includes FODEC for
sales, sync, refunds and purchases; purchase VAT is computed after FODEC even
if the profile order is wrong; non-VAT purchase taxes are forced non-
recoverable; the A4 invoice, ticket and avoir now print the customer/shop
address and the per-line/per-rate tax detail; the Z prints the timbre and the
frozen VAT/FODEC breakdown; the 3 % honoraires RS rate and the corrected 1 / 5
/ 15 % labels are in the API, schema, migration and UI; the 25 % VAT retention
is a non-cash tender with refund reversal; the 1.000 DT timbre is facture-only,
the 0.100 DT large-surface ticket is separate, and export is exempt.

**Still OPEN and not to be presented as compliant:** daily global invoice (art.
18-II — parked as an owner decision, legally required for retail sales to
unnamed customers), FODEC product list, quick-add/service FODEC fallback,
purchase-linked RS threshold for 3 %/10 % honoraires, purchase void/return with
an issued certificate, late-offline VAT period, cash rounding and the TTN/TEIF
adapter.

## Implementation guardrails until sign-off

- Tax rates, bases, thresholds, operation codes and document mentions are
  **data**, not constants, and start as `DRAFT`.
- The tax engine must support adding/removing components without a schema
  migration and must preserve historical breakdowns on issued documents.
- Official exports must validate against the pinned XSD and must be blocked or
  watermarked while any required row is unsigned.
- No legal value is copied from this register into a customer document as
  "verified" without the sign-off block above.
