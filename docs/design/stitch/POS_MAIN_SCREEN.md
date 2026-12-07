---
version: alpha
name: Jazira Caisse — Calm
colors:
  primary: "#7CCBB8"
  on-primary: "#03120D"
  primary-container: "#2F8F7A"
  on-primary-container: "#03120D"
  secondary: "#AAB4C7"
  secondary-container: "#2B3542"
  on-secondary: "#11151B"
  tertiary: "#D9A45B"
  tertiary-container: "#4A3518"
  on-tertiary-container: "#F0D2A3"
  surface: "#11151B"
  surface-dim: "#0D1116"
  surface-bright: "#1F2631"
  surface-container-lowest: "#0B0F14"
  surface-container-low: "#151A22"
  surface-container: "#1A2029"
  surface-container-high: "#232B36"
  surface-container-highest: "#2E3745"
  on-surface: "#D5DDE7"
  on-surface-variant: "#A6B2C0"
  outline: "#7D8A99"
  outline-variant: "#3A4450"
  success: "#7CCBB8"
  warning: "#D9A45B"
  info: "#8FB8E8"
  error: "#E08A86"
  error-container: "#4A2220"
  surface-inverse: "#0B0F14"
  on-surface-inverse: "#E7EDF4"
typography:
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 20px
    fontWeight: 700
    lineHeight: 26px
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: 700
    lineHeight: 22px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: 700
    lineHeight: 14px
  overline:
    fontFamily: Inter
    fontSize: 10px
    fontWeight: 700
    lineHeight: 14px
    letterSpacing: 0.08em
  money-lg:
    fontFamily: monospace
    fontSize: 36px
    fontWeight: 700
  money-md:
    fontFamily: monospace
    fontSize: 18px
    fontWeight: 700
rounded:
  sm: 8px
  md: 12px
  lg: 16px
  pill: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
---

# Jazira Caisse — main POS screen

## How to use this file

Stitch starts dropping components when a single prompt is very long (roughly
over 5,000 characters). This file is therefore split into a **seed prompt**, a
**refinement prompt** and an **appendix**:

1. Open Google Stitch and attach
   [`current-pos/pos-main-calm-1440x900.png`](./current-pos/pos-main-calm-1440x900.png)
   as **the structure and density reference**. Say it is a structure reference
   for the exact three-column layout, not a loose mood board.
2. To show the **shipped active-line editor** (the right dock with a cart line
   selected), also attach
   [`current-pos/pos-main-calm-1440x900-price-editor.png`](./current-pos/pos-main-calm-1440x900-price-editor.png).
   The close-up is
   [`current-pos/pos-dock-price-editor-detail.png`](./current-pos/pos-dock-price-editor-detail.png).
   The older prompts below still describe the pre-implementation inline editor;
   the current renders are the source of truth.
3. If the project has no design system yet, import the YAML front matter above
   (Design system → Import). If the project already uses the Lumina palette, do
   **not** import it: the POS default is the **Calm** palette in this file.
4. Paste **Prompt A** as one message. Generate once.
5. If the cart or the right dock is incomplete, paste **Prompt B** — it asks
   Stitch to refine only those two regions.
6. Prompt C is the historical inline editor; the shipped editor is the right dock in the current renders. Do not use Prompt C to recreate the old inline state.
7. To explore alternatives to unfolding, paste **Prompt D** and generate six
   variant artboards.
8. For the dialogs, use the per-screen prompts in `prompts.md`. Generate one
   screen at a time.
9. Treat the result as a visual reference. Bringing it back into this repo is
   a separate implementation step against the real components.

> **Shipped implementation — 2026-12-06.** The current POS is no longer the
> inline-unfold design described in Prompts A–C. The shipped layout now has:
> the customer picker above `TOTAL TTC` in the right dock; optional
> delivery/VAT controls inline above the row; the
> `Attente / Ticket | Facture / Remise` row with the global `Remise` input
> expanding above it; conditionnement next to the quantity and the consigne
> icon next to delete on each cart line; line-click selects the line in the
> always-on right-dock editor (no tag or duplicate). There is no generic Options button; the dock row
> still sells facture; Export is hidden. The orange update banner is removed
> from the POS.
> Use the `current-pos/` renders and the current app as the source of truth;
> Prompts A–D are retained as design history/exploration.

> **Shipped addition — 2026-12-07.** The catalogue has an optional `Cartes /
> Liste` view at ≥1280; list mode uses `473/557/362` at 1440, while cards and
> `268/420/300` remain below 1440 and at 1024. The dock customer card shows the
> tier, MF, encours and plafond; the `Facture` tab is the B2B preset with a
> `B2B` chip, and the facture summary shows the timbre, stock facturé/à
> facturer and net from the real totals. The right dock keeps the active-line
> editor (`Quantité | Prix | Remise`) visible at all times; clicking a line or
> adding one only changes the active line. See
> [`current-pos/README.md`](./current-pos/README.md).

The previous `DESIGN.md` is the general Lumina design system. This file is the
**centre-cart POS layout** that led to the shipped implementation.

---

## Prompt A — seed the screen

Paste this whole block. Keep the attached 1440×900 render as the structure
reference; do not redesign the workflow.

```
Design the main screen of "Jazira Caisse", the point-of-sale app of a Tunisian
retail ERP. Desktop 1440x900, dark theme, French UI with proper accents. The
attached render is the exact structure and density reference: same three
columns, same information hierarchy, same card count and cart density.

This is a professional cashier instrument used all day, standing up, on a 14"
touchscreen and a 1024x768 tablet. Calm, dense, precise, trustworthy. Not a
consumer shopping app, not a SaaS dashboard, not an e-commerce storefront.

FRAME: 61px top bar; 12px workspace padding and 12px gaps. Three columns:
catalogue 622px left, cart 450px centre, totals/keypad dock 320px right. The
whole screen fits 1440x900 without page scroll; only the catalogue grid and the
cart line list scroll internally. 1px borders, 12px radius, no gradients, no
glassmorphism, no product photos, no illustrations.

TOP BAR: 32px square "C" shop mark, shop name "Épicerie Jazira" with "Caisse"
under it. Right: cashier chip "Administrateur", monospace session chip
"SESS-20261010-001", success chip "Prêt hors-ligne", "Remboursement" button,
then 36px icon buttons (wrench, keyboard, palette, grid). At 1280px and below,
collapse the labels to icons and keep every control.

CATALOGUE: search input "Rechercher ou scanner… (F1)" with camera, plus and tag
icon buttons. Category pills: "Tout" (active, muted teal), "Favoris",
"Détergents & Nettoyants", "Hygiène & Soins", "Lavage & Auto". 4-column grid,
10px gap, 148px cards, 112px minimum height. Each card: stock overline ("80 u",
or "Rupture" in amber), a two-line product name, price "5.800 DT"
in monospace teal, and a 28px "+" square. Fill four full rows (16 cards) in the
first viewport. No images.

CENTRE CART: "Panier (6)" header with hold and clear icons; customer row
"Client passager" with "CHANGER"; six compact lines. Five are 94px folded lines;
the "Eau de Javel" line is 146px and carries a 44px checkbox row "Consigne
prêtée" with a package icon (containers module; unchecked and disabled for a
passager sale, enabled once a customer is attached). Each line: product name, then
"619100000002 · 5L · Détail · 5.800 DT / pc"; below, a minus button, quantity
"1", plus button, and the line total "5.800 DT"; tag and trash icons at the top
right. The active line has a 2px teal ring. Pin "Options · Ticket +" at the
bottom. No totals and no primary CTA in this column.

RIGHT DOCK: "TOTAL TTC" and "6 articles", then "21.500 DT" in 36px monospace
teal; "HT 18.068 DT" and "TVA 3.432 DT"; a 48px primary "Encaisser" button with
a 48x48 fast-cash button; "Attente (0)", "Ticket | Facture" (Ticket active) and
"Remise"; then a keypad card: tabs "Quantité | Montant | Remise", readout
"1.000", the active line name, quick keys "=1  =6  =12", a 3x4 keypad
"7 8 9 / 4 5 6 / 1 2 3 / . 0 C", and "Valider la quantité". Keep the total,
Encaisser, the keypad and C visible at 1024x768.

CONSTRAINTS: 44px minimum touch targets; tabular monospace money with three
decimals and "DT" ("12.500 DT"); French labels with accents; one primary CTA.
No charts, KPIs, avatars, illustrations, marketing copy or extra controls. Do
not use the old 380px right-hand cart rail; do not move totals or the CTA into
the cart; do not use pure black or white; use one accent per component.
```

---

## Prompt B — refine the cart and dock

Paste this only if Prompt A produced a generic cart or an incomplete keypad.
It asks Stitch to change two regions and leave the rest alone.

```
Keep the generated three-column layout, header and catalogue. Refine only the
centre cart and the right dock to the attached reference; do not change the
other regions.

Centre cart: six compact lines, 12px radius, dark surface with a 1px border.
Five are 94px folded lines; the "Eau de Javel" line is 146px and adds a 44px
checkbox row labelled "Consigne prêtée" with a package icon. The "Eau de Javel"
line is active with a 2px teal ring. Each line has the product name on one line,
then an 11px monospace row: SKU, UoM, a small "Détail" badge, and the unit price
("5.800 DT / pc"). Below: 44px minus and plus buttons around a 44px quantity
field ("1"), and the line total on the right ("5.800 DT"). A tag icon and a
trash icon sit at the top right. The cart header is "Panier (6)" with hold and
clear icons; the customer row is "Client passager" with "CHANGER". Pin a 44px
"Options · Ticket +" button at the bottom. No totals or CTA inside the cart.

Right dock: card with "TOTAL TTC", "6 articles", "21.500 DT" in 36px monospace
teal, and a small "HT 18.068 DT / TVA 3.432 DT" row. Then a 48px "Encaisser"
button and a 48x48 fast-cash icon button. Then "Attente (0)", a segmented
"Ticket | Facture" control with Ticket active, and "Remise". Then the keypad
card: tabs "Quantité | Montant | Remise", a readout "1.000", the active line
name, quick keys "=1  =6  =12", the 3x4 keypad "7 8 9 / 4 5 6 / 1 2 3 / . 0 C",
and a full-width "Valider la quantité". C is the only red key. Keep everything
visible at 1024x768 without scrolling.

Do not add features, tabs, charts or fields. Do not move the total or Encaisser
into the cart. Keep all money in three decimals with "DT".
```

---

## Prompt C — inline price editor (historical; shipped UI uses the dock)

Historical design prompt. The shipped POS edits the line in the right dock
instead. Kept for reference only. Reference:
[`current-pos/pos-main-calm-1440x900-price-editor.png`](./current-pos/pos-main-calm-1440x900-price-editor.png).

```
Keep the generated screen, the three-column layout and the cart totals. Unfold
the "Eau de Javel Désinfectante Concentrée 12° Bidon 5L" line into its inline
price/discount editor; keep the other five lines folded at about 94px.

The unfolded line is about 332px tall, 12px radius, 1px border, with a 2px teal
active ring. Keep the existing summary: product name, the "619100000002 · 5L ·
Détail · 5.800 DT / pc" metadata row, the 44px minus/quantity/plus row and the
"5.800 DT" line total, with the tag and trash icons at the top right.

Below the summary, add the inline editor as one continuous panel, not a modal:
- a "Conditionnement" label above a 44px select showing "pc ×1";
- a two-column row: "Prix" with "5.800" and "Remise" empty, each 44px;
- a two-column action row: primary "Valider" with a check icon and secondary
  "Dupliquer" with a copy icon, 44px tall;
- a 44px checkbox row with a package icon and "Consigne prêtée", unchecked and
  disabled because this is a passager sale.

The editor adds about 238px, so the cart line list scrolls; keep the
"Options · Ticket +" footer pinned. Do not move the total or Encaisser into the
cart and do not turn the editor into a dialog. Keep all money in three decimals
with "DT".
```

---

## Prompt D — price/discount editor variants

Use this when the goal is to **generate variants of the unfolded cart line and
find alternatives to unfolding**, not to polish the accordion. Paste it as one
message; Stitch can return six artboards in one generation.

```
Focus on one interaction only: editing a cart line's price and discount in
"Jazira Caisse". Today the line unfolds into a 238px inline panel. Treat that as
one option, not the answer.

Keep the existing screen: 1440x900, Calm palette, three columns, French copy, a
6-line cart, the Eau de Javel 5L line active at 5.800 DT, Total TTC 21.500 DT.
Generate 6 separate 1440x900 artboards, V1-V6, each with the edit state open on
the Eau de Javel line and the other five lines folded.

Start with a one-line list of 8 candidate placements for the editor. Then design
the 6 most structurally different. Do not submit six restyles of the same
accordion. At least three artboards must be variants of the unfolded line
itself: two-column, stepped (one field row at a time), and validation in the
footer; keep them <=174px tall. At least two must leave the line at <=110px.
The sixth can be either. Vary the unfolded line on field arrangement, where
Valider/Cancel sit, and how Conditionnement/Dupliquer/Consigne stay reachable.
Directions to beat, in any order:
- the right totals/keypad dock switches to "Prix / Remise" mode and reuses the
  numeric keypad;
- an anchored popover on the tag button (desktop) / bottom sheet (1024);
- the quantity row swaps to price + remise fields with check/cancel;
- a sticky 56-64px edit bar above "Options · Ticket +";
- the dock becomes a temporary line inspector;
- a command-palette / keyboard edit mode.

For every variant show the trigger (tag icon or tapping the price), the open
state, validation and a visible cancel. One tap to open, one to validate.
Validation must be an explicit gesture, but the control is free: a dedicated
"Valider" button, a keypad key, or a check action all count. Do not auto-commit
on blur or Enter, and do not turn typing into an instant total change. Keep
Conditionnement/UoM and Dupliquer reachable. Where a cashier edits a price or
adds a discount, show a small "approbation requise" hint. The active line,
Total TTC, Encaisser and the keypad must stay visible. Money is tabular
monospace, three decimals with "DT"; touch targets 44px.

Constraints: no new page, wizard, tab, dashboard, image or gradient; no modal
that hides the total or CTA. At 1024x768 the keypad and C stay fully visible.
Label each artboard "V1 — name" and add one line under it: density / touch /
error prevention. Do not redesign the rest of the screen.
```

### How to judge the variants

Score each 1–5 and reject anything that fails a hard gate:

| Criterion | Question |
| --- | --- |
| Density | How many complete cart lines stay visible at 1440? A non-unfold variant should cost at most one line; the compact unfold must stay ≤174px. |
| Reach | How many taps to open, change, validate and cancel? One tap to open, one to validate. |
| Commit | Is validation explicit (button, keypad key or check)? No auto-commit on blur/Enter, no half-typed price in the total. |
| Context | Do the active line, `Total TTC`, `Encaisser` and the keypad stay visible? |
| Error prevention | Is cancel obvious? Is the approval hint visible for a cashier edit? Are UoM and duplicate still reachable? |
| 1024×768 | Does the whole keypad, `C` and the total stay in the frame? |

Hard gates: no new page/modal that hides the total or CTA; no field beyond
price, remise, UoM, duplicate and consigne; no six accordions.

The natural first candidate is the **dock takeover**: the right dock already
owns the numeric keypad and shows `Quantité | Montant | Remise`, so reusing it
avoids a second numeric surface and keeps the cart dense. Treat it as the
baseline to beat, not the automatic winner.

---

## Appendix — historical full specification

> The appendix below describes the earlier inline-editor design. The shipped
> geometry and controls are documented in
> [`current-pos/README.md`](./current-pos/README.md); use the current renders.

Reference only; do not paste this into Stitch.

### Screen data

Six cart lines, one unit each. The Eau de Javel line has a container type and
shows the **Consigne prêtée** toggle; the other five are folded 94 px lines.

| Line | SKU / UoM | Unit price | Line total |
| --- | --- | ---: | ---: |
| Liquide Vaisselle Extra Dégraissant Pomme Verte 1L | 619100000005 · 1L | 3.100 DT | 3.100 DT |
| Nettoyant Sols Fraîcheur Lavande Sauvage 1L Flacon | 619100000009 · 1L | 2.900 DT | 2.900 DT |
| Gel Hydroalcoolique 70% Flacon Pompe Hygiénique 500ml | 619100000020 · 500ml | 4.500 DT | 4.500 DT |
| Eau de Javel Désinfectante Concentrée 12° Bidon 5L · **consigne** | 619100000002 · 5L | 5.800 DT | 5.800 DT |
| Nettoyant Vitres & Glaces Vaporisateur Pistolet 750ml | 619100000026 · 750ml | 2.800 DT | 2.800 DT |
| Javel Parfumée Citron Frais 1.5L Flacon Ergonomique | 619100000001 · 1.5L | 2.400 DT | 2.400 DT |

`Sous-total HT 18.068 DT` · `TVA 3.432 DT` · `Total TTC 21.500 DT`.

### Geometry

- 1440×900: header 61 px; workspace padding 12 px, gap 12 px; columns
  **622 / 450 / 320**; cards 148×131 (min height 112); folded cart line 94 px;
  the container row adds 52 px (44 px checkbox + 8 px margin); `Encaisser`
  238×48; total 36 px.
- Six lines plus the container row are 28 px taller than the cart viewport, so
  the line list scrolls; the sixth line sits at the fold. This is expected, not
  a clipped layout — keep the pinned `Options · Ticket +` footer.
- Unfolded price editor: the Eau de Javel line becomes **332 px** (94 px summary
  + 238 px editor/consigne). Inside: a 44 px `Conditionnement` select, a 44 px
  `Prix`/`Remise` row, a 44 px `Valider`/`Dupliquer` row and the 44 px
  `Consigne prêtée` row. It is an inline panel, never a modal; the cart scrolls
  and `Options · Ticket +` stays pinned.
- 1024×768: header 61 px; padding 10 px, gap 8 px; columns **268 / 420 / 300**;
  catalogue 2 columns × 130 px; `Encaisser` 218×48; total 30 px; the full
  keypad, `C` and `Valider` stay visible.
- Cart and dock are 16 px rounded panels with a 1 px border; the catalogue has
  no outer card.

### 1024×768 variant

Reference: [`current-pos/pos-main-calm-1024x768.png`](./current-pos/pos-main-calm-1024x768.png).
Generate it as a separate tablet pass, not in the same message as the desktop
screen.

- Same hierarchy, compressed. Header labels collapse to icons; the session and
  offline chips remain.
- Catalogue stays 2 columns — do not force 4 columns; long product names are
  truncated to two lines.
- Category pills may wrap to three rows.
- The cart and dock keep their internal scroll; `Total TTC`, `Encaisser`, the
  keypad and `C` are always visible.

### Theme

The POS default is **Calm**: graphite surfaces, muted teal accent. Do not use
the navy/emerald Lumina palette for this screen. A dark surface never uses pure
black; cards use a 1 px border instead of a shadow. Status is never colour-only
(`Rupture`, `Prêt hors-ligne`, `Encaisser`).

The other shipped themes are Lumina, Warm, Daylight (light) and Keycap; they
are separate generations. Calm shares the Lumina three-column layout.

### Acceptance checklist

- Three columns visible at 1440×900: catalogue, 6-line cart, totals/keypad
  dock. No page scroll.
- `Total TTC 21.500 DT`, `Encaisser`, the keypad and `C` visible at 1440×900
  **and** 1024×768.
- The centre cart has no totals and no primary CTA; only `Options · Ticket +`
  is pinned at its bottom.
- Six cart lines are readable; the Eau de Javel line shows the `Consigne
  prêtée` toggle and is visibly ringed as the active line.
- Every label is French with accents; every price has three decimals and `DT`.
- The reference set covers both states: all lines folded, and one line unfolded
  into the price/discount editor with the consigne toggle.
- No image, chart, gradient or extra navigation was added.
