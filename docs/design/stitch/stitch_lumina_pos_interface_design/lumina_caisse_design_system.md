---
version: alpha
name: Lumina Caisse
colors:
  primary: "#4EDEA3"
  on-primary: "#003824"
  primary-container: "#10B981"
  on-primary-container: "#003824"
  secondary: "#C0C1FF"
  on-secondary: "#1B1B4B"
  tertiary: "#FFB95F"
  on-tertiary: "#3E2400"
  surface: "#0B1326"
  surface-container-lowest: "#060E20"
  surface-container-low: "#131B2E"
  surface-container: "#171F33"
  surface-container-high: "#222A3D"
  surface-container-highest: "#2D3449"
  on-surface: "#DAE2FD"
  on-surface-variant: "#BBCABF"
  outline: "#86948A"
  error: "#FFB4AB"
  on-error: "#690005"
  error-container: "#93000A"
  on-error-container: "#FFDAD6"
  success: "#4EDEA3"
  warning: "#FFB95F"
  info: "#93C5FD"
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
  numeric-lg:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: 800
    lineHeight: 36px
  numeric-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 700
    lineHeight: 20px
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

## Layout & Spacing

- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32 px. Component padding is usually
  12–16 px; gutters between cards are 10 px.
- Desktop reference viewport: **1440×900**. Must also work at **1024×768**
  landscape without horizontal scrolling.
- Top bar 64 px: shop identity, cashier chip, session status, offline status,
  utility icon buttons.
- POS main: fluid catalogue column + **380 px** cart rail on the right.
- Catalogue cards: 2 columns on phone, 3 on tablet, 4 on desktop; minimum
  height 112 px; 10 px gap.
- Cart rail: fixed header, scrolling lines, pinned totals + primary CTA.
- Phone: 4-item bottom navigation, a pinned total bar above it, cart opens as
  a near-full-height bottom sheet.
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

- **Primary button**: emerald fill `#10B981`, text `#003824`, 700–800, 12 px
  radius, 48 px tall. One primary action per screen.
- **Secondary button**: `#171F33` fill with a 1 px `#2D3449` border.
- **Destructive**: text/icon `#FFB4AB`, hover container `#93000A`; never a
  solid bright-red button unless the action is irreversible.
- **Inputs**: 44–48 px tall, `#060E20` background, 1 px border at 60%,
  12 px radius, 14 px text; numeric inputs are right-aligned and tabular.
- **Product card**: category + stock overline, 2-line product name, price in
  primary, small square "+" affordance. No product photography.
- **Cart line**: name, SKU/unit metadata, price-source badge, quantity stepper,
  line total. Editing a price or discount happens inline, not in a new page.
- **Tender tabs**: horizontal segmented pills (Espèces, Carte, Chèque, Traite,
  Virement, Mixte), 44 px tall, active = emerald container.
- **Totals**: label left, tabular amount right; `Total TTC` is the largest
  number on the screen, always visible.
- **Modals**: centered, max 512–640 px, sticky header with title and 44 px close
  button, scrollable body, sticky footer with the primary action. On phone they
  become bottom sheets.

### Component Kit files

Styled HTML sticker sheets in `components/`, with `<!-- COMPONENT: name -->`
comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`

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
