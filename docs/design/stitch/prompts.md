# Stitch prompt playbook — Lumina POS

How to use this with Google Stitch (stitch.google.com):

1. **Create a project** and import the design system: use
   [`POS_MAIN_SCREEN.md`](./POS_MAIN_SCREEN.md) for the current Calm POS main
   screen, or `docs/design/stitch/DESIGN.md` for the Lumina system shared by the
   dialogs and the wider ERP. If the import is unavailable, paste the body of
   the file as the first message of the project.
2. **Attach the current screenshot** of the screen you are generating, and say
   it is a *structure reference only*. Stitch will otherwise copy the existing
   styling instead of applying the design system.
3. **Generate one screen per prompt.** Multi-screen prompts make Stitch average
   the layouts; one prompt per screen keeps density and hierarchy.
4. **Iterate with small, targeted prompts** ("only the cart rail", "only the
   bottom sheet"). Use *Generate variants* when you want directions, not when
   you want a fix.
5. **Treat the output as a visual reference, not code.** Stitch exports hex
   colors and its own React/Tailwind-ish markup; this repo needs the Lumina CSS
   variables, `useDialogA11y`, French wording, print CSS and the real component
   inventory. Bring the screens back here and they can be implemented against
   the existing components.

Write prompts in English (Stitch follows structure better), but require the UI
copy to stay in French. Keep the negative constraints at the end of every
prompt — they are what stops Stitch from turning the POS into a generic SaaS
dashboard.

> **2026-12-05 — main-screen layout superseded.** The POS now ships the
> three-column centre-cart shell (catalogue / cart / totals-keypad dock), and
> Calm is the default palette. **Prompt 0 below describes the retired 380 px
> right-hand rail: do not use it.** For the current main screen use
> [`POS_MAIN_SCREEN.md`](./POS_MAIN_SCREEN.md) with
> [`current-pos/pos-main-calm-1440x900.png`](./current-pos/pos-main-calm-1440x900.png).
> Prompts 1–8 remain valid for their dialogs, but their reference screenshots
> may still show the old rail dimmed behind the modal. The price/discount editor
> variant brief is **Prompt D** in that file; use it to explore alternatives to
> the inline unfold rather than polishing the accordion.

## Lessons from Reviews 01–03 (read before generating)

The first three Stitch attempts are strong visual references, but the composition
starts cart-heavy and the artboard is always taller than the target viewport.
Add these constraints to every generation:

- **Fill the frame.** 8 cards on a 900 px screen leaves half the catalogue empty;
  16 cards (4 rows at 1440) ends almost exactly at the footer top and reads as a
  full catalogue. 12 is still sparse.
- **Keep the total and CTA in the first viewport.** Say explicitly: "the design
  must fit 1440×900 without scrolling, with Total TTC and Encaisser visible."
  Stitch will still export a fixed 1024-high artboard; don't burn generations on
  it. Implement the shell with `h-dvh` and verify the footer.
- **One compact cart line, not a form.** Price/discount fields appear only in an
  inline edit state. Keep a dedicated delete action. 110 px is good; 184 px
  makes the cart dominate the screen.
- **Cart rail 380 px.** Stitch will widen it to 460–480 px and squeeze the
  catalogue.
- **Header one row at 1024.** Collapse utility labels to icons below 1280 px;
  status chips should be quieter than action buttons.
- **Accents may be ignored.** Stitch can copy ASCII from the prompt even when
  asked for accents. Plan a manual text pass: `Épicerie`, `Hygiène`,
  `Prêt hors-ligne`, `Périphériques`, `Yaourt Délice`, `Crédit`, `Détail`,
  `Unité`, `Quantité`.
- **Shortcut hints must match the real POS.** F1 search, F2 free item, F3 price,
  F4 customer, Ctrl+Entrée checkout, Ctrl+Maj+Entrée exact cash. Do not invent
  F9/F2 hints; they contradict the app.
- **A quantity keypad needs decimals and a UoM.** The cart accepts decimal
  quantities (`0.750 kg`, `1.5 L`). `Gros` means the wholesale price tier, not
  "large quantity", so do not title a keypad `Quantité en gros`.
- **This is a reference, not a prototype.** Do not judge the demo JS, missing
  state coverage or DOM semantics as defects; those are implementation inputs.

The full reviews are in
[`audit-01-main-screen.md`](./audit-01-main-screen.md),
[`audit-02-main-screen-v2.md`](./audit-02-main-screen-v2.md) and
[`audit-03-main-screen-v3.md`](./audit-03-main-screen-v3.md).

---

## Prompt 0 — main POS screen (historical; use `POS_MAIN_SCREEN.md`)

The prompt below generated the old two-column layout and must not be used for
new work. It is kept only as a record of the first pass.

```
Design the main screen of "Lumina Caisse", the point-of-sale app of a Tunisian
retail ERP. Desktop 1440x900, French UI with proper accents, dark theme matching
the imported Lumina design system. The whole screen must fit 1440x900 without
page scroll: "Total TTC" and the "Encaisser" CTA must be visible in the first
viewport.

Visual target: a calm professional instrument, not a consumer shopping app.
Deep navy #0B1326 background, layered navy surfaces, 1px borders, emerald
#4EDEA3 accents, no gradients, no glassmorphism, no neon, no product photos, no
illustrations. Dense but breathable. Emerald is reserved for prices, positive
states and the primary CTA.

Layout:
1. 64px top bar: square shop mark "C", shop name "Épicerie Jazira", cashier chip
   "Samir · Caisse", session chip "Caisse ouverte", subtle "Prêt hors-ligne"
   chip, then icon buttons: Services, Remboursement, Périphériques, Raccourcis,
   Back-office. At 1024px the header stays one 64px row; collapse utility labels
   to icons if needed.
2. Catalogue column: search field "Rechercher ou scanner… (F1)" with camera and
   "+" icon buttons; horizontal category pills "Tout", "Épicerie", "Boissons",
   "Frais", "Hygiène"; 4-column grid of 12 product cards filling the viewport.
   Card content: category overline and stock ("24 u", or "Rupture" in amber),
   2-line product name, price "3.200 DT" in emerald tabular numerals, small
   emerald "+" square. Cards are 112px minimum height, 12px radius, 1px border,
   no image.
3. Cart rail 380px wide: header "Panier (10)" with hold and clear icon buttons;
   customer row "Samir Trabelsi · DÉTAIL" with wallet and open debt; four compact
   cart lines (product name, "SKU - 1L", price-source badge, quantity stepper,
   line total); a compact "Remise globale (DT)" row; totals block "Sous-total HT
   31.597 DT", "TVA 19% 6.003 DT", "Remises -0.000 DT", then "Total TTC" in 32px
   emerald "37.600 DT"; full-width 52px primary CTA "Encaisser".

Use realistic Tunisian grocery data: Yaourt Délice 1L x2, Eau minérale 1.5L x6,
Pain complet x1, Huile d'olive 1L x1.

Constraints: 44px minimum touch targets; tabular numerals everywhere; money is
always three decimals with a space before DT ("12.500 DT", never "12.50 DT");
all labels in French with proper accents; one primary CTA; the total is always
visible in the first viewport; no page scroll at 1440x900; no horizontal scroll
at 1024px; no charts, no avatars, no marketing copy. Do not add fields or steps
that are not listed.
```

Generate 2–3 variants of this screen, pick one, then refine the cart rail
separately.

---

## Prompt 1 — product / variant picker

Attach the picker screenshot with the dimmed POS behind it.

```
Same Lumina POS design system. Design a centered modal, 640px wide, over the
dimmed main POS screen: choose a product variant before adding it to the cart.

Header: "Huile d'olive", subtitle "Epicerie - 3 variantes", 44px close button.
Body: three selectable variant rows, 64px tall:
- "0.5 L" - barcode 6191234500017 - "12.900 DT" - stock "42 u"
- "1 L" - barcode 6191234500024 - "24.900 DT" - stock "18 u" - selected, emerald
  border and check icon
- "5 L" - barcode 6191234500031 - "118.000 DT" - stock "Rupture", disabled
Each row shows the price per unit in tabular numerals and a unit label. Below
the list: quantity stepper "- 1 +" and unit selector "Litre".

Footer: secondary "Annuler", primary "Ajouter au panier - 24.900 DT".
No product photography, no description text, no ratings.
```

## Prompt 2 — checkout / tender

Attach the current checkout screenshot, cash state.

```
Same Lumina POS design system. Design a 560px checkout modal over the dimmed
POS: "Encaisser la vente".

Header: title, subtitle "10 articles - Ticket", close button. Top block:
"Total a payer" overline, "37.600 DT" in 40px emerald tabular numerals, and a
small line "dont TVA retenue 9.400 DT" in amber.

Tender tabs, 44px segmented pills, horizontally scrollable:
"Especes" (active), "Carte", "Cheque", "Traite", "Virement", "Mixte".

Cash panel: label "Especes remises", a 56px numeric input right-aligned showing
"40.000", quick amounts "Exact", "20", "30", "40", "50", and a highlighted row
"Monnaie a rendre" with "2.400 DT" in 24px emerald.

Compact summary list: "Sous-total HT 31.597 DT", "TVA 19% 6.003 DT", "Timbre
fiscal 1.000 DT", "Total TTC 37.600 DT" in bold. Sticky footer: secondary
"Annuler", primary 52px "Encaisser 37.600 DT".

Second state to show: "Mixte" tab active with cash "20.000", card "10.000",
credit "7.600", a wallet/credit section, and the same total. Keep every field
visible; do not collapse the tender details into a dropdown.
```

Also generate the blocked state: a warning strip "Caisse fermee" with an
"Ouvrir la caisse" button, primary CTA disabled.

## Prompt 3 — register session and blind close

Attach the open register and the close result screenshots.

```
Same Lumina POS design system. Design a 560px modal "Caisse & cloture" over the
dimmed POS, with two states in the same composition.

Open state:
- Header subtitle "CS-2026-0042 - Caisse 1", close button.
- Session card: "Ouverte le 03/12/2026 08:12", "Fond de caisse 200.000 DT",
  "Caissier Samir Trabelsi".
- Section "Mouvement d'especes": segmented "Entree" / "Sortie", amount input
  "50.000", reason input "Appoint monnaie", secondary button "Enregistrer le
  mouvement".
- Secondary full-width button "Ouvrir le tiroir-caisse".
- Warning-tinted section "Cloture - comptage a l'aveugle": explanatory sentence
  "Comptez le tiroir puis saisissez le montant physique. Le montant attendu et
  l'ecart ne seront reveles qu'apres validation.", 56px input "Especes comptees
  (DT)", notes field, amber primary button "Cloturer la caisse et produire le Z".
  There must be NO expected amount and NO variance visible in this state.

Closed state (post-confirmation):
- Success card "Session cloturee", then lines "Fond de caisse 200.000 DT",
  "Especes comptees 1 240.500 DT", "Attendu 1 238.000 DT", "Ecart +2.500 DT".
- Payments breakdown rows (Ventes, Total TTC, Timbre fiscal, Especes, Cheque,
  Traite, Virement, Carte, Portefeuille, Credit) with tabular amounts.
- "TVA figee" mini table and a secondary "Imprimer le rapport Z" button.

Keep it one vertical scrollable column, no tabs. The blind count must stay
blind in the first state.
```

## Prompt 4 — customer picker

```
Same Lumina POS design system. Design a 640px modal "Client" over the dimmed POS.

Header: title "Client", subtitle "Vente comptoir", close button. Search field
"Rechercher un client (nom, telephone, MF)". A pinned row "Client passager -
Vente sans compte" with a subtle arrow. Results list, 64px rows: customer name,
type badge ("DETAIL", "GROS", "REVENDEUR"), phone, wallet balance and open debt
in tabular numerals, selected row with emerald border and check. Footer:
secondary "Fermer", primary "Nouveau client".

Show 5 realistic Tunisian customer rows, one with a credit limit warning in
amber. No avatars, no photos.
```

## Prompt 5 — sale success

```
Same Lumina POS design system. Design a 480px success modal over the dimmed POS.

Centered emerald check icon in a tinted circle, "Vente enregistree", receipt
number "REC-C1-20261203-0042" in monospace caption, then "Monnaie a rendre"
overline and "2.400 DT" in 40px emerald. A compact recap: "Total TTC 37.600 DT",
"Especes 40.000 DT", "Client Samir Trabelsi". Three actions stacked: primary
"Nouvelle vente", secondary "Imprimer le ticket", ghost "Facture A4".

Quiet, celebratory but professional. No confetti, no illustration, no green
full-screen background.
```

## Prompt 6 — small dialogs (generate one per prompt)

Keep this skeleton and replace the body for each dialog:

```
Same Lumina POS design system. Design a compact 420px modal over the dimmed POS.
One vertical column, 16px padding, sticky header with title and close button,
44px inputs, one primary action at the bottom. No tabs, no illustrations.
Content: <see below>.
```

- **Article libre** — "Article libre": "Libelle" input (placeholder "Ex.
  Livraison, article divers..."), "Prix unitaire (DT)" numeric input, primary
  "Ajouter au panier".
- **Paniers en attente** — list of 3 held carts: time "10:42", item count,
  total, customer name, secondary "Reprendre", destructive trash icon; footer
  "Fermer".
- **Caissier** — "Caissier": select with "Samir Trabelsi (ADMIN)", 6-box PIN
  input, primary "Prendre la caisse".
- **Consultation prix** — search by name or barcode, result card with retail /
  wholesale / reseller prices, stock, secondary "Ajouter au panier".
- **Raccourcis clavier** — two-column list of keycaps and actions: F1 Rechercher,
  F2 Article libre, F3 Prix, F4 Client, Ctrl+Entree Encaisser,
  Ctrl+Maj+Entree Especes exactes, ? Raccourcis, Echap Fermer.
- **Peripheriques** — status rows for "Imprimante thermique", "Tiroir-caisse",
  "Scanner code-barres", "Imprimante A4", each with a green "Connecte" or amber
  "Non detecte" badge and a small "Tester" button.
- **File hors-ligne** — list of queued sales with time, total, status
  ("En attente", "Echec"), a "Synchroniser" primary, and an admin-only
  "Annuler" with reason.
- **Remboursement** — sale lookup, line items with refund quantity steppers,
  refund tender selector, reason field, total to refund in emerald, primary
  "Rembourser".
- **Scanner camera** — dark camera viewport with a centered scan frame, torch
  toggle, "Saisir le code manuellement" secondary action.

## Prompt 7 — mobile POS (390x844)

```
Same Lumina POS design system, phone layout 390x844, French UI.

Screen 1, catalogue: compact 56px header with shop mark, cashier and menu;
search field and camera button; category pills; 2-column product cards; pinned
bottom bar with "Total 37.600 DT" on the left and "Encaisser" primary on the
right; 4-item bottom navigation "Caisse", "Paniers", "Clients", "Outils".
Screen 2, cart bottom sheet opened: drag handle, "Panier (10)", customer row,
scrollable lines with 44px steppers, totals, sticky "Encaisser" button. The sheet
covers the screen from 48px below the top, rounded top corners, dimmed catalogue
behind.
Screen 3, "Outils" bottom sheet: 2-column grid of large buttons (Caisse / Z,
Remboursement, Paniers en attente, Article libre, Scanner camera, Prix, Services,
Consignes, File hors-ligne, Peripheriques, Raccourcis, Caissier).

Everything must remain thumb-reachable and 44px minimum. No hover-only actions.
```

---

## Refinement prompts (use after a generation)

- **Structure lock:** "Keep the layout, hierarchy and all controls identical.
  Only refine spacing, alignment, border contrast and type scale. Do not add or
  remove anything."
- **De-slop:** "Remove gradients, glows, oversized radii and decorative
  illustrations. Use only the Lumina tokens. Borders instead of shadows. Emerald
  only on prices, active states and the primary CTA."
- **Density pass:** "Increase information density: reduce paddings by 2px, align
  all amounts to a tabular grid, keep 44px touch targets. The screen must fit
  1024x768 without horizontal scrolling."
- **Money pass:** "Every amount must use exactly three decimals, a thin space
  and DT: 12.500 DT, 0.850 DT, 1 240.500 DT. Right-align amounts in lists. Use
  tabular numerals."
- **French pass:** "Translate every label, placeholder, empty state and error to
  French. Keep the exact wording provided. No English anywhere."
- **State pass:** "Generate the same screen in these states: empty cart, loading,
  offline mode with amber strip, API error banner, disabled register session."
- **Light theme:** "Recreate this exact screen with the Lumina light palette
  (surface #F6F8FB, on-surface #172033, primary #0F8A5F). Same layout and
  hierarchy."
- **Variants:** "Generate 3 variants of the cart rail only: compact, comfortable,
  premium. Keep the same tokens and all controls."

## Reject these in review

- `12.50 DT`, `12,5 DT`, `$`, `EUR`, or any non-3-decimal amount.
- English labels, lorem ipsum, invented extra steps or extra fields.
- Expected cash or variance visible in the blind-count state.
- Tender tabs replaced by a dropdown, totals hidden, CTA below the fold.
- Product photos, avatars, charts, dashboards, marketing copy, confetti.
- Pure black/white surfaces, glassmorphism, purple-blue SaaS gradients.
- Text below 11px, touch targets below 44px, color-only status.
- A mobile layout that hides the total or the checkout button.

## Screenshot checklist before uploading

- Desktop 1440x900 at 100% zoom, no browser chrome, no devtools.
- One screenshot per state (filled cart, empty cart, offline, error).
- Modals captured with the dimmed POS behind them, so Stitch keeps context.
- Mobile at 390x844, one screenshot per sheet.
- **Redact** real customer names, phone numbers, MF, device tokens and session
  identifiers. Use the demo shop and fictional customers.
- Name files `01-main-filled.png`, `02-checkout-cash.png`, ... so you can match
  them to the prompts above.

## Mapping the output back to this repo

| Design token | CSS variable | Tailwind class |
| --- | --- | --- |
| Surface | `--surface` `#0B1326` | `bg-surface` |
| Panel / cart rail | `--surface-container-low` `#131B2E` | `bg-surface-container-low` |
| Card / input | `--surface-container` `#171F33` | `bg-surface-container` |
| Border | `--surface-container-highest` `#2D3449` | `border-surface-container-highest/60` |
| Primary text / price | `--primary` `#4EDEA3` | `text-primary` |
| Primary fill | `--primary-container` `#10B981` | `bg-primary-container` |
| Muted text | `--on-surface-variant` `#BBCABF` | `text-on-surface-variant` |
| Error | `--error` `#FFB4AB` | `text-error` |
| Warning | `--warning` `#FFB95F` | `text-warning` |
| Headline font | — | `font-headline` (Plus Jakarta Sans) |
| Body font | — | `font-sans` (Inter) |
| Money | — | `font-mono` + `formatMoney` |

Stitch screens are references. Implementation still goes through the existing
components (`PosApp`, `PosCatalog`, `PosCartPanel`, `PosCheckoutModal`,
`PosRegisterModal`, ...), `useDialogA11y`, the 44px targets and the print
isolation rules. Do not paste exported Stitch markup into the repo.

---

## Prompt 8 — correction pass (after Review 03)

Use this on the v3 screen. It is a correction pass, not a feature pass.

```
Revise this Lumina POS screen. This is a correction pass, not a feature pass.
Keep the in-cart ×qty badges, the emerald in-cart border, the 380px cart, the
compact 110px lines, the 64px header and the quantity keypad. Do not add new
features or change the palette, typography, 12px card radius, 44px targets or
3-decimal DT amounts.

1. Frame
- Remove the fixed 1024px artboard. Use the viewport height (h-screen) and
  compose for 1440x900. The same layout must work at 1024x768.
- Pin the cart footer. "Total TTC" and "Encaisser" must be visible without
  scrolling at both sizes; only the cart lines scroll.

2. Catalogue
- Show 16 product cards, not 12. Add: Lait demi-écrémé 1L, Café moulu 250g,
  Farine 1kg, Shampooing 400ml.
- Use 3 columns at 1024 and 4 columns at 1440. At 1024 the cards are ~196px
  wide, so the in-cart badge and stock fit on one line without wrapping.

3. Header
- Keep one 64px row. Replace the utility icons: Services = content_copy,
  Remboursement = undo, Périphériques = devices, Back-office = dashboard.

4. Cart and shortcuts
- Remove the F9 and F2 shortcut chips from the buttons. Do not invent shortcuts.
- Make the fast action an icon-only 52px secondary button with the bolt icon and
  the tooltip "Encaissement rapide en espèces (Ctrl+Maj+Entrée)". Encaisser
  stays the only labeled primary action.
- Keep the in-cart badges; they must not overlap the stock at 1024.

5. Copy — apply exactly, preserving accents:
- Epicerie Jazira → Épicerie Jazira
- Epicerie → Épicerie
- Hygiene → Hygiène
- Pret hors-ligne → Prêt hors-ligne
- Peripheriques → Périphériques
- Yaourt Delice → Yaourt Délice
- Eau minerale → Eau minérale
- Beurre Delice → Beurre Délice
- Credit → Crédit
- Detail → Détail
- Quantite → Quantité
- camera → caméra
- Categories → Catégories
- Saisir quantite en gros → Saisir la quantité
- Diminuer la quantite → Diminuer la quantité
- Augmenter la quantite → Augmenter la quantité
- If the fast action keeps a label, "Vente rapide" → "Encaissement rapide".
- Remove "Finaliser la vente sans fenetre de paiement".
```

Then the keypad, separately:

```
Update the quantity keypad modal only. Keep its 320px width, 48px targets,
emerald display and Valider button.

- Title: "Saisie de la quantité", not "Quantité en gros".
- Add a decimal key (,) so quantities like 0.750 kg can be entered. A 4-column
  keypad is acceptable if the 3-column grid no longer fits, as long as the keys
  stay 48px.
- Show the UoM next to the display: "2 u" or "0.750 kg".
- Keep the current quantity prefilled when the modal opens.
- Fix accents in visible copy and aria labels: "Quantité",
  "pavé numérique", "Diminuer la quantité", "Augmenter la quantité".
- Do not add other new keys or change the modal width.
```

