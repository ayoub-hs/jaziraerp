# Current POS — Stitch references

Real renders of the shipped POS, captured 2026-12-06 from the E2E app (dedicated
seeded database, never the live one).

> **Keypad note (2026-12-07):** the dock now keeps the active-line editor
> (`Quantité | Prix | Remise`) visible at all times. The main-screen and
> price-editor renders were refreshed for this layout; older renders elsewhere
> in this folder may still show the previous `Quantité | Montant | Remise`
> default.

| File | Viewport | Notes |
| --- | --- | --- |
| `pos-main-calm-1440x900.png` | 1440×900 | Default: 6-line cart, customer picker and cart options in the right dock, conditionnement next to the quantity, container icon next to delete. |
| `pos-main-calm-1024x768.png` | 1024×768 | Same default at tablet size; 2-column catalogue, full keypad and `C` visible. |
| `pos-main-calm-1440x900-price-editor.png` | 1440×900 | The **right dock** in `Prix` mode: active line, `Quantité / Prix / Remise`, unit-price readout and `Valider le prix`. |
| `pos-main-calm-1024x768-price-editor.png` | 1024×768 | The same dock in `Prix` mode at 1024×768; the optional stock summary is collapsed at this height. |
| `pos-dock-price-editor-detail.png` | 320×815 | Dock-only close-up of the `Prix` mode. |
| `pos-global-discount-1440x900.png` | 1440×900 | The dock `Remise` button expanded: the input and `Valider` appear above the Attente / Ticket-Facture row. |
| `pos-list-facture-1440x900.png` | 1440×900 | Catalogue list view, wide cart, pro customer, facture summary with timbre/stock/net and the B2B chip. |
| `pos-list-facture-1024x768.png` | 1024×768 | The same state at tablet: list falls back to cards, the facture detail rows collapse, the CTA carries the net. |

The reference basket: six lines, one unit each — Liquide Vaisselle 1L, Nettoyant
Sols 1L, Gel Hydroalcoolique 500ml, Eau de Javel 5L, Nettoyant Vitres 750ml,
Javel Parfumée 1.5L — `Total TTC 21.500 DT` (`HT 18.068 DT`, `TVA 3.432 DT`).

## Catalogue list & B2B facture (2026-12-07)

- **Catalogue view** is per-device (`jazira_pos_catalog_view`). `Cartes` is the
  default. `Liste` is available at ≥1280 px: the list rows are whole 44 px add
  targets and show name, code, stock, price and in-cart quantity. At **1440** the
  list layout uses **473 / 557 / 362** for catalogue/cart/dock. Below 1440 and
  at **1024** the cards remain the only view and the layout is the shipped
  **268 / 420 / 300**.
- **Customer card** shows the tier (`Tarif Détail/Gros/Revendeur`), MF, encours
  and plafond. The customer picker shows the same MF/credit data. A pro customer
  plus the `Facture` tab is the B2B preset; the total card shows a `B2B` chip.
- **Facture summary** uses the existing fiscal engine: `Total facture TTC` is
  the goods TTC; `Stock facturé` or `À facturer · Libre` comes from the stock
  origin allocation; `Timbre` is the configured `sale_timbre_mode`; `NET À
  PAYER` is goods + timbre − retention. The CTA carries the net when it differs
  from the goods total.
- The actual invoice number is still issued at **print** (`FAC-YYYY-0001`), the
  BL stays in its own modal and a credit sale creates its debt ticket through
  the checkout. No fake FAC/BL number is shown in the cart.
- The stock/timbre/retention detail rows are hidden at ≤820 px to keep the
  keypad, `C` and the commit row; the net remains on the `Encaisser` button.

## Shipped layout notes

- **Customer picker** is the first control in the right dock, above `TOTAL TTC`;
  the cart itself starts directly with `Panier (n)`.
- **The dock row** under the options is `Attente (n) / Ticket | Facture /
  Remise`. `Remise` expands into an input plus `Valider` **above that row**;
  typing does not change the total until `Valider`.
- **Delivery/VAT-retention** controls render inline above the held row when
  enabled; there is no generic `Options` button. They are hidden at ≤820 px so
  the keypad, `C` and the commit row stay visible; the held/Ticket-Facture/
  Remise row remains.
- **Conditionnement** is a 44 px select next to the quantity stepper on every
  non-quick-add cart line. Changing it updates the line's UoM/price.
- **Consigne** is the package icon next to the line's delete icon. It is enabled
  only with a customer and only for a line with a container type.
- **Editing a line** uses the always-on right-dock editor. Clicking a line
  summary (or adding a line) makes it active; there is no tag/edit icon and no
  duplicate action. The line stays 94 px; the mobile drawer keeps its inline
  editor. The keypad edits unit price, line discount and quantity; the old
  line-total `Montant` shortcut was removed.
- **Ticket/Facture toggle is in the dock row.** The POS no longer has a generic
  options popover; the export toggle is hidden for now (the sale state remains
  in code). Deferred invoicing stays in the back office.
- **Update banner removed from the POS**. The orange “Mise à jour disponible”
  banner still exists on the back-office auth screen; it no longer pushes the
  POS layout down.

## Heights

All cart lines are 94 px in these renders, including container lines, because
the consigne control is inline. The dock is 815 px tall at 1440×900 and 687 px at
1024×768; the held / Ticket-Facture / Remise row is 44 px. The dock always shows the active-line header, the stock-origin summary
when fiscal origin is ENABLED, the keypad and the pinned `Valider` row; the
optional summary is collapsed at ≤820 px height.

The shop name is forced to **Épicerie Jazira** in the renders; a cold device with
no cached shop settings shows the branding default. The customer is
`Client passager`, so the inline consigne icon is disabled in the captures.

Use these images as **references for the shipped UI**. The earlier prompts in
[`../POS_MAIN_SCREEN.md`](../POS_MAIN_SCREEN.md) describe the pre-implementation
V6 design; use the renders here as the source of truth for the current layout.
