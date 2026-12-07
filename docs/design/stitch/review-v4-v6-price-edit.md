# Review — V4 row swap vs V6 dock takeover

**Files:** `v6_dock_prix_remise.html`, `v4_remplacement_ligne_quantit.html`
(attached Stitch exports).
**Method:** rendered both files at **1440×900** and **1024×768** with Playwright,
measured the page, dock, cart line and controls, and compared against the shipped
POS (`current-pos/pos-main-calm-1440x900.png`) and the Prompt D gates.

## Verdict

- **V6 (dock takeover) is the stronger idea. Advance it with fixes.** It keeps
  the cart line compact, reuses the one numeric surface the cashier already
  uses, keeps the line total/product context, and has the right Annuler/Valider
  model. Its artboard is not shippable yet: it overflows 900 by 124 px and
  breaks at 1024.
- **V4 (row swap) is a good 1440 keyboard/express mode, not the primary.**
  It is the densest edit state (112 px line) and has clear X/check buttons, but
  it leaves the dock in Quantité mode, needs a text keyboard, drops the line
  total/price-source context, and collapses at 1024 (Prix input **18 px**).
- **Both are blocked by two hard failures** (page height and 1024 layout) and
  both changed the catalogue from the POS card grid to a data table, which was
  outside the brief.

## Evidence

| Measurement | V6 | V4 | Target |
| --- | --- | --- | --- |
| Page height at 1440×900 | **1024 px** | **1024 px** | 900, no page scroll |
| Page height at 1024×768 | **1024 px** | **1024 px** | 768, no page scroll |
| Dock height | 963 px | 963 px | ≤815 at 900, ≤687 at 1024 |
| Keypad key height | **133 px** | **120 px** | 44–79 px |
| `Annuler` / `Valider` Y | 957 | 955 (`Valider la quantité`) | inside 900/768 |
| Active cart line height | 112 px | 112 px | ≤110 px |
| Line tag/trash icons (folded) | **32 px** | **32 px** | 44 px |
| `Ticket` / `Facture` | 44 px | **38 px** | 44 px |
| `Prix` input width at 1440 / 1024 | readout only | 114 px / **18 px** | usable at both |

Both pages have `scrollHeight: 1024` at both viewports. In V6, `C` ends at
`y=951` and `Annuler/Valider` start at `y=957`; in V4, `C` ends at `y=949` and
`Valider la quantité` starts at `y=955`. The 900/768 screenshots cut the commit
actions and part of the keypad.

At 1024 the grid uses `1.35fr / 1fr / 308px` instead of the POS
`268 / 420 / 300`: the cart becomes ~260 px, the catalogue table collapses into
vertical text, and V4's five-control row squeezes `Prix` to 18 px and clips the
check button.

Both also use Instrument Sans / Red Hat Mono / Wix Madefor Display instead of
Inter / Plus Jakarta Sans, and a teal `#7CD8B6` / `#43A182` close to but not
equal to Calm `#7CCBB8` / `#2F8F7A`.

## What is good

### V6

- The cart line stays **compact** and keeps the name, SKU, `5L`, `Détail`, unit
  price, quantity and line total.
- The dock header **`Édition · Eau de Javel 5L`** gives clear context.
- `Prix` / `Remise` / `Quantité` tabs + **`PRIX UNITAIRE 5.800 DT`** readout
  reuse the keypad instead of adding a second numeric surface.
- `Conditionnement`, `Dupliquer` and `Consigne` stay reachable in the dock;
  the consigne is correctly disabled for a passager sale.
- Total TTC, `Encaisser` and fast cash remain visible.
- The active line is ringed and its tag button is 44 px and highlighted.

### V4

- The row swap is genuinely compact: 112 px, close to the 110 px target.
- `Prix` sits on the line, so the cashier never loses the line being edited.
- The `Approb. requise` badge is in the right place (on the line).
- X/check are explicit commit/cancel controls, 44 px, one row.
- Conditionnement, duplicate and consigne stay on the line; the folded lines
  remain untouched.

## Blocking issues

1. **No 900/768 fit.** Both dock panels are 963 px tall with 120–133 px keypad
   keys. `Annuler/Valider` (V6) and `Valider la quantité` + `C` (V4) are below
   the fold. This fails the Prompt D hard gate.
2. **1024 is structurally wrong.** The POS needs `268 / 420 / 300`; both use a
   narrow cart and a wide catalogue table that collapses. V4's `Prix` input
   becomes 18 px, which is unusable.
3. **Catalogue drift.** Both replaced the 4-column product cards with a table
   (Article / Code-barres / Stock / Prix TTC). That was outside the brief and
   is the main reason 1024 looks broken. Keep the card grid for this test.
4. **Touch targets.** Folded-line tag/trash are 32×32; V4's `Ticket/Facture` are
   38 px. The line icons are the ones the cashier taps to start editing, so
   they must be 44×44.
5. **Approval hint is premature.** Both show `Approbation requise` /
   `Approb. requise` on open, before the price or discount changes. The app
   only shows the warning when a line is actually overridden or discounted.
   Use “peut demander une approbation” or show it after a change.

## V6-specific

- **Semantic mismatch:** `Quantité` is an exit from the editor, not a field mode
  like `Prix`/`Remise`. Keep `Prix` and `Remise` as the tab set; make
  `Quantité` a separate back/close action, or label it clearly.
- The utility row (`Attente`, `Ticket/Facture`, `Remise`) is removed in edit
  mode. That is acceptable for a temporary mode **only if** `Annuler` is always
  visible; it currently is not.
- The keypad is oversized: 133 px keys create the overflow. Use 44–56 px keys,
  `flex-1`, and hide the quick-quantity row at ≤820 px as the app does.
- The commit row should be a sticky footer **inside** the dock, above the fold,
  or move `Annuler/Valider` into the edit header. Do not put it after the
  keypad.

## V4-specific

- **Dual numeric surface:** the line has editable `Prix`/`Remise` inputs while
  the dock still shows `Quantité` mode and `Valider la quantité`. The active
  line says “price edit” while the dock says “quantity”; the keypad would
  change the wrong thing. This is the main conceptual flaw.
- **Keyboard dependency:** the fields are text inputs; on a touch POS the
  cashier needs an OS/hardware keyboard. If the shop has one, keep this as a
  keyboard/express mode; otherwise the fields must be read-only and driven by
  the dock keypad.
- **Lost context:** the active line drops the variant/UoM (`5L`), the
  `Détail` price-source badge and the **line total**. Only the unit price
  remains. Add them back; the cashier needs to see the line total while
  editing.
- **Replace vs add:** swapping out the quantity row means quantity cannot be
  changed without cancelling. Either accept that explicitly or keep the qty
  stepper in a second row (which pushes the line over 110 px).
- At 1024, stack the row (Cond + Prix + Remise on line 1, Annuler/Valider on
  line 2) or switch to the V6 dock/popover. The single 5-control row cannot
  fit 420 px, let alone 260 px.

## Recommendation

Advance **V6** as the primary pattern. It is the natural extension of the
existing `Quantité | Montant | Remise` dock and keeps the cart dense. Fix the
height and 1024 layout before another visual pass.

Keep **V4** as a secondary “keyboard / express” variant, not the touch default.
The one thing worth borrowing is the **inline row**: use it as a read-only
display of `Prix`, `Remise` and the line total while the dock keypad edits
them. That gives V6 the at-a-glance context of V4 without a second input
surface.

## Next-pass constraints

Copy these into the next Stitch prompt:

- `h-dvh`, no page scroll: 1440×900 and 1024×768. Cart list and keypad area may
  scroll internally; `Annuler/Valider` and `C` must always be visible.
- 1024 columns **268 / 420 / 300**; catalogue stays a 2-column card grid, not a
  table; cart 420 px.
- Keypad keys 44–56 px; hide the quick-quantity row at ≤820 px; dock ≤815 px
  at 900 and ≤687 px at 1024.
- **44×44** line tag/trash and `Ticket/Facture`.
- Keep the line name, variant/UoM, `Détail` badge, line total and active ring.
- Show the approval hint only after a changed price or discount.
- One active edit surface: if the line shows editable fields, the dock must not
  stay in Quantité mode.
- Use Calm tokens and Inter/Plus Jakarta Sans.
