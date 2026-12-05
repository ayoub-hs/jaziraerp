# Review 04 — Stitch main POS screen, v4

**Artifact:** `lumina_caisse_pos (4).html`.
**Scope:** UI reference for later implementation, aligned to the existing POS.
**Method:** read the markup; rendered at 1440×900 and 1024×768; measured the
composition; opened the quantity keypad.

---

## Verdict

Accepted as the main-screen visual reference. This is the first version that
looks finished: the catalogue is full, the header is calm and correct at both
widths, the cart is compact, and the copy is properly French. Stop iterating the
main screen; move to checkout/Z.

Two items remain, neither blocks using it as the reference:

1. The export is still a fixed 1024 px artboard, so the CTA is outside a 900 px
   viewport. This is an export limitation; the `h-dvh` implementation fixes it.
2. The quantity keypad still has no decimal key and no UoM.

## Fixed in v4

- Accents applied throughout the visible UI: `Épicerie`, `Hygiène`,
  `Yaourt Délice`, `Eau minérale`, `Crédit`, `Détail`, `Quantité`,
  `Prêt hors-ligne`, `Périphériques`. Only the search aria-label still says
  `camera`.
- 16 product cards, 4 rows at 1440; grid ends at y=676, aligning with the footer
  at 782.
- `md:grid-cols-3 xl:grid-cols-4`: 3 columns at 1024 (~196 px cards) and 4 at
  1440. The in-cart badge + stock now fit on one line at both widths.
- Header icons corrected: `content_copy`, `undo`, `devices`, `dashboard`.
- F9/F2 shortcut chips removed; the fast action is a 52 px icon-only bolt button
  with the exact-cash tooltip; `Encaisser` is the only labeled primary action.
- In-cart badges and emerald card borders still work and no longer crowd the
  stock at 1024.

## Remaining

### 1. Artboard height (export limitation)

The root is still `h-[1024px]`. At 1440×900 the footer is at 782–1024, total at
916, CTA at 960–1012; at 1024×768 the same. The full 1024-high design contains
the CTA, but it is outside the target viewport.

Do not regenerate for this. The v2 simulation still applies: changing the root
to the viewport height puts the CTA at 836–888 (1440×900) and 704–756
(1024×768), with 3 / 2 cart lines visible. Implement the shell with `h-dvh` and
`min-h-0`.

### 2. Quantity keypad

Title and accents are fixed, but the keypad still has only `0–9`, `C` and
backspace. It cannot enter `0.750 kg`, and it shows no unit. Add a decimal key
and the UoM next to the display. This can be a small follow-up pass or handled
in implementation; the rest of the keypad is consistent.

### 3. Minor polish (implementation-time)

- `Crédit: 120.000 DT` should be `Encours` for alignment with the app.
- `24 U` should be `24 u` (units are lowercase in French).
- `Remises -0.000 DT` is noise when zero.
- The `Détail` price-source badge is correct but repeated four times in
  lavender; neutral for RETAIL, color for Gros/Revendeur/Prix modifié.
- Four 16 px emerald line totals compete with the 32 px grand total; neutral
  line totals would sharpen the hierarchy.
- The search aria-label still says `Scanner par camera`.

## Measurements

```
1440x900: header 64, cart 380x960, grid 16 cards bottom 676,
          footer top 782, total 916, CTA 960-1012, root 1024.
1024x768: header 64, cart 380x960, grid 16 cards bottom 924 (scrolls),
          footer top 782, total 916, CTA 960-1012, root 1024.

Keypad: title "Quantité", display "2", keys 0-9 / C / backspace,
        no decimal key, no UoM.
```

## Next

Use v4 as the visual baseline. Generate the checkout and register screens next
(prompts 2–3), carrying over the 380 px cart, 64 px header, 16-card grid and
`Prix / remise` pattern. The register reference must preserve the blind count:
no expected cash or variance before confirmation.
