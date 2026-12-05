# Lumina POS — model library, sorted

36 Stitch models, rendered at **1440×900** and audited as UI references for the
existing POS. The library is now grouped by how close each model is to
implementation, not by Stitch's original flat order.

![All models](./00-all-models-preview.png)

Open any model directly:

```bash
xdg-open 00-baseline/lumina_caisse_pos/code.html
```

Each model is a self-contained `code.html` (Tailwind CDN + Google Fonts); there
are no local assets to break when moving folders.

## Verdict key

| Verdict | Meaning |
| --- | --- |
| **BASELINE** | The reference to implement first. Lumina tokens, 16 cards, 380 px cart, 64 px header, CTA in the first viewport. |
| **READY** | Same shell and tokens; can become a configuration/variant with minor changes. |
| **CONCEPT** | Custom palette or layout. Borrow one interaction idea; do not implement as-is. |
| **STYLE** | Visual/mood exploration (light, editorial, brutalist). Not a structural target. |

## Shortlist

1. **`lumina_caisse_pos`** — baseline. 16 cards, compact 380 px cart, CTA visible.
2. **`lumina_caisse_compacte`** — categories inline with search; the best fit for
   1024×768 and dense catalogues.
3. **`lumina_caisse_contraste_lev`** — high-contrast prices and amount on the CTA;
   best for a bright shop or accessibility.
4. **`lumina_caisse_tactile_large`** — three large cards and a bottom search bar;
   best for a 14" touchscreen with a short catalogue.
5. **`lumina_caisse_panier_gauche`** — three panes with an always-on numeric
   keypad and exact-cash shortcuts; the strongest quantity-heavy/touch layout.

Then, by need:

- **Large SKU catalogue / keyboard and scanner** → `lumina_caisse_liste_dense`.
- **Weighed goods / vrac** → `lumina_caisse_picerie`.
- **Bakery** → `lumina_caisse_boulangerie`.
- **Hardware / building materials** → `lumina_caisse_quincaillerie`.
- **Wholesale / carton–palette pricing** → `lumina_caisse_gros_demi_gros`.
- **Produce PLU / supermarket** → `lumina_caisse_supermarch`.
- **More air** → `lumina_caisse_a_r_e` (subtle variant of the baseline).

---

## 00-baseline

| Model | Verdict | Notes |
| --- | --- | --- |
| [`lumina_caisse_pos`](./00-baseline/lumina_caisse_pos/code.html) | **BASELINE** | The accepted main screen: 16 cards, 4 columns at 1440, 380 px cart, compact 110 px lines, in-cart badges, CTA visible. Implement this first. |

## 01-general-variants

Ranked by usefulness for the general retail POS.

| # | Model | Verdict | Best use / note |
| --- | --- | --- | --- |
| 1 | [`lumina_caisse_compacte`](./01-general-variants/lumina_caisse_compacte/code.html) | **READY** | Categories inline with the search row; denser header, more catalogue space. Best 1024×768 option. |
| 2 | [`lumina_caisse_contraste_lev`](./01-general-variants/lumina_caisse_contraste_lev/code.html) | **READY** | Larger, higher-contrast prices; CTA carries the amount. Best for bright shops and accessibility. |
| 3 | [`lumina_caisse_tactile_large`](./01-general-variants/lumina_caisse_tactile_large/code.html) | **READY** | Three large cards, bottom search/categories, cart right. Best for a 14" touchscreen. |
| 4 | [`lumina_caisse_panier_gauche`](./01-general-variants/lumina_caisse_panier_gauche/code.html) | **READY** | Cart left, catalogue centre, always-on keypad + exact-cash right. Best for bulk/quantity-heavy checkout; most novel layout. |
| 5 | [`lumina_caisse_liste_dense`](./01-general-variants/lumina_caisse_liste_dense/code.html) | **READY** | Table/list view with SKU, rayon, stock, prix, panier. Best for 1 000+ SKUs and keyboard/scanner workflows. |
| 6 | [`lumina_caisse_a_r_e`](./01-general-variants/lumina_caisse_a_r_e/code.html) | **READY** | Airier spacing than the baseline. Use only if the baseline feels cramped; otherwise redundant. |
| 7 | [`lumina_caisse_picerie`](./01-general-variants/lumina_caisse_picerie/code.html) | **READY** | Balance field (`0.750 kg`) and vrac categories; 12 cards. Best for weighed goods. |
| 8 | [`lumina_caisse_supermarch`](./01-general-variants/lumina_caisse_supermarch/code.html) | **READY** | Produce/PLU grid, cart left, fast-tender footer. Best for supermarket produce; specialized. |

## 02-vertical-variants

Lumina tokens and the same shell, adapted to a vertical.

| Model | Verdict | Best use / note |
| --- | --- | --- |
| [`lumina_caisse_boulangerie`](./02-vertical-variants/lumina_caisse_boulangerie/code.html) | **READY** | +1 / +4 / +6 quick-add, fournée and commandes chips. Excellent bakery flow. |
| [`lumina_caisse_quincaillerie`](./02-vertical-variants/lumina_caisse_quincaillerie/code.html) | **READY** | SKU/UoM list, pro customer, `Net à payer`. Excellent hardware/building materials flow. |
| [`lumina_caisse_gros_demi_gros`](./02-vertical-variants/lumina_caisse_gros_demi_gros/code.html) | **READY** | Unit / carton / palette pricing, invoice, 30-day credit. Excellent B2B wholesale flow. |

## 03-vertical-concepts

Custom palettes/layouts for the same verticals. Use for mood and domain ideas;
the READY variants above are the implementation path.

| Model | Verdict | Note |
| --- | --- | --- |
| [`concept_boulangerie_express`](./03-vertical-concepts/concept_boulangerie_express/code.html) | **CONCEPT** | Light bakery with ticket; the most complete light bakery direction. |
| [`concept_boulangerie_dor_e`](./03-vertical-concepts/concept_boulangerie_dor_e/code.html) | **CONCEPT** | Warm cream/orange bakery mood; less complete than `boulangerie_express`. |
| [`concept_d_p_t_gros_b2b_1`](./03-vertical-concepts/concept_d_p_t_gros_b2b_1/code.html) | **CONCEPT** | Dark B2B depot with price tiers; `lumina_caisse_gros_demi_gros` is the READY version. |
| [`concept_d_p_t_gros_b2b_2`](./03-vertical-concepts/concept_d_p_t_gros_b2b_2/code.html) | **CONCEPT** | Light B2B duplicate; palette experiment for the same flow. |
| [`concept_droguerie_vrac`](./03-vertical-concepts/concept_droguerie_vrac/code.html) | **CONCEPT** | Light bulk/cleaning assortment; niche category layout. |
| [`concept_picerie_terracotta`](./03-vertical-concepts/concept_picerie_terracotta/code.html) | **CONCEPT** | Warm grocery mood; useful palette, not Lumina. |
| [`concept_quincaillerie_atelier`](./03-vertical-concepts/concept_quincaillerie_atelier/code.html) | **CONCEPT** | Dark amber hardware workshop mood; `lumina_caisse_quincaillerie` is the READY path. |
| [`concept_quincaillerie_pro`](./03-vertical-concepts/concept_quincaillerie_pro/code.html) | **CONCEPT** | Dark list hardware variant; same flow as the READY hardware model. |
| [`concept_supermarch_express`](./03-vertical-concepts/concept_supermarch_express/code.html) | **CONCEPT** | Light fast-supermarket layout; 4-column produce grid. |
| [`concept_supermarch_flux`](./03-vertical-concepts/concept_supermarch_flux/code.html) | **CONCEPT** | Dark 4-column supermarket flow; incomplete tiles, useful category/flow idea. |

## 04-interaction-concepts

Borrow one interaction each. None should replace the baseline as-is.

| Model | Verdict | Idea worth taking |
| --- | --- | --- |
| [`concept_pad_tactile`](./04-interaction-concepts/concept_pad_tactile/code.html) | **CONCEPT** | Tablet three-pane: categories left, grid centre, always-on keypad right. Keypad has a decimal key. Strongest touch concept. |
| [`concept_comptoir_dual_screen`](./04-interaction-concepts/concept_comptoir_dual_screen/code.html) | **CONCEPT** | Cashier view + light customer-facing display. Strong if dual-screen hardware is planned. |
| [`concept_kanban_tickets`](./04-interaction-concepts/concept_kanban_tickets/code.html) | **CONCEPT** | Three-ticket queue with "reprendre ce ticket". Strong for busy counters and held carts. |
| [`concept_cam_ra_scan_ia`](./04-interaction-concepts/concept_cam_ra_scan_ia/code.html) | **CONCEPT** | Camera/AI detection cards with confidence, confirm/add, and a manual search fallback. Future scanner workflow. |
| [`concept_command_palette_os`](./04-interaction-concepts/concept_command_palette_os/code.html) | **CONCEPT** | Terminal-style command palette (`F1`, `F12`, `/hold`, `/50dt`). Power-user keyboard flow; not touch-first. |
| [`concept_flux_command`](./04-interaction-concepts/concept_flux_command/code.html) | **CONCEPT** | Command/flow layout; check for checkout-flow ideas. |
| [`flux_command_catalogue_d_abord`](./04-interaction-concepts/flux_command_catalogue_d_abord/code.html) | **CONCEPT** | Catalogue-first flow. |
| [`flux_command_ligne_express`](./04-interaction-concepts/flux_command_ligne_express/code.html) | **CONCEPT** | Express-line flow. |
| [`flux_command_multi_tickets`](./04-interaction-concepts/flux_command_multi_tickets/code.html) | **CONCEPT** | Multi-ticket + cart flow. |
| [`concept_terminal_quantique`](./04-interaction-concepts/concept_terminal_quantique/code.html) | **CONCEPT** | Dark terminal/keypad mood; style-forward, not a baseline. |

## 05-style-concepts

Visual/mood explorations. Keep the ideas, not the layouts.

| Model | Verdict | Idea |
| --- | --- | --- |
| [`concept_daylight_tactile`](./05-style-concepts/concept_daylight_tactile/code.html) | **STYLE** | Light theme with very large cards; useful direction for daylight mode. |
| [`concept_ditorial_suisse`](./05-style-concepts/concept_ditorial_suisse/code.html) | **STYLE** | Swiss/editorial typography and asymmetry. |
| [`concept_horizon_console`](./05-style-concepts/concept_horizon_console/code.html) | **STYLE** | Dark console composition. |
| [`concept_ticket_brutaliste`](./05-style-concepts/concept_ticket_brutaliste/code.html) | **STYLE** | Light brutalist ticket; strong personality, low fit with Lumina. |

---

## Audit notes

- All 36 models were rendered at 1440×900. The 12 Lumina models were inspected
  at full size; the other concepts were classified from their renders and
  metadata.
- All 12 Lumina models also render at **1024×768** with a 64 px header, no
  horizontal overflow and the primary CTA inside the viewport (measured).
- The 12 Lumina models share the token set in
  [`./lumina_caisse_design_system.md`](./lumina_caisse_design_system.md):
  64 px header, 380 px cart, dark navy surfaces, emerald primary, 3-decimal DT.
- The 24 concepts use custom palettes and/or layouts. Treat them as idea
  sources, not as implementation specs.
- Every `code.html` is self-contained; the only external dependencies are the
  Tailwind CDN and Google Fonts. There are no local assets to break when moving
  folders.
- This is a visual audit, not an interaction/JS audit: demo buttons, hardcoded
  data and prototype calculations are not evaluated.

The raw render metadata is in `_audit-metadata.json` (screen size, colours,
card counts, grid columns, dialogs, money-format counts).
