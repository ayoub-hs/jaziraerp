# Review 03 — Stitch main POS screen, v3

**Artifact:** `lumina_caisse_pos (3).html`.
**Scope:** UI reference for later implementation, aligned to the existing POS.
**Method:** read the markup; rendered at 1440×900 and 1024×768; opened the
quantity keypad; measured the composition.

**Status:** v3 is a feature pass, not the v2 punch-list pass. The main-screen
composition is unchanged from v2 except for the new in-cart badges.

---

## Verdict

Two useful additions, one new semantic problem, and the same five open items
from v2. Treat v3 as an exploration of the in-cart state and a touch quantity
keypad, not as the final main-screen reference.

## New in v3

### Good: in-cart badges and card highlight

Cards that are in the cart now get an emerald border and a `×2` / `×6` badge,
and the badge updates with the quantity. This is a strong, useful link between
the catalogue and the cart; keep it.

**At 1024 it breaks the card header.** The badge and the stock compete for the
same row: `×6 48 u` wraps to `×6 48` / `U`, and the first row's cards grow to
122–128 px. At 1440 it fits (`×2 24 u`). This is another argument for three
columns at 1024, or for moving the badge to the card corner and keeping the
stock on its own line.

### Good idea, needs work: bulk-quantity keypad

A 320×426 modal, dark Lumina surfaces, 3-column keypad, 48 px keys, emerald
display, `Valider`. It is visually consistent and a sensible touch affordance.

Problems for this POS:

- **No decimal key.** The real cart quantity input is `inputMode="decimal"` and
  accepts `Number`, so weighed goods (0.750 kg, 1.5 L) are valid. This keypad
  can only enter integers. Add `,` / `.` or a decimal step.
- **No unit.** The modal shows the product name but not the UoM (`u`, `kg`,
  `L`). For a weighed product the number is ambiguous; show the unit next to the
  display.
- **Wrong title.** `Quantité en gros` means "wholesale quantity", and `Gros` is
  already the wholesale price tier in this app. Use `Quantité` or `Saisie de la
  quantité`.
- **It replaces a direct input.** The current cart lets the cashier type a
  quantity directly. If the keypad is adopted, keep it as an optional touch
  affordance, not the only way to set a quantity.
- **Accents.** `Quantite en gros`, `pave numerique` (aria).

### New problem: shortcut hints are wrong

The CTA now advertises `Encaisser F9`; the fast button advertises `F2`. The JS
also maps `F4` to hold. The existing POS uses:

| Action | Real shortcut |
| --- | --- |
| Search | `F1` |
| Free item | `F2` |
| Price lookup | `F3` |
| Customer | `F4` |
| Checkout | `Ctrl+Entrée` |
| Exact-cash sale | `Ctrl+Maj+Entrée` |

So `F2` would add a free item in the real app, `F4` would open the customer
picker, and `F9` does nothing. Either remove the hints from the reference or use
the real shortcuts. This is a visible content error, not a demo-JS detail.

---

## Still open from v2 (unchanged)

1. **Artboard is still 1024 px.** CTA at y=960–1012; below 900 and 768. The
   `h-dvh` simulation still fixes it (CTA 836–888 at 1440×900; 704–756 at
   1024×768).
2. **Accents still missing.** `Epicerie`, `Hygiene`, `Yaourt Delice`,
   `Eau minerale`, `Credit`, `Detail`, `Quantite`, `camera`.
3. **Twelve cards still leave the catalogue sparse.** Grid bottom 552 at 1440,
   inside an 832 px scroll area. Sixteen cards would end at 676, aligning with
   the footer top at 658.
4. **Four columns at 1024.** Cards are 144 px and names wrap; the in-cart badge
   now also wraps the stock. `md:grid-cols-3 xl:grid-cols-4` is the aligned
   choice.
5. **Icons unchanged.** Refund is still a left arrow (`keyboard_return`),
   devices is a printer (`print`), services is a receipt (`receipt_long`).

## Recommendation

Stop adding features to the main screen. Close the five base items first, then
take the in-cart badge and keypad into the component inventory:

- Keep the badge, but place it so it does not fight the stock at 1024.
- Keep the keypad only if it supports decimals and shows the UoM; otherwise use
  the existing direct quantity input.
- Remove or correct the `F9` / `F2` hints — they contradict the app.

After that, move to the checkout and register screens.

## Appendix — measurements

```
1440x900: header 64, cart 380x960, grid 12 cards bottom 552,
          footer top 782, total 916, CTA 960-1012.
1024x768: header 64, cart 380x960, grid 12 cards bottom 594,
          first-row cards 122, later rows 128, footer 782, CTA 960-1012.

Keypad: 320x426 at (560,237) in 1440x900; title "Quantite en gros";
        display "2"; keys 0-9, C, backspace; no decimal key; no UoM.
Badges: ×2 / ×6 / ×1 / ×1 on the four cart cards; at 1024 the
        badge + stock wraps ("×6 48" / "U").
CTA text: "Encaisser F9"; fast button: "Vente rapide F2".
```
