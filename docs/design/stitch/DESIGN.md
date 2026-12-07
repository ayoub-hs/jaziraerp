---
version: alpha
name: Lumina Caisse
colors:
  primary: "#4EDEA3"
  secondary: "#C0C1FF"
  surface: "#0B1326"
  on-surface: "#DAE2FD"
  error: "#FFB4AB"
typography:
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 20px
    fontWeight: 700
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: 700
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 500
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 500
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: 700
  numeric-lg:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: 800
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

# Lumina Caisse

## Overview

Lumina Caisse is the point-of-sale surface of a Tunisian retail ERP. It is
used all day, standing up, on a 14" touchscreen, a 1024×768 tablet and a phone.
The feel is **calm, dense, precise, trustworthy** — closer to a professional
instrument than to a consumer shopping app. Dark is the default theme; a light
theme exists for daylight use.

The interface is in **French**, LTR. Prices are in **Tunisian Dinars** and always
show **three decimals** with a thin space before `DT`: `12.500 DT`, `0.250 DT`.
Numerals must be tabular so columns line up.

## Colors

Dark palette (default):

- **Surface** `#0B1326` — app background.
- **Surface container low** `#131B2E` — side panels, cart rail, modal footers.
- **Surface container** `#171F33` — cards, inputs, secondary buttons.
- **Surface container high** `#222A3D` — hover, pressed, chips.
- **Surface container highest** `#2D3449` — borders and dividers (use at 50–70% opacity).
- **On-surface** `#DAE2FD` — primary text.
- **On-surface variant** `#BBCABF` — labels, metadata, placeholders.
- **Outline** `#86948A` — input borders, separators when stronger contrast is needed.
- **Primary** `#4EDEA3` — prices, active icons, links, focus rings, key figures.
- **Primary container** `#10B981` — filled primary buttons (text `#003824`).
- **Secondary** `#C0C1FF` — customer/credit accents, informational highlights.
- **Tertiary** `#FFB95F` — discounts and delivery fee accents.
- **Error** `#FFB4AB`, error container `#93000A` — destructive actions, blocking errors.
- **Success** `#4EDEA3`, **Warning** `#FFB95F`, **Info** `#93C5FD`.

Light palette (only when asked for a light version):

- Surface `#F6F8FB`, surface container `#EEF2F7`, on-surface `#172033`,
  on-surface variant `#526172`, primary `#0F8A5F`, primary container `#10B981`,
  secondary `#4338CA`, tertiary `#B45309`, error `#B91C1C`.

Do not invent extra accent colors. Status must never rely on color alone:
pair it with an icon or a word (`Rupture`, `Stock faible`, `Caisse fermée`).

## Typography

- **Headlines** — Plus Jakarta Sans, 600–800. Screen titles 16–20 px.
- **Body / UI** — Inter, 400–600, 12–14 px. Nothing below 11 px except
  uppercase overlines at 10 px with letter-spacing.
- **Money** — Inter 700–800 with `font-variant-numeric: tabular-nums`.
  Cart total 32 px, change due 24 px, tender input 22 px, line price 16 px.
- **Overlines** — 10–11 px, uppercase, 700, +0.08em tracking, on-surface variant.

Use sentence case for labels and buttons. Only overlines are uppercase.

## POS themes

The POS ships five per-device themes (`jazira_pos_theme`): **Calm** (default,
graphite + muted teal), **Lumina** (navy + emerald), **Warm**, **Daylight**
(light paper) and **Keycap** (tactile, light/OLED). Calm, Lumina, Warm and
Daylight share the Lumina layout; Keycap has its own layout and fonts.

The tokens above are the **Lumina** palette used by the wider ERP and the
alternate POS theme. The shipped POS default is **Calm**: use
[`POS_MAIN_SCREEN.md`](./POS_MAIN_SCREEN.md) for its tokens and the current
main-screen prompt, and this file for the design-system rules shared by every
screen.

## Layout & Spacing

- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32 px. Component padding is usually
  12–16 px; gutters between cards are 10 px.
- Desktop reference viewport: **1440×900**. Must also work at **1024×768**
  landscape without horizontal scrolling.
- Top bar 61 px at desktop (a 44 px control row + 8 px vertical padding +
  1 px border): shop identity, cashier chip, session status, offline status,
  utility icon buttons.
- POS main at `lg+` is **three columns**: fluid catalogue, **centre cart** and
  a **right totals/keypad dock**. Lumina-layout themes use cart/dock widths of
  450/320 px at 1440 and 420/300 px at 1024; Keycap uses 460/330 and 380/290 and
  hides the global header at `lg+`.
- Catalogue cards: 2 columns on phone, 4 at 1440 and 2 at 1024 for the
  Lumina-layout themes (Keycap 3/2), 3 on smaller tablets; minimum height
  112 px; 10 px gap.
- Centre cart: header `Panier (n)`, scrolling compact lines, no totals or
  options footer. The customer picker, cart options and the primary CTA live in
  the right dock. Clicking a line opens the dock price editor; there is no line
  tag or duplicate action in the shipped POS.
- Right dock: customer picker above `TOTAL TTC`; total card; `Encaisser` + fast
  cash; optional delivery/VAT controls inline above the row (hidden at ≤820 px);
  the `Attente / Ticket | Facture / Remise` row (the `Remise` input expands
  above it); then the dock editor / keypad (`Prix | Remise | Quantité` when
  editing, `Quantité | Montant | Remise` otherwise) and `Valider`.
- Phone: 4-item bottom navigation, a pinned total bar above it, cart opens as
  a near-full-height bottom sheet. The three-column layout is desktop/tablet
  only.
- Minimum touch target: **44×44 px**. Primary CTA 48–56 px tall.

## Elevation & Depth

- Cards use a **1 px border** (`#2D3449` at 70%), not a drop shadow.
- Only modals and the mobile cart drawer get a shadow. The scrim is `#020617`
  at 50%.
- No glassmorphism, no neon glows, no decorative gradients, no oversized
  illustrations. A subtle 1 px inner highlight is acceptable.

## Shapes

- Inputs and small buttons: 12 px radius. Cards: 12 px. Modals: 16 px,
  bottom sheets on phone: 16 px top corners only. Pills: fully rounded.
- Do not mix sharp and rounded corners in the same view. Do not use radii
  above 16 px on rectangular surfaces.

## Components

- **Primary button**: Lumina emerald fill `#10B981` with `#003824` text; the
  Calm POS default uses `#2F8F7A` with `#03120D` text (see
  `POS_MAIN_SCREEN.md`). 700–800, 12 px radius, 48 px tall. One primary action
  per screen.
- **Secondary button**: `#171F33` fill with a 1 px `#2D3449` border.
- **Destructive**: text/icon `#FFB4AB`, hover container `#93000A`; never a
  solid bright-red button unless the action is irreversible.
- **Inputs**: 44–48 px tall, `#060E20` background, 1 px border at 60%,
  12 px radius, 14 px text; numeric inputs are right-aligned and tabular.
- **Product card**: stock overline (no category), 2-line product name, price in
  primary, small square "+" affordance. No product photography.
- **Catalogue list**: optional at ≥1280 px; whole-row 44 px add targets with
  name, code, stock and price. At 1440 the list layout is `473/557/362`; the
  cards and `268/420/300` remain below 1440 and at 1024.
- **Customer / facture card**: tier (Détail/Gros/Revendeur), MF, encours and
  plafond; the Facture tab is the B2B preset with a `B2B` chip. The facture
  total card shows goods TTC, stock facturé/à facturer, timbre, VAT retention
  and the net; the CTA carries the net. FAC is issued at print; BL stays
  separate; credit is a checkout tender.
- **Cart line**: compact 94 px in the centre cart — name plus a
  SKU/UoM/price-source/unit-price row; then the quantity stepper, the
  conditionnement select, the container-loan icon and the line total. The
  container icon sits next to delete; the conditionnement select sits next to
  quantity. Clicking the line summary opens the right-dock price editor; the
  mobile drawer keeps the inline editor because the dock is hidden there.
- **Tender tabs**: horizontal segmented pills (Espèces, Carte, Chèque, Traite,
  Virement, Mixte), 44 px tall, active = primary container. They live in the
  checkout modal; the dock uses the `Ticket | Facture` segmented control.
- **Totals**: label left, tabular amount right, in the **right dock**;
  `Total TTC` is the largest number on the screen and is always visible.
- **POS document scope**: the dock row owns `Ticket | Facture` and the held
  carts; there is no generic options popover. Export is hidden for now;
  deferred invoicing remains in the back office. The global `Remise` control
  expands above the row into an input plus `Valider`, so the total does not
  change until it is committed.
- **Numeric keypad**: 3×4 keys (`7 8 9` / `4 5 6` / `1 2 3` / `. 0 C`), 44 px
  minimum, monospace. Three modes (`Quantité`, `Montant`, `Remise`) and a
  full-width `Valider` action. The selected cart line is ringed in 2 px and its
  name is shown above the keypad.
- **Modals**: centered, max 512–640 px, sticky header with title and 44 px close
  button, scrollable body, sticky footer with the primary action. On phone they
  become bottom sheets.

## Do's and Don'ts

- Do keep every control that exists today; this is a visual upgrade, not a
  workflow redesign.
- Do keep French labels exactly as provided in the screen prompts.
- Do show `12.500 DT`, never `12.50 DT`, `12,5 DT` or `$12.50`.
- Do keep the blind cash count blind: never show expected cash or variance
  before the cashier confirms the counted amount.
- Do keep disabled states visibly disabled and explained on hover/focus.
- Don't use product photos, avatars, illustrations, charts or dashboards inside
  the POS.
- Don't replace tender tabs with a dropdown, don't hide the total, don't move
  the primary CTA below the fold.
- Don't use pure black `#000`, pure white text `#FFF`, or generic gray-blue
  Material colors; use the tokens above.
- Don't use more than one accent color per component.
