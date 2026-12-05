# Audit 05 — center-cart POS implementation

**Scope:** the new three-column POS at `lg+` for both themes: catalogue left,
cart centre, totals/checkout/keypad right.
**Method:** rendered the real POS in the E2E app at **1440×900** and
**1024×768** with a **5-line cart**, in Lumina and Keycap; opened the cart
options; exercised the keypad; measured element boxes and checked axe colour
contrast.

The screenshots include the E2E **update banner** (60 px) and a negative-stock
warning caused by the seeded clearance item; the banner is test-only, the
warning is a real POS state.

## Post-fix status (2026-12-04)

The P1 issues and the actionable P2s below have been fixed and re-measured with the same 5-line cart:

- The warning now renders in a **banner row above the grid**, not over the
  catalogue/cart. Search top 176 / cart top 175 at 1440, so the columns align.
- Cart lines are **94 px** (was 166). **5 lines visible at 1440**, **4 at
  1024**, in both themes. UoM, price/discount, stock origin and container
  details moved into the line edit state.
- Options open as a **popover over the cart**, not an inline panel: the line
  area stays 526/398/511/383 px; the overlay is 140 px with its own scroll.
  `Remise` opens it and focuses `Remise globale`.
- Keycap uses **2 catalogue columns at 1024** (and 3 at 1440); Lumina 2/4.
- Keycap has a visible **Caisse & clôture** button in the dock top; the theme
  and tools icons remain.
- The active line ring is 2 px; the Keycap warning token was darkened so the
  warning banner passes contrast.
- Axe colour-contrast with 5 lines + options open: **0 violations** in both
  themes.
- Ticket/Facture remains second-level, but the cart button now reads
  `Options · Ticket` / `Options · Facture`; no extra document chip was added,
  to keep the dock height.

Remaining intentional tradeoffs: the options popover covers the lower cart
while it is open (it no longer resizes it); mobile below `lg` still uses the
rail/drawer; the 1024 catalogue is 2 columns for both themes rather than the
Keycap reference's 3, for real product-name readability. The pre-fix findings
and measurements below are kept as the original audit record.

---

## Verdict

The three-column structure is right and the theme split is strong: Lumina reads
as the operational default, Keycap has a clear OLED/keycap identity, and the
right dock keeps the total, checkout and quantity keypad visible at both
resolutions.

It is not finished as a *dense* center cart. Cart lines are still **166 px**
tall, so only **3 of 5 lines** show at 1440 and **2 of 5** at 1024. The inline
options panel leaves **1 line** at 1024 when open. A workspace-level warning
also overlays the search/category and cart header. Those are the blockers.

## Scorecard

| Area | Rating | Note |
| --- | --- | --- |
| Three-column structure | 4.5 / 5 | Widths and column order match the references. |
| Theme identity | 4.5 / 5 | Lumina is consistent; Keycap is distinctive and readable. |
| Catalogue left | 3.5 / 5 | 4/2 cols Lumina, 3/3 Keycap; long names clamp hard at 1024. |
| Cart centre | 2.5 / 5 | Correct data, but not dense; inline options squeeze the lines. |
| Checkout/keypad right | 4.5 / 5 | Fits, 44 px+ targets, functional active-line keypad. |
| Accessibility | 4 / 5 | Axe contrast 0; warning overlay and active-line ring are weak. |
| Overall | **3.5 / 5** | Strong direction; fix density, overlay and options placement. |

## What works

- Lumina cart/dock widths **450/320** at 1440 and **420/300** at 1024; Keycap
  **460/330** and **380/290**. Exact reference widths.
- Right dock total, checkout CTA, `Attente`, `Remise` and keypad stay visible
  at both sizes; CTA and keypad targets are 48 px / 79–51 px.
- Keypad is functional: selecting a cart line rings it, digits replace the
  displayed quantity and `Valider la quantité` calls the real cart update.
- In-cart `×qty` badges and card edges use real cart quantities; Keycap uses the
  teal edge, Lumina the primary border.
- Keycap hides the global header at `lg+`, routes search into the cart, uses
  3 catalogue columns and the self-hosted Space Grotesk/JetBrains Mono.
- Mobile below `lg` still gets the rail drawer; the three-column layout does not
  try to squeeze onto a phone.
- Axe colour-contrast: **0 violations** in both themes with a cart line.

## P1 — fix before calling this done

### 1. A workspace warning overlays the top of the layout

**Observed:** a negative-stock warning (`Déodorant … passera en stock négatif`)
renders in the absolute `aria-live` overlay at the top of the workspace. At 1440
it covers the catalogue search and camera/plus/lookup buttons; at 1024 it also
covers the `Panier` header and the Keycap category bank.

The container is `pointer-events-none` (so some clicks pass through), but the
warning visually hides the exact controls the cashier needs to recover.

**Fix:** move the warning into a real banner row above the three columns (push
content) or a bottom toast; keep it out of the top-of-workspace overlay. If the
warning is product-specific, put it on the line/card instead of a global overlay.

### 2. Cart lines are 166 px — not dense

**Measured**

| Viewport | Line height | Lines area | 5-line cart visible | Options open |
| --- | ---: | ---: | ---: | ---: |
| 1440 Lumina | 166 | 568 | 3 | 2 |
| 1440 Keycap | 167 | 553 | 3 | 2 |
| 1024 Lumina | 166 | 440 | 2 | 1 |
| 1024 Keycap | 167 | 425 | 2 | 1 |

The reference line is roughly 90–105 px. Ours keeps an always-visible
`Conditionnement` select and `Prix / remise` button in a full row under every
line, plus the quantity row and header. That is why the centre cart shows only
two lines on tablet.

**Fix:** make the default line a single compact two-row card: name + unit price,
then quantity + line total + delete. Move UoM, price/discount, stock origin and
container details into an edit drawer/popover opened by `Prix / remise`.
A 100–110 px line would show 4–5 lines at 1024 and the full 5 at 1440.

### 3. The options panel shrinks the cart instead of overlaying it

The inline `Options · Ticket` panel is **215 px** tall in the current
configuration (Document, Export, Remise). At 1024 it leaves **one** cart line.
Adding delivery, export reference and TVA retention will make it taller; the
footer is `shrink-0` and not scrollable, so the line area approaches zero.

**Fix:** open options as a modal/sheet over the cart (it is a temporary task) or
make the footer a capped, scrollable panel. Do not let document/delivery
controls compete with the cart lines for the same fixed height.

## P2 — usability and fidelity

1. **Keycap hides all system entry points behind one hamburger.** The dock top
   has a palette and menu icon; the register, cashier, held carts, refund,
   hardware and back office are inside the tools sheet. Add a visible `Caisse`
   or cashier/session chip, or label the menu `Outils`, so a new cashier can
   find the register without guessing.
2. **Catalogue names clamp hard at 1024.** Lumina uses 2 columns at 130 px,
   Keycap 3 at 101 px; long product names ellipsize to two lines. This is
   readable for search-driven use but not for scanning. Keycap could use
   2 columns at 1024, or the cards could allow a third line / auto height.
3. **Lumina 1024 is 2 catalogue columns, not the reference's 3.** This is the
   one intentional deviation, made because 3 columns at 268 px cannot hold the
   real names and price+plus. Decide whether to keep usability or exact
   reference fidelity.
4. **Lumina cart/search tops are 14 px out of alignment.** Cart top 133,
   catalogue search top 147. Align the three columns to one top line.
5. **`Remise` opens the full options panel.** The label suggests a direct
   discount; the panel starts with Document/Export. Rename to `Options` or focus
   the `Remise globale` input when opened from that button.
6. **Active-line ring is only 1 px.** With five lines it is subtle. Use a 2 px
   ring or a left accent plus `aria-current`; keep the active line name under
   the keypad.
7. **Ticket/Facture is second-level.** `Options · Ticket` is a hint, but the
   facture switch is not visible on the main screen. The reference has no
   document control; consider a small document chip in the dock, or keep the
   Options label explicit.

## P3 — polish

- The E2E update banner consumes 60 px in these screenshots; real production
  without it will show a little more cart, but the 166 px line remains.
- Long test-product names are clamped; real grocery names are shorter. Re-audit
  with the real catalogue before changing card text rules.
- The total card pluralization is correct (`1 article` / `5 articles`).
- The Keycap `Remise` orange fill and the `Prix / remise` amber text now have
  proper contrast; axe is clean.
- The keypad has no backspace, only `C`; acceptable, but a backspace would be
  friendlier for 3-decimal quantities.
- The `Options` panel is theme-aware in both modes; no contrast issue.

## Comparison

| | Lumina center cart | Keycap center cart |
| --- | --- | --- |
| Identity | Calm, app-consistent; reads as the production default | Strong keycap/OLED identity; the palette the owner preferred |
| Header | 64 px global header with register/cashier/utilities | No header; shop/status/theme/menu in the dock |
| Catalogue | 4 cols at 1440, 2 at 1024 | 3 cols at 1440 and 1024 |
| Cart/dock | 450/320, 420/300 | 460/330, 380/290 |
| Fonts | Inter/Plus Jakarta | Space Grotesk/JetBrains Mono |
| Main weakness | 1024 catalogue deviation; 2–3 lines | Tool access hidden; 2–3 lines |
| Best for | Operations and back-office consistency | A tactile, distinctive till |

Both share the same P1 issues: warning overlay, 166 px lines, inline options.
Fixing those helps both themes equally.

## Recommended next pass

1. Move the warning out of the workspace top overlay.
2. Compact the default cart line; move UoM/price/stock/container into an edit
   drawer. Target 100–110 px.
3. Move options to a modal/sheet or a scroll-capped panel.
4. Add a visible `Caisse`/`Outils`/cashier entry in the Keycap dock.
5. Align the Lumina column tops and decide the 1024 catalogue column count.
6. Re-run the 5-line audit at 1440 and 1024; acceptance: 4+ lines visible at
   1024, 5 at 1440, options open without hiding the cart, no overlay on search.

## Appendix — measurements

```
1440 Lumina: cart 450x755, dock 320x755, lines 568, line 166,
             5 lines → 3 visible, options → 2; catalogue 4 cols, card 148x116.
1440 Keycap: cart 460x816, dock 330x816, lines 553, line 167,
             5 lines → 3 visible, options → 2; catalogue 3 cols, card 194x116.
1024 Lumina: cart 420x627, dock 300x627, lines 440, line 166,
             5 lines → 2 visible, options → 1; catalogue 2 cols, card 130x112.
1024 Keycap: cart 380x688, dock 290x688, lines 425, line 167,
             5 lines → 2 visible, options → 1; catalogue 3 cols, card 101x112.

Keypad key: 84x79 (1440), 77x48 (1024 Lumina), 74x51 (1024 Keycap).
CTA: 238x48 / 248x48 / 218x48 / 208x48; visible in all.
Options footer: 215 px in the current settings; cart scrollH == clientH
(no internal overflow), but the line area is compressed to 1–2 lines.
Axe colour contrast: 0 violations in both themes.
```

## Follow-up — 2026-12-04

The next pass was implemented and re-verified at 1440×900 and 1024×768:

- warning banner is in flow with a capped, dismissible stack;
- the default line is 94 px with an edit state for UoM/price/stock/container;
- options are a scroll-capped absolute popover above the footer;
- the Keycap dock has Caisse, Outils, theme and a sticky document control;
- Lumina aligns the catalogue top and uses 4/2 catalogue columns;
- 1024×768 keeps the full keypad and `C` visible by collapsing the quick
  quantity row and dock gaps at heights ≤820 px.

Axe colour contrast remained 0 in the tested flows. The per-device picker now
ships five themes: Calm (default), Lumina, Warm, Daylight and Keycap; Calm/Warm/Daylight
reuse the Lumina layout. The keypad has `Quantité | Montant | Remise` modes, a
per-line undo, a click-only `Favoris` tab, `Dupliquer`, stock-on-card and the credit
plafond; see
[`../pos-color-and-workflow-audit-2026-12.md`](../pos-color-and-workflow-audit-2026-12.md)
for the full implementation status. A backspace key remains a later polish item.
