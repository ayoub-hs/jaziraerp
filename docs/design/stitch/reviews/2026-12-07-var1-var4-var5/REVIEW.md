# Review — Var 1, Var 4, Var 5 (2026-12-07)

**Files reviewed**
- `var_1_catalogue_liste_panier_largi.html` — Var 1 Catalogue liste & panier élargi
- `var_4_diteur_inline_multi_paiement.html` — Var 4 Éditeur inline & multi-paiement
- `var_5_mode_facture_client_pro.html` — Var 5 Mode facture & client pro

**Method:** rendered each file at **1440×900** and **1024×768**, plus a full
1024-high render to see below the fold. Compared with the shipped POS in
`docs/design/stitch/current-pos/`, the repo invariants and the fiscal/legal
rules in `AGENTS.md`.

## Preview files

| Variant | 1440×900 | 1024×768 | Full 1440×1024 |
| --- | --- | --- | --- |
| Var 1 | [`var1-1440x900.png`](./var1-1440x900.png) | [`var1-1024x768.png`](./var1-1024x768.png) | [`var1-1440-full.png`](./var1-1440-full.png) |
| Var 4 | [`var4-1440x900.png`](./var4-1440x900.png) | [`var4-1024x768.png`](./var4-1024x768.png) | [`var4-1440-full.png`](./var4-1440-full.png) |
| Var 5 | [`var5-1440x900.png`](./var5-1440x900.png) | [`var5-1024x768.png`](./var5-1024x768.png) | [`var5-1440-full.png`](./var5-1440-full.png) |

## Verdict

| Variant | Idea | Verdict | What to take |
| --- | --- | --- | --- |
| **Var 1** | Catalogue as a dense list; wider cart | **Strong candidate, as an optional list mode.** Best structural idea of the three for large catalogues and scanner-heavy shops. Not a default replacement. | A `Cartes / Liste` view toggle at ≥1280; keep the current cards and the 1024 `268/420/300` layout. |
| **Var 4** | Inline line editor + tender tabs in the payment panel | **Mixed.** The inline editor/duplicate contradict the shipped decisions and the tender tabs bypass the checkout modal. The tender quick-selection idea is useful. | Preselect a tender at the top of the existing checkout modal; keep split/refs/credit. Do not take the inline editor. |
| **Var 5** | Dedicated B2B invoice mode + pro customer card | **Strong product direction, not shippable as designed.** The customer/tariff/invoice preset is valuable; the fiscal facts (timbre, stock facturé, FAC/BL, credit) are incomplete or wrong. | A B2B **preset** inside the current shell: customer MF/credit/encours/tariff + facture; implement the real fiscal flow. |

None of the three is a complete screen to adopt as-is: all are fixed **1024 px**
Stitch artboards, and every one breaks at 900/768. The current POS is `h-dvh`
with no page scroll; these artboards cut the keypad/commit area.

## Cross-cutting blockers

- **Height:** all three render `1024 px` tall. At 1440×900 the bottom 124 px are
  cut; at 1024×768 the bottom 256 px are cut. In all three the commit/keypad area
  is below the fold: Var 1's keypad/validate, Var 4's `Encaisser`, Var 5's
  `Appliquer la remise`.
- **1024 columns:** the three use fixed ratios that make the cart/dock too narrow:

  | Variant | 1440 columns (catalogue/cart/dock) | 1024 columns | Problem at 1024 |
  | --- | --- | --- | --- |
  | Var 1 | 473 / 557 / 362 | **404 / 332 / 268** | Cart narrower than the shipped 420; line text wraps; dock right edge reaches 1040 and is clipped ~16 px. |
  | Var 4 | 557 / 487 / 348 | **390 / 342 / 244** | 4-column cards at 91 px; payment panel 244; keypad/CTA cut. |
  | Var 5 | 571 / 459 / 362 | **397 / 319 / 260** | 4-column cards at 99 px; right panel 260; keypad/apply cut. |

  The shipped 1024 layout is `268 / 420 / 300` with 2-column cards; all three
  variants are worse on tablet.
- **Touch targets:** card `+` buttons are **28 px** in Var 4/5 (the card is an
  `<article>`, not a button; the plus is the only add target). Category pills and
  utility buttons are 36 px in several places. The shipped POS uses a 44 px
  minimum; the whole product card is the add target.
- **Design system:** Instrument Sans / Red Hat Mono / Wix Madefor Display and
  slightly different graphite/teal tokens. Use the current Calm tokens and
  Inter/Plus Jakarta if any layout is kept.
- **Static mock:** hover/validation/discount/tender states are not implemented;
  the fiscal and stock rules must be verified in the app, not inferred from the
  artboard.

## Var 1 — Catalogue liste & panier élargi

**Good**
- The dense catalogue list is the best idea: code, stock and price on one row;
  no category; 10 rows visible instead of four card rows. This is the right
  direction for 1,000+ SKUs, keyboard/price lookup and scanner workflows.
- At 1440 the 557 px cart gives the line room for name, code, UoM, price source,
  stock-origin badge, conditionnement and line total. The line is still compact.
- The customer and payment dock are in the right place; the 362 px dock has a
  comfortable keypad at 1440.

**Blockers**
- At 1024 the cart drops to **332 px** and the dock to 268; the line wraps the
  name, metadata and `à fact.` badge, and the right dock clips horizontally.
  "Panier élargi" is only true at 1440.
- The fixed 1024 height cuts the keypad/`Valider la quantité` at 900/768.
- The active line carries a **tag edit icon**; the shipped POS removed the line
  edit tag and opens the dock editor from the line summary.
- The cart line has no container/consigne icon next to delete (the shipped line
  has it); the list row's only add target is the small plus.
- Category/utility pills are 36 px; the list row add target is 36 px.

**What to take**
- A **view toggle**: `Cartes` (default) / `Liste` (dense) at ≥1280. At 1440 the
  list can use the Var 1 balance (≈473 / 557 / 362); at 1024 keep the shipped
  `268 / 420 / 300` cards, because the list+wide cart cannot fit with a usable
  dock.
- The list row should be the 44 px add target; keep the current line actions
  (`Conditionnement`, consigne icon, delete) and the dock editor/remise.
- Keep the existing cards as default; the list is a shop/device preference, not
  a new POS shell.

## Var 4 — Éditeur inline & multi-paiement

**Good**
- The tender row (Espèces / Carte / Chèque) at the top of the payment panel is a
  useful speed cue: a cashier sees the available tender before opening the
  modal.
- The customer, total and keypad remain in the right panel; the layout is
  compact and the cart lines are legible at 1440.

**Blockers**
- **Inline editor reintroduced:** price, remise, consigne, `Dupliquer` and
  `Valider` inside the line. The shipped POS deliberately moved the editor to
  the dock and removed duplicate/edit tags. This variant reverses that decision.
- **Percent discount** (`Remise %`) while the app stores a TND
  `discount_amount`; a percent needs conversion, rounding and a stored base.
  The current keypad/dock uses TND.
- **No conditionnement select**, no container icon next to delete, no line
  delete in the cart lines; the shipped line has all three.
- The tender tabs show only Espèces / Carte / Chèque. The real checkout needs
  the enabled tender set (Traite, Virement, Mixte), cheque/traite references,
  customer credit/wallet, timbre and split allocation. Replacing the modal with
  these tabs would bypass those rules.
- `Encaisser 21.500 DT` is **below the keypad** at the bottom of the 1024
  artboard; at 900/768 it is cut. The shipped CTA is above the keypad and always
  visible.
- 4-column catalogue at 1024 gives 91 px cards; plus buttons are 28 px.
- The right panel is 244 px at 1024; the tender tabs and keypad are cramped.

**What to take**
- A **tender preselection row** in the existing checkout modal: the enabled
  tenders at the top, with the default (cash) preselected; the full modal still
  handles split, references, credit, wallet, cheque/traite and timbre.
- Do **not** take the inline editor, the duplicate action, the percent-only
  discount or the bottom `Encaisser`. Keep the dock editor, TND discounts and
  the current CTA placement.

## Var 5 — Mode facture & client pro

**Good**
- The **pro customer card** is the strongest single component: customer name,
  MF (`1489203A/P/M/000`), credit limit and tariff. The shipped dock customer
  row should show MF, credit limit and encours/plafond in the picker/expanded
  row.
- A **Détail / Tarif Gros** tier is a useful *indicator* for a B2B sale; the
  catalogue prices and the cart line should show the same tier.
- `Panier Facture`, `TOTAL FACTURE TTC`, `Émettre Facture` is a clear B2B intent;
  a facture preset is a good product direction.

**Blockers — fiscal/legal**
- **No timbre.** The facture total is 21.500 DT (HT 18.068 + TVA 3.432). A
  facture must add the configured timbre (1.000/1.5/2 DT) after TTC. The
  shipped POS applies `sale_timbre_mode`; this artboard does not.
- **No stock facturé pool.** A vente facturée may consume only the `INVOICE`
  stock. The design shows ordinary stock (`105 U`), no “stock facturé” or
  “à facturer” split, and no `STOCK_FACTURE_INSUFFICIENT` state. The shipped POS
  enforces this and returns `409`.
- **BL / facture conflation.** `BL-2026-0412` sits in the cart header of a
  `Panier Facture`. A BL is a delivery note; a facture is `FAC-YYYY-0001`.
  Deferred invoices use `fiscal_invoices` + sources; do not print a BL as the
  invoice number.
- **Credit is only a number.** `Crédit 500 DT` shows a limit but no encours,
  plafond, debt ticket or credit tender; the shipped POS has
  `credit_limit`/`total_debt`/plafond and the credit tender. A B2B facture on
  credit must create the debt ticket and respect the limit.
- **Tariff mismatch.** The catalogue shows Eau de Javel at **5.500 DT** under
  `Tarif Gros`, but the cart line is **5.800 DT** (Détail); the 21.500 total is
  the Détail total. The tier is selected but not applied consistently.
- **Manual tariff authority.** A free Détail/Gros toggle can underprice a sale.
  The shipped pricing follows the customer tier; if a manual tier stays, it needs
  a permission/approval and an audit entry.
- **Two primary CTAs.** `Émettre Facture` (top) and `Appliquer la remise`
  (bottom) are both emerald. Keep one primary action per screen; the keypad apply
  should be secondary.
- **No payment/credit choice.** Emitting a facture, collecting cash/card, or
  putting it on credit are different flows; the artboard’s single button does
  not say which. The current checkout modal handles this.
- **VAT retention** is absent. A public-entity customer at ≥1.000 DT TTC needs
  the 25% retention/AUTO-NONE control; the B2B preset must expose it.
- **1024 layout** uses four 99 px cards and a 260 px payment panel; the keypad
  and `Appliquer la remise` are cut at 900/768.

**What to take**
- A **B2B preset**, not a second screen: switch the current shell to
  facture + pro customer + tariff, keep the same cart/dock and the real
  checkout.
- Customer card: name, MF, tariff, credit limit + encours + plafond; the MF is
  the customer identity, not a free-text label.
- Invoice summary: goods TTC, timbre, total to pay, stock facturé/à facturer,
  FAC number on issuance, BL separately; the current fiscal engine already has
  these rules.
- Tariff: customer-driven by default; a manual tier only with permission and an
  audit; never a silent underprice.
- Remise: keep the current TND amount or add a percent input that converts to a
  TND amount with rounding; do not mix a percent UI with a TND store.

## Recommendation

1. **Build first: Var 1's list mode** as a `Cartes / Liste` toggle at ≥1280,
   with the list row as a full add target. Keep cards and `268/420/300` at 1024.
2. **Build next: Var 5's pro customer card + B2B preset**, but on top of the
   current fiscal engine (timbre, stock facturé, FAC/BL, credit, VAT retention).
   This is the most valuable product idea, and the one with the highest risk if
   implemented as drawn.
3. **Small, cheap win: Var 4's tender preselection** inside the existing
   checkout modal. Do not move the CTA or replace the modal.
4. **Do not take:** the inline editor/duplicate, percent-only discount, 1024
   four-column cards, fixed 1024 artboard, 28/36 px targets, BL-as-facture,
   timbre-less facture or manual tariff without approval.

## Next steps

- Prototype the list toggle on the current shell at 1440 only; measure the line
  list and keypad at 900/768.
- Add MF/credit/encours/tariff to the current customer picker/dock; no new page.
- Add tender preselection to the checkout modal and test split/cheque/credit.
- If the B2B preset is approved, write a fiscal acceptance test before UI work:
  timbre, stock facturé, FAC number, BL, credit limit, VAT retention.
- Fix the Var 5 Eau de Javel 5.500 vs 5.800 mismatch if the tariff is pursued.

## Implemented in the POS — 2026-12-07

The accepted items are now in the shipped POS and covered by
`e2e/22-catalog-list-b2b.spec.ts`:

- **Var 1 list mode:** per-device `Cartes / Liste` toggle at ≥1280 px;
  `473 / 557 / 362` at 1440; cards and `268 / 420 / 300` below 1440 and at 1024.
  List rows are whole-button 44 px add targets; conditionnement/consigne/delete
  and the dock editor remain.
- **Var 5 customer/B2B:** customer card shows tier, MF, encours and plafond;
  the `Facture` tab is the B2B preset with a `B2B` chip; the customer picker
  shows the MF and credit data.
- **Facture summary:** `Total facture TTC`, `Stock facturé`/`À facturer`,
  `Timbre`, VAT retention and `Net à payer` from the real totals; the CTA
  carries the net. An insufficient `stock facturé` shows the reason and blocks
  the CTA. The actual FAC number is still issued at print, the BL stays
  separate and credit creates the debt ticket through checkout.
- **Not implemented:** the manual Détail/Gros toggle (pricing follows the
  customer tier, avoiding an unaudited underprice), the inline editor/duplicate,
  percent-only line discount, 4-column cards at 1024, and the 1024 px artboard.
