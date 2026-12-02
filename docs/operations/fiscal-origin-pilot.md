# Stock facturé / stock libre — pilot and rollout

Status: **engineering runbook, not a legal sign-off.** The accountant/owner rows
B12–B16 and F3 in `docs/compliance/tn-2026-legal-register.md` must be signed
before the pilot is treated as a fiscal policy. Never reset or reseed
`data/erp.sqlite`; always back it up first.

## 1. Before touching the live database

1. Take a file-level backup while the service is stopped or via the admin backup
   route, and copy it off the machine:
   `cp -p data/erp.sqlite backups/erp-pre-fiscal-origin-$(date +%Y%m%d-%H%M%S).sqlite`.
2. Run `npm run ops:preflight` (it snapshots, validates and migrates a throwaway
   copy).
3. Run `npm run ops:restore-drill` and keep the output with the pilot file.
4. Copy the live database to a staging path and run:
   `DATABASE_PATH=/path/to/copy.sqlite npx tsx scripts/ops-migrate-fiscal-origin.ts`
   then re-run with `--apply`. Check the printed origin/total quantities.
5. Only after a staging drill, apply the same migration to the live file. The
   app also applies it idempotently at boot, but the operator should not rely on
   a first boot for a production change.

## 2. Opening inventory (optional)

- If the shop starts from zero, skip the opening screen.
- Otherwise open **Catalogue v2 → Stock d’ouverture**, add one line per SKU with
  quantity, cost and origin (**Stock facturé** default, **Stock libre** for goods
  with no supplier invoice), and save. The move is audited as
  `STOCK_OPENING_ORIGIN` and sets `opening_stock_recorded=1`.
- Normal purchases create origin automatically: **Achat avec facture** feeds
  stock facturé; **Achat sans facture** feeds stock libre.

## 3. Enable the split

Settings → Entreprise → **Stock facturé / stock libre**:

- `fiscal_origin_mode = ENABLED`;
- tickets always consume stock libre first, then stock facturé for the remainder;
- `deferred_invoice_timbre = 1` (1.000 DT per facture);
- `deferred_invoice_require_customer = 0` to allow “Client Passager”;
- keep `sale_timbre_mode` consistent with the accountant’s facture policy.

Start with **one counter, one week**. Leave the other counters on `LEGACY` only
if they are not selling during the pilot; a shared database cannot have two
different modes per counter.

## 4. Pilot checks (daily)

1. Sell a vente comptoir where stock libre is insufficient; print the ticket;
   confirm the facturé remainder is shown as **À facturer** and appears in the
   pending-invoices report.
2. Issue a partial deferred invoice from the ticket; print the A4; confirm the
   1.000 DT timbre and the pending report decreases.
3. Try a **vente facturée** with only stock libre; it must be refused with
   `STOCK_FACTURE_INSUFFICIENT`.
4. Run the draft VAT return for the day/week and compare it with a parallel
   spreadsheet: purchases with invoice + ventes facturées + deferred invoices,
   minus fiscal avoirs; tickets and stock libre excluded.
5. Take a physical count and compare total / stock facturé / stock libre.
6. Export `GET /api/exports/legal-archive` and verify the SHA-256 in the
   manifest.

## 5. Cashier training (one page)

- **Ticket** = vente comptoir. Stock libre first; tap **Facturé** on a line to
  use the document-backed stock. The ticket is not an invoice.
- **Facture** = vente facturée, online only, stock facturé only. If the button is
  disabled, the POS is offline; reconnect.
- **À facturer** = the stock-facturé part of a ticket. An admin issues the
  deferred invoice later (partial allowed).
- **Hors facturation** = the stock-libre part; it never enters the VAT return.
- A deferred invoice carries 1.000 DT timbre and, for a public entity at
  ≥ 1.000 DT TTC, the 25 % VAT retention. A partial invoice below 1.000 DT does
  not trigger the retention.
- A refund of an invoiced ticket creates an avoir linked to the deferred
  invoice; the timbre is not refunded.
- Never use “déclaré / non déclaré”. Use **stock facturé / stock libre** and
  **à facturer / hors facturation**.

## 6. Rollback

- Set `fiscal_origin_mode = LEGACY` to restore the historical single-pool sale
  behaviour. Existing origin rows and deferred invoices remain readable; do not
  delete them.
- A deferred invoice is never deleted or renumbered. Cancel it with a reason
  (admin, audited) if it was issued in error; a refund goes through an avoir.
- Restore is refused while a register session is open (`409 OPEN_SESSIONS`).
  Close every register first, then restore the pre-change backup. Device tokens
  and bearer sessions are revoked by restore.

## 7. Performance and monitoring

- `npx tsx scripts/verify-scale.ts` seeds 5,000 SKUs / 20,000 sales on a
  throwaway DB and prints bootstrap/sync/report timings; it never touches the
  live file.
- Watch the pending report weekly; an ageing line means a ticket was not
  invoiced. Watch negative stock per origin in `GET /api/reports/stock-origin`.
- The legal archive is a reproducibility bundle, not a TTN filing and not a
  substitute for e-invoicing.
