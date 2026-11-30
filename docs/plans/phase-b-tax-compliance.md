# Phase B — Tunisian tax, documents and reporting

> **Goal:** replace hard-coded Tunisian tax assumptions with a configurable,
> auditable tax engine; produce legally usable documents and TEJ declarations;
> close the fiscal year with reproducible reports.
>
> **Gate:** `docs/compliance/tn-2026-legal-register.md`. No legal value becomes
> final, and no official filing is declared compliant, before sign-off.

## Constraints

- One legal entity per installation; Tunisia; TND only; 3-decimal money.
  `business_preset` and modules configure operational parameters, not a second
  legal entity or tax regime.
- Modules gate operational surfaces, never legal obligations.
- Historical documents must reproduce the tax breakdown that was true when they
  were issued, even after rates or components change.
- Existing data is greenfield-friendly, but a dev database may already contain
  sales; migrations must add columns/tables without rewriting history.
- All admin writes require an ADMIN bearer session; all writes are audited.

## Slices

### B1 — Legal register and pinned TEJ schemas

**Status:** done (docs only).

- `docs/compliance/tn-2026-legal-register.md` — every assumption, open question,
  sign-off block and guardrail.
- `docs/compliance/tej-2026-09/` — pinned XSD set + provenance/checksums.
- Finding at B1: the legacy TEJ XML was not schema-valid and was blocked from
  filing. B5 replaced it with the validated `DeclarationsRS` batch builder; the
  export stays `BROUILLON` until the legal rows are signed and a portal upload
  is accepted.

**Acceptance:** the register lists every hard-coded legal value found in the
repo; the XSDs match the recorded checksums.

### B2 — Business profile and tax configuration

**Status:** implemented (provisional; legal values still `DRAFT`).

- Business profile fields on the install: legal form, taxpayer category,
  residence, activity, email, fiscal-year start, default sale/purchase tax
  profiles.
- `tax_components`: VAT, FODEC, excise, timbre, withholding, VAT retention.
  Each has a kind, percent/fixed calculation, base, price-inclusion flag,
  effective dates, legal reference and `verification_status` (`DRAFT` or
  `VERIFIED`).
- `tax_profiles` + `tax_profile_components`: named bundles assigned to SKUs or
  used as document defaults.
- `skus.tax_profile_id`: nullable; `NULL` means "use the default sale
  profile".
- Admin API + UI. Values start as `DRAFT`; the UI labels them "À vérifier".
- Seed one draft 19% VAT component only to preserve current behaviour. Do not
  seed FODEC/excise/timbre/withholding values; those are entered after sign-off.

**Acceptance:** an admin can create a component/profile, assign a product, and
see the effective profile; cashiers cannot write; audit rows are written; a
missing default falls back to the draft 19% profile and never crashes checkout.

### B3 — Tax calculation engine and sales

**Status:** implemented (provisional; rates/base/rounding still `DRAFT`).

- Shared pure engine in `shared/tax.ts`, used by the server and the POS cart.
- Per-line VAT is extracted from the TTC line after a pro-rata global-discount
  allocation; the result is frozen on `sale_items` and `sales`.
- Receipts print one VAT line per rate from the frozen breakdown.
- Refunds store `refunded_ht`, `refunded_tva` and their own breakdown.
- Checkout supports one VAT + one FODEC per sale profile and the document
  timbre modes; excise and other purchase-side taxes remain outside the sale
  checkout.
- No pre-B3 compatibility: a sale without a frozen breakdown is not printable as
  a compliant receipt and cannot be refunded. Dev databases can be reset; this
  is a greenfield pre-production schema.

**Acceptance:** mixed 19/7 baskets, a 0.100 DT global discount and a full refund
pass with `sum(net) + sum(tax) == total`; existing 19%-only tests stay green
through a seeded 19% profile, not a code fallback.

### B4 — Purchases, landed cost and input tax

**Status:** implemented (provisional; rates/lists still `DRAFT`).

- Supplier costs are entered HT. A purchase-level tax profile adds VAT,
  FODEC/excise and fixed document taxes.
- Recoverable tax is tracked separately; non-recoverable **line** tax is
  capitalised into the landed stock cost. Fixed document taxes (timbre) are
  payable but are not capitalised into stock.
- `purchases.total_amount` is the TTC supplier payable; `subtotal_ht`,
  `tva_amount`, `tax_amount`, recoverable/non-recoverable totals and the frozen
  breakdown are stored.
- The purchase modal previews HT/TVA/other taxes/TTC and submits the selected
  purchase profile.
- Purchase returns issue an internal supplier credit note (`AVF-YYYYMMDD-XXXX`,
  atomic `document_sequences`). Each line reverses the original quantity, cost
  and frozen tax proportionally, so returning the full remaining quantity lands
  exactly on the original line totals.
- A return reduces that purchase's open supplier debt first; any excess becomes
  `suppliers.credit_balance`. Stock is reduced with a no-negative-stock guard,
  and the return date is fiscal-period guarded.
- Available supplier credit can be applied FIFO to open debt tickets
  (`supplier_credit_applications` / `supplier_credit_allocations`), without a
  cash movement. A supplier statement reconciles purchases, payments, returns,
  open debt and available credit.
- The draft VAT return subtracts recoverable VAT from purchase returns.
- Purchase tax profile precedence is explicit line override → SKU default
  (`skus.purchase_tax_profile_id`) → purchase header → supplier default
  (`suppliers.default_purchase_tax_profile_id`) → shop default. The line profile
  is frozen on `purchase_items.tax_profile_id`; one VAT component per line is
  still enforced. Profiles assigned to supplies, items, suppliers or purchase
  history cannot be deleted or switched to the other tax side.
- The purchase modal offers a per-line override and auto-selects the supplier
  default; SKU and supplier admin forms can set the persistent defaults, and the
  tax settings table exposes sale and purchase profiles per article.

**Acceptance:** recoverable 19% VAT stays out of stock cost; 1% non-recoverable
FODEC enters the landed cost and the VAT base; a fixed timbre is added once and
not capitalised; existing no-tax purchases are unchanged; a partial and a full
return reverse stock, debt and input VAT without rounding drift; over-returns
and insufficient stock are rejected.

### B5 — TEJ declarations

**Status:** implemented (draft export + lifecycle; legal values and portal acceptance still open).

- Certificates store the official fields: operation code, beneficiary ID
  type/category/residence/activity/email/phone, fiscal year, CNPC, P_Charge,
  HT/VAT/TTC, additional taxes and TEJ status.
- The TEJ certificate form binds the RS7 purchase codes to rates:
  `RS7_000001 = 1.5%`, `RS7_000002 = 1%`, `RS7_000003 = 0.5%`,
  `RS7_000006 = 0%`. The app auto-fills the rate from the code and rejects a
  mismatch at export. Other RS families and the wider rate table remain
  `DRAFT` pending sign-off.
- Certificate references can be explicit (the real portal/supplier reference)
  and must be unique; otherwise the app generates `CRS-YYYY-XXXX`.
- The accountant convention is to use the invoice number as the certificate
  reference (e.g. `39665`); the creation form suggests it when the invoice
  reference is entered and still enforces uniqueness.
- A real, verified TEJ platform XML (declarant `1819647Q`, 2026-11,
  `RS7_000002`, 1%, beneficiary `0029548J`/PP) is reproduced canonically by the
  generator and validates against the pinned XSD.
- The XML declaration matches the platform example
  (`standalone="yes"`); the `BROUILLON` comment can be disabled for a real
  filing through `buildTejDeclarationBatch(..., { includeDraftComment: false })`.
- One `DeclarationsRS` batch is generated per filing month for **issued**
  certificates, matching the pinned XSD: `Declarant`, `ReferenceDeclaration`,
  `AjouterCertificats`, `ModifierCertificats`, `AnnulerCertificats`, and
  per-certificate `TotalPayement`.
- Every issued certificate carries a pending `tej_action` (`ADD`, `MODIFY` or
  `CANCEL`). Editing a filed/accepted certificate queues a rectificative
  modification; cancelling it queues an `AnnulerCertificats` entry.
- Each generated file is stored byte-for-byte in `tej_declarations` with its
  SHA-256 hash, counts, optional portal reference and status
  (`GENERATED` → `FILED` → `ACCEPTED` / `REJECTED`, plus `SUPERSEDED`). The
  download endpoint re-verifies the stored hash.
- A rectificative (`ActeDepot=1`) is forced when pending corrections exist or
  the period was already filed.
- Amounts are integer millimes; dates are `DD/MM/YYYY`; operation codes come
  from the XSD’s closed list.
- The generated file is validated against a temporary copy of the XSD in tests
  (the published archive has one malformed duplicate tag; see
  `docs/compliance/tej-2026-09/SOURCE.md`).
- Export is labelled `BROUILLON` until the register is signed and a real TEJ
  portal upload is accepted.
- The UI collects the TEJ fields and `TaxeAdditionnelle` lines on certificate
  creation, shows declaration history and records filing/acceptance/rejection.
- The certificate table also exposes an edit action and a cancellation action.
  Editing a filed certificate queues a rectificative; cancelling it queues
  `AnnulerCertificats`, even after a correction, because the linked declaration
  still proves it was filed.

**Acceptance:** a generated declaration validates with `xmllint`; missing
certificate fields return `422` with a field list; the existing TEJ guarding
tests now assert the official root and escaping; add/modify/cancel batches,
hash verification and the status lifecycle are covered by tests.

### B6 — Documents, numbering and credit notes

**Status:** credit notes, invoice numbering, configurable legal mentions, cancellation and archive export implemented; legal policy/retention still open.

- Every refund atomically creates a numbered avoir (`AV-YYYYMMDD-XXXX`) with a
  frozen snapshot of the shop, customer, original document reference, refund
  totals and tax breakdown.
- Invoices receive an annual, atomic `FAC-YYYY-0001` number **only when the A4
  invoice is printed** via `POST /api/sales/:id/invoice`; previewing or printing
  a ticket does not create an invoice. Retries return the same number.
- Delivery notes keep the daily `BL-YYYYMMDD-XXXX` format but now use the same
  atomic `document_sequences` table; the first allocation for a day is seeded
  from existing BL numbers so an upgrade cannot repeat one.
- Legal mentions for tickets, invoices and BLs are admin-editable settings and
  are printed only when filled; they remain provisional until E1/E2 are signed.
- Thermal receipt footers use the configured receipt mentions.
- The avoir is printable on pure white A4 and accessible from the refund
  history.
- Admin-only cancellation preserves the document number: invoices, BLs and
  avoirs get `CANCELLED`, a reason, actor and timestamp, an audit entry, and a
  printed “ANNULÉ” banner. Nothing is deleted or renumbered. Cancelling an
  avoir does not reverse the refund; cancelling a BL does not reissue one.
- `GET /api/exports/legal-archive?from=&to=` produces a reproducible JSON
  bundle (documents, TEJ snapshots, fiscal periods, audit entries, manifest and
  SHA-256). The fiscal panel exposes **Archive légale**.
- Retention years/note are configurable settings used only in the archive
  manifest; no automatic deletion.
- Receipt, invoice and BL numbering policy, retention duration and e-invoicing
  remain open (register E1–E9).

**Acceptance:** a partial refund produces one avoir referencing the original
receipt with exact tax reversal; an invoice number is issued once and reused;
configured mentions appear on A4/thermal documents and stay white in print;
invoice/BL/avoir cancellation keeps the number and writes an audit entry; the
archive hash recomputes from its payload.

### B7 — Fiscal year and reports

**Status:** implemented (provisional; legal close/report policy still open).

- `fiscal_periods` locks a calendar month; a missing row is OPEN.
- Locking a month blocks new sales (online, and offline sync except the audited
  `late_offline` replay), refunds, purchases,
  expenses, withholding certificates, customer/supplier payments, wallet
  top-ups, inventory adjustments and rollbacks, commercial-paper creation and
  dated status transitions, production batches, container transactions, and
  register open/movements/closures dated in it. Reopening requires an ADMIN
  reason and writes an audit entry. The full matrix is
  `docs/operations/fiscal-lock-matrix.md`.
- Closing a fiscal year locks its 12 months according to
  `fiscal_year_start_month`. Open register sessions must be closed before their
  month is locked, otherwise the Z report would change after the close.
- Draft VAT return: sales/refunds by rate, recoverable purchase VAT and
  `vat_due`, computed from frozen breakdowns.
- Draft withholding return: issued certificates grouped by TEJ operation code.
- Management reports: customer and supplier aging (0-30 / 31-60 / 61-90 / 90+
  days) and purchase returns by supplier/period. These are non-statutory
  management views, not filed returns.
- Admin-only UI lists periods, locks/opens them, closes a year and runs the two
  draft declarations. Withholding certificates, credit notes and every report
  endpoint require an ADMIN bearer session; cashiers receive 403.
- Money and status writes append to the hash-chained `audit_log`: customer and
  supplier payments, wallet top-ups, expenses, inventory adjustments and
  rollbacks, register open/movement/close, production batches, container
  transactions, commercial-paper create/status, purchase returns, supplier
  credit applications, withholding certificates, TEJ declarations, and
  product/material create/update/delete.
- Locked periods do not prevent reading history or printing existing documents.

**Acceptance:** a locked month rejects sale/expense writes with `PERIOD_LOCKED`;
unlocking with a reason restores writes; a year close locks 12 periods; VAT
totals reconcile sales minus refunds; withholding groups by operation code;
unauthenticated and cashier sessions cannot read withholding, avoirs or reports.

### B8 — Acceptance

**Status:** engineering C0 complete; legal sign-off and formal TEJ receipt still open.

- Accountant/lawyer completes the register sign-off block.
- Golden TEJ file accepted by the TEJ sandbox/production (record the receipt).
  The SODEMAP `20262803` PM XML was accepted on 2026-11-20 (user-confirmed);
  the formal portal reference is still missing.
- Browser smoke of settings, catalogue tax assignment, a mixed-rate sale, a
  purchase, a refund and a TEJ export. _Done for the purchase/RS flow._
- Full suite, `tsc -b`, production build. _Done._

### Production readiness (non-gated)

- `npm run ops:preflight` checks the live SQLite file read-only, creates an
  online snapshot, validates it with `BackupService`, migrates a throwaway copy
  through the current schema and compares core row counts.
- A full restore drill was run on a throwaway database: backup → mutate →
  restore → marker/product/supplier restored, integrity OK.
- Migration was exercised on a snapshot of the existing `data/erp.sqlite`
  (59 tables, critical columns present, no row loss).
- The deployment, backup/restore, update/rollback, monitoring and go-live
  checklists live in `docs/operations/production-runbook.md`.
- Ready-to-copy systemd/logrotate templates are in `deploy/`;
  `/api/health/ready` reports DB writability, backup age and disk without
  exposing host paths.
- Playwright uses a dedicated seeded database on 3012 and Vite on 5176
  (`E2E_SERVER_PORT` overrides the API port), so the full E2E suite is
  deterministic and never touches the live installation.

## Out of scope

- Multi-entity, multi-warehouse, branches.
- Non-TND sales/purchases (TEJ `Devise` stays unused).
- Full SCE accounting; `accounting` remains reserved.
- Certified cash-register hardware (NACEF) integration.

## Risks

- **Legal drift:** rates/thresholds change with finance laws. Mitigation:
  effective-dated components, verification status, register revision log.
- **Rounding disputes:** per-line vs per-document tax. Mitigation: freeze the
  breakdown and make the policy explicit in the register (B7/B8).
- **Historical rewrite:** editing a component must not change past documents.
  Mitigation: copy the breakdown into the document at issue time.
- **TEJ rejection:** schema version or code list changes. Mitigation: pinned XSD,
  checksums, validation tests, stored filed file + hash.
