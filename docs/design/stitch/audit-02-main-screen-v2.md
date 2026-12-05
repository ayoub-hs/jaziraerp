# Review 02 — Stitch main POS screen, revision 1

**Artifact:** `lumina_caisse_pos (2).html` (Stitch export, 12 cards, compact cart).
**Scope:** UI reference for later implementation, aligned to the existing POS.
Functional behaviour, demo JS and state completeness remain out of scope.
**Method:** read the markup; rendered at 1440×900 and 1024×768; measured the
composition; simulated the viewport-height fix; inspected the edit state.

**Status:** supersedes the composition findings of
[`audit-01-main-screen.md`](./audit-01-main-screen.md) for this revision.

---

## Verdict

A clear improvement. The revision fixed the cart density, the cart width, the
header at 1024 and the independent scroll regions. It is now a credible visual
target for the main POS screen.

Two acceptance criteria still miss: the artboard is still a fixed **1024 px**
canvas, so the CTA is outside a 900/768 viewport; and the French accents were
not applied despite being in the prompt. The first is a one-line shell fix in
implementation (verified below), the second is a manual text pass.

## What improved

| Check | v1 | v2 |
| --- | --- | --- |
| Cart width | 480 px | **380 px** |
| Cart line height | 184 px | **110 px** |
| Price/discount | always open | **hidden behind “Prix / remise”** |
| Remove line | decrement to zero | **trash button** |
| Product cards | 8 | **12** |
| Header at 1024 | 113 px, wrapped | **64 px, one row** |
| Scroll regions | page scroll | **catalogue + cart scroll independently** |
| CTA at 900 | below fold | still below (fixed 1024 artboard) |
| Accents | missing | still missing |

The compact line is the biggest win: the cart now reads as a POS cart, not a
form. The edit state expands to 181 px and scrolls, which is acceptable.

## Still to fix

### 1. The artboard is still 1024 px

The root is `h-[1024px] min-h-[1024px] max-h-[1024px] overflow-hidden`. At
1440×900 the CTA is at y=960–1012; at 1024×768 it is at y=960–1012 again, i.e.
192 px below the fold.

**Verified fix:** setting the root to the viewport height only (no other change)
puts the footer at 658–900 at 1440×900 and 526–768 at 1024×768:

| Viewport | Total TTC | Encaisser | Cart lines visible |
| --- | ---: | ---: | ---: |
| 1440×900 | 792 | 836–888 | 3 (4th scrolls) |
| 1024×768 | 660 | 704–756 | 2 (rest scrolls) |

So do not spend another Stitch generation on this. Implement the shell with
`h-dvh` and `min-h-0`; the design works. If the reference itself must look right
at 900, Stitch would need a 900-high artboard, which it does not reliably
produce.

### 2. Accents were not applied

Still `Epicerie Jazira`, `Epicerie`, `Hygiene`, `Yaourt Delice`,
`Eau minerale`, `Credit`, `Detail`, `Categories`, `quantite`, `camera`. The
browser title has `Épicerie` but the h1 does not.

Stitch ignored this part of the prompt. Edit the text layers manually in Stitch
(or fix in code). It is a copy pass, not a redesign.

### 3. Twelve cards still leave the catalogue half empty

At 1440 the grid ends at y=552 inside a 832 px scroll area; at 1024 it ends at
588 inside 576 px. The left column still has a large void.

A fourth row would balance it: **16 cards** (4 rows) end at **y=676**, almost
exactly the footer top at 658 in the 900-high frame. Sixteen is the sweet spot
for this composition; twelve is still sparse.

### 4. Four columns at 1024 is tight

At 1024 the cards are 144 px wide and several names wrap (`Couscous Diari 1kg`,
`Savon Jasmin 500ml`, `Tomate Sicam 800g`). The current POS uses 3 columns at
1024 and 4 at 1440. Restore `md:grid-cols-3 xl:grid-cols-4` for alignment; the
catalogue scrolls, so 16 cards at 3 columns is fine.

### 5. Icon-only header exposes the wrong icons

At 1024 the utility labels are hidden, which fixes the height — but the refund
action becomes a left arrow (`keyboard_return`, reads as “back”), devices becomes
a printer (`print`), and services becomes a receipt (`receipt_long`). Swap to
`undo`/`rotate_left`, `content_copy`, and `devices`/`print_connect`; they map
cleanly to the repo's lucide `RotateCcw`, `Copy`, `Wrench`.

### 6. Remaining polish

- `Détail` is the correct RETAIL price-source label, but four identical lavender
  chips add noise. Use a neutral badge for retail; reserve color for `Gros`,
  `Revendeur`, `Prix modifié`.
- Four 16 px emerald line totals compete with the 32 px grand total. Neutral line
  totals, emerald grand total.
- `Crédit: 120.000 DT` should be `Encours`; the customer block still has no
  “Changer” affordance.
- `Vente rapide` is not the existing fast path; the repo uses an icon-only
  exact-cash action. Align the label when implementing.
- `Remises -0.000 DT` is noise when zero.
- The inline editor updates live but has no `Valider` / “Prix modifié” state; the
  real cart needs both for price-override approval.
- `24 U` should stay `24 u`; only `Rupture` is flagged, no low-stock amber.

## Ready to use?

Yes — as the visual target for the main screen, with one small pass:

1. Manual text pass for accents.
2. Add 4 cards (16 total) and restore 3 columns at 1024.
3. Swap the three ambiguous header icons.
4. Optional polish from the list above.

Skip fighting the 1024 artboard; the `h-dvh` shell is the implementation answer.
After that, move to checkout and the register screen. Carry over the compact
380 px cart, the 64 px header and the `Prix / remise` edit pattern.

## Appendix — measurements

```
1440x900: root 1024, document 1024, header 64, cart 380x960,
          grid content bottom 552 (scroll area to 1024),
          first line 110, cart lines 583, footer top 782,
          total top 916, CTA 960-1012.

1024x768: root 1024, document 1024, header 64, cart 380x960,
          grid content bottom 588 (scroll area to 1024),
          first line 110, footer top 782, CTA 960-1012.

Simulated h-screen, 1440x900: footer 658-900, total 792,
          CTA 836-888, cart lines area 459 (3 lines visible).
Simulated h-screen, 1024x768: footer 526-768, total 660,
          CTA 704-756, cart lines area 327 (2 lines visible).

Edit state: first line 110 -> 181, editor visible, cart lines area 459.
```
