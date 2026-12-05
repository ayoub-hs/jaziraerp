# Review 01 — Stitch main POS screen (visual reference)

**Artifact:** `lumina_caisse_pos (1).html` (Stitch export, single screen).
**Scope:** this is a **UI example**, not a working screen or an implementation
spec. It will be translated into the existing POS later, aligned to the real
components and behaviour. Functional completeness, state coverage, demo JS
correctness and production readiness are **out of scope** for this review.

**Method:** read the markup; rendered it in Chromium at **1440×900** and
**1024×768**; measured the composition. No behaviour testing.

---

## Verdict

Strong visual direction, one composition pass away from being a useful north
star. The Lumina dark palette, type scale, product cards and 3-decimal money
treatment are right and worth keeping.

The issue is balance, not functionality. The cart rail is **1193 px tall** while
the catalogue content ends at **428 px** (1440) / **633 px** (1024). Most of the
left column is empty, the right column is a long form, and the total + CTA fall
outside a 900-high frame. As a reference it reads "cart-heavy checkout form",
not "balanced point of sale".

## Rating (visual, subjective)

| Area | Rating | Why |
| --- | --- | --- |
| Visual language / tokens | 4.5 / 5 | Exact palette, good type hierarchy, no generic SaaS slop. |
| Composition / balance | 2.5 / 5 | Catalogue half empty, cart dominates, CTA outside the first frame. |
| Cart density | 2.5 / 5 | 184 px lines, three permanent form fields; only ~2.4 lines fit at 900. |
| Alignment with current POS | 3.5 / 5 | Same shell and cards, but wider cart and a different line-editing model. |
| Copy / polish | 3.5 / 5 | Right vocabulary, missing accents, a few semantic slips. |

---

## Keep

- Dark Lumina surfaces and the emerald accent; it matches `DESIGN.md`.
- Product card composition: overline, two-line name, price, "+" affordance.
- Typography: Plus Jakarta Sans headings, Inter body, tabular numerals.
- Realistic Tunisian grocery data and consistent `12.500 DT` formatting.
- Calm, professional tone: no photos, gradients, charts or illustrations.
- 44 px targets on real controls and good contrast.

---

## Fix before using it as the reference

### 1. Rebalance the frame

At 1440×900 the product grid ends at y=428; the cart rail runs to y=1257. Below
the second row there are ~470 px of empty catalogue while the cart keeps going.
The page is 1257 px tall, so the composition is a tall right-hand form next to a
short grid.

**Options:** show 12–16 cards (or enough rows to fill the canvas), or constrain
the whole design to the viewport and let the catalogue scroll. Either is fine;
the current half-empty column is not. This is the single biggest visual issue.

### 2. Put the total and CTA in the first frame

**Measured**

| Viewport | Total TTC top | Encaisser top |
| --- | ---: | ---: |
| 1440×900 | 1141 | 1189 |
| 1024×768 | 1190 | 1238 |

The design is composed on a 1024+ artboard; at 900 the primary action is below
the fold. For a reference that will be translated to `h-dvh`, decide the target
height explicitly (900 or 1024) and compose the footer inside it. A POS
reference should show its total and primary action in the hero frame.

### 3. Compact the cart line, show edit as an alternate state

Each line is 184 px because Pack / P.U. / Remise are always open. That makes the
cart a form and leaves room for only ~2.4 lines at 900 px. The current POS shows
a compact line and reveals price/discount only after "Prix / remise" is tapped.

For the reference, show **both**: the compact default line, and one small
alternate frame of the same line in edit mode. That preserves the nice inline
editing idea without letting it dictate the whole cart's density.

### 4. Lighten the header and keep it one row

At 1024 the header wraps to **113 px** because nine bordered 44 px controls are
all visible. Status chips ("Samir", "Caisse ouverte", "Prêt hors-ligne") and
actions ("Services", "Remboursement") also look identical.

Make status quieter than actions (dot + text, or borderless), and collapse
Services/Remboursement to icons below 1280. The header should read as one calm
64 px bar, not a row of equal-weight buttons.

### 5. Decide the cart width

The rail is **480 px** at 1440 and **460 px** at 1024; the current POS uses
**380 px**. The wider rail squeezes the catalogue (532 px at 1024) and
contributes to the cart-heavy feel. If the wider rail is an intentional
exploration, keep it and say why; otherwise bring it back to 380–400.

---

## Polish

- **French accents.** `Epicerie`, `Hygiene`, `Pret hors-ligne`, `Yaourt Delice`,
  `Eau minerale`, `Credit`, `Detail`, `Unite`, `Quantite`, `camera`,
  `Categories`. The document title already has `Épicerie`, so the h1 looks
  inconsistent. This is partly a seed-prompt artifact (ASCII copy), not a Stitch
  limitation.
- **Icons.** `keyboard_return` for "Remboursement" reads as a back arrow;
  `print` for "Périphériques" reads as "Print"; `receipt_long` for "Services"
  reads as receipts. Use icons that match the action, then map them to lucide.
- **"Détail" chips.** The label is the correct RETAIL price source
  (`PRICE_SOURCE_LABELS.RETAIL`), but all four lines are retail and the same
  lavender chip repeats on every line. Use a neutral badge for the default
  retail source and reserve color for `Gros`, `Revendeur` or `Prix modifié`.
- **Emerald line totals.** Four 16 px emerald line totals compete with the 32 px
  grand total. Keep the grand total as the only large emerald figure; line
  totals can be neutral.
- **Customer row affordance.** It is a static card with a badge icon; it does
  not read as "tap to change customer". Add a chevron / "Changer".
- **Copy semantics.** `Crédit: 120.000 DT` should be `Encours`; "Vente rapide"
  is not an existing path (the real one is exact-cash). `24 U` should stay
  `24 u`; `Remises -0.000 DT` is noise when zero.
- **Low stock.** Only `Rupture` is amber; 9 u / 12 u cards are not flagged.
- **Family cards.** Cards are one SKU each. The real catalogue groups variants
  and shows "N variantes". Not a visual defect, but the reference should
  eventually show that card shape so the family picker is represented.

---

## Alignment notes (not defects)

- This is a **ticket-only, detail-customer, no-delivery** happy path. The
  Ticket/Facture switch, timbre, retention, export, delivery, container loan and
  approval states are intentionally out of scope for the reference; they will be
  added during implementation.
- The demo JS (pack selector, totals, clear) is **not** a behaviour spec. Do not
  port it; use `posCart`, `computeSaleLineTax` and `formatMoney`.
- The card markup and DOM semantics are illustrative. Implementation will use
  the existing `PosCatalog` / `PosCartPanel` components; visual contrast and
  target sizes are fine.
- The reference is a **safe visual refresh**, not a new interaction model. The
  only structural idea is the always-open line editor, and that is the part
  costing density. If you want a bigger upgrade, the product grid and checkout
  flow are where to explore next.

---

## Revision prompt (visual only)

```
Revise this Lumina POS screen as a visual reference, not a functional prototype.

1. Rebalance the composition for 1440x900: fill the catalogue with 12-16
   product cards so the left column is not empty below the second row. Keep the
   cart rail at 380px.
2. Bring the cart totals and "Encaisser" into the first frame. Total TTC and the
   CTA must be visible without scrolling at 1440x900 and 1024x768.
3. Show the cart line in its compact default state: name, SKU/unit, price badge,
   quantity stepper, line total, delete icon. Add one small alternate frame of
   the same line in "Prix / remise" edit mode instead of keeping all three
   fields open on every line.
4. Lighten the top bar: status chips quieter than action buttons; collapse
   Services and Remboursement to icons at 1024 so the header stays one 64px row.
5. Restore French accents: Épicerie, Hygiène, Prêt hors-ligne, Yaourt Délice,
   Eau minérale, Crédit, Détail, Unité, Quantité, caméra, Catégories.
6. Keep 44px targets, 12px card radius, tabular numerals and 3-decimal DT.
```

Do not ask Stitch for the fiscal/module controls in this pass. Add those in code
against the real cart state machine.

---

## Appendix — composition measurements

```
1440x900: document 1257, header 64, cart rail 480x1193,
          product grid bottom 428, first cart line 184,
          cart footer top 999, total top 1141, checkout top 1189.
1024x768: document 1306, header 113 (wrapped), cart rail 460x1193,
          product grid bottom 633, first cart line 184,
          cart footer top 1048, total top 1190, checkout top 1238.
```
