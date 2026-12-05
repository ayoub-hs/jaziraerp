# Audit 06 — Lumina colour comfort + POS ticket workflow

**Scope:** the Lumina theme and the current three-column POS (catalogue left,
cart centre, total/checkout/keypad right), including the classic rail on mobile.
**Method:** measured WCAG 2 contrast and OKLCH lightness/chroma for the current
tokens; walked the real ticket flow in the E2E POS at 1440×900 and 1024×768 with
a 5-line cart; inspected the handlers for add, edit, hold, checkout, close and
error states. This is an audit; no code was changed.

---

# Part 1 — Lumina colour comfort

## Current measurements

| Pair | Lumina dark | Lumina light | Note |
| --- | ---: | ---: | --- |
| `on-surface` / `surface` | **14.34** | **15.29** | Very high for body text |
| `on-surface-variant` / `surface` | 10.85 | 5.96 | Dark muted text is also very bright |
| `primary` / `surface` | 10.83 | **4.09** | Light fails AA normal text |
| `primary` / `surface-container` | 9.61 | **3.87** | Light fails AA normal text |
| `on-primary-container` / `primary-container` | 5.20 | 5.20 | Pass |
| `secondary` / `surface` | 10.85 | 7.43 | Pass |
| `tertiary` / `surface` | 10.88 | 4.72 | Pass |
| `warning` / `surface` | 10.88 | 4.72 | Pass |
| `error` / `surface` | 10.89 | 6.08 | Pass |
| `info` / `surface` | 10.26 | 6.30 | Pass |

OKLCH: dark primary is **L 0.81 / C 0.15** (H 162), on-surface **L 0.92**, surface
**L 0.19**. Light primary is L 0.56 / C 0.12.

## Findings

1. **Lumina light has a real AA failure.** `#0F8A5F` on the light surface is
   4.09:1 and on the light container 3.87:1. Prices and labels use `text-primary`
   at 12–14 px, so the light theme fails normal-text contrast. Darken the primary
   to about `#0B6B49` (or use `on-surface` for amounts and reserve primary for
   fills). This is a bug, not a taste issue.
2. **Lumina dark is over-contrasted for a four-hour shift.** Body text at 14.3:1,
   muted text at 10.9:1, and four accents at 10.2–10.9:1. That is legible, but
   near-white on navy plus a very bright mint total is the recipe for halation
   and afterimages. A 7–11:1 body range with a muted accent is calmer.
3. **The mint is on everything.** Prices, line totals, total, plus buttons,
   active category, session chip, icons. When every important number is the same
   bright green, the eye has no “look here” hierarchy. Keep emerald for the grand
   total and primary CTA; make normal amounts neutral/off-white.
4. **Four accent hues compete.** Mint/emerald, lavender, amber, pink, plus blue
   info. For long shifts use one primary (teal), one warning (amber) and one error
   (red). Make secondary a neutral, and use success as a muted teal.
5. **Error and warning are too close to the text colour.** Dark error
   `#FFB4AB` is a pale pink next to `#DAE2FD`; at a glance it reads as another
   muted label. Use a clearly red error and an icon/word.
6. **The blue-heavy dark surface is cool and high-energy.** A neutral graphite
   or warm graphite lowers the blue cast without losing the dark instrument feel.
7. **Small labels amplify fatigue.** 9–10 px overlines and 11 px metadata are
   readable for a minute, not four hours. Use 11–12 px minimum for secondary
   text, 13–14 px body, and keep 16 px for critical values.

## Three alternative palettes

Same semantic token names; replace the values. All key text pairs below pass
WCAG AA (4.5) and most are in the 7–14 range rather than 15+.

### A — Graphite Calm (recommended dark)

| Token | Hex | Contrast note |
| --- | --- | --- |
| surface | `#11151B` | neutral graphite |
| surface-container | `#1A2029` | panels/cards |
| on-surface | `#D5DDE7` | 13.36 on surface |
| on-surface-variant | `#A6B2C0` | 8.50 on surface |
| primary | `#7CCBB8` | muted teal, 9.67 on surface; C 0.08 |
| primary-container | `#2F8F7A` | CTA fill |
| on-primary-container | `#03120D` | 4.86 on fill |
| secondary | `#AAB4C7` | cool neutral, 8.77 |
| tertiary / warning | `#D9A45B` | muted amber, 8.21 |
| error | `#E08A86` | muted red, 7.11 |
| info | `#8FB8E8` | 8.88 |

Why: teal at roughly half the chroma of Lumina, off-white instead of near-white,
one accent family, neutral secondary. This is the best “keep the Lumina identity
but survive the shift” option.

### B — Warm Counter (evening / warm shop)

| Token | Hex | Contrast note |
| --- | --- | --- |
| surface | `#171412` | warm charcoal |
| surface-container | `#211D19` | warm panel |
| on-surface | `#E6DFD4` | 13.86 on surface |
| on-surface-variant | `#B3A799` | 7.78 on surface |
| primary | `#C9A66B` | warm sand, 7.99; C 0.09 |
| primary-container | `#8A6A34` | CTA fill |
| on-primary-container | `#FFF4DF` | 4.59 on fill |
| secondary | `#9FAE9C` | sage neutral, 7.87 |
| tertiary / warning | `#D98A4A` | 6.71 |
| error | `#DB8078` | 6.44 |
| info | `#9DB7D0` | 8.83 |

Why: removes the blue cast, feels warmer and less clinical; good for evening or
a wood-counter shop. Primary and warning are both warm, so always pair warning
with an icon/label, never colour alone.

### C — Daylight Paper (recommended light)

| Token | Hex | Contrast note |
| --- | --- | --- |
| surface | `#F3F1EB` | warm paper, not blue-white |
| surface-container | `#FCFBF7` | cards |
| on-surface | `#24272C` | 13.27 on surface |
| on-surface-variant | `#5C636C` | 5.38 on surface |
| primary | `#2C6E63` | deep teal, 5.29; C 0.07 |
| primary-container | `#2C6E63` | CTA fill |
| on-primary-container | `#FFFFFF` | 5.97 |
| secondary | `#5B6572` | slate, 5.24 |
| tertiary / warning | `#8A4B12` | 6.01 |
| error | `#A33A34` | 5.79 |
| info | `#2F5F9E` | 5.72 |

Why: a low-glare daylight theme for a bright shop, with a dark-enough primary
for AA text and no near-white surface.

## Colour recommendation

- **Fix the light primary now** (`#0B6B49` or darker). The current light theme is
  not AA for normal text.
- **Offer A as “Lumina Calm”** for the default dark POS; keep the current
  Lumina as an option, not the only dark.
- **Offer C as the light POS**, replacing the current blue-white light surface.
- **B is the warm alternative** for evening or a warm interior.
- In all variants: one accent, neutral amounts, teal only for total/CTA/active;
  keep error red and warning amber distinct; 11 px minimum labels.

A four-hour shift is not solved by colour alone: calibrated brightness,
20-20-20 breaks and a light option for daytime matter as much.

---

# Part 2 — Ticket workflow and components

## What works

- Scan adds directly with a beep; exact barcode/SKU search adds on Enter.
- A single-SKU/single-UoM card adds in **one click**; a family/variant opens a
  picker only when needed.
- Compact cart lines are **94 px**; 5 lines fit at 1440, 4 at 1024. Quantity,
  price/remise, UoM, stock origin and container details are in edit mode.
- Customer picker shows name/type/phone/wallet/debt; checkout shows wallet,
  credit limit and auto-fills “tout à crédit”.
- Checkout: tender tabs, quick cash, split validation, exact cash, high-change
  confirmation, admin approval inline.
- Blind close, cash movements, Z, held carts, refunds, offline queue, late-sync
  review, camera/lookup/hardware are all present.
- Options are a popover; the alert warning is an in-flow banner; the active line
  has a 2 px ring; 44 px targets; axe contrast 0.

## Ticket flow click map

| Task | Clicks (best case) | Notes |
| --- | ---: | --- |
| Scan item | 0 | Beep + notice; active line does not follow |
| Add simple card | 1 | Direct add |
| Add family/variant | 3 | Card → variant → add |
| Set quantity | 1 + typing | Stepper or input; keypad is 3+ |
| Customer | 2 | Customer row → picker → select |
| Cash sale | 3 | Encaisser → Exact/quick → confirm |
| Facture sale | 4+ | Options → Facture → Encaisser → confirm |
| Global discount | 2 | Remise → type; popover stays open |
| Price/UoM edit | 2–3 | Tag → edit → Valider |
| Hold / resume | 1 / 2 | Pause; Attente → Reprendre |
| Refund | 3+ | Refund → sale → lines/tender → confirm |

## P1 — friction and error risks

1. **The active line does not follow the last scan/add.** After adding five
   lines, the keypad still shows the first line. Changing quantity from the
   keypad can edit the wrong line. Set the active line to the added/updated line
   on every add, scan and edit; ring it; scroll it into view.
2. **New cart lines can be below the fold.** The cart does not auto-scroll; the
   only confirmation is a beep/notice. Scroll the active/new line into view and
   flash its ring.
3. **Errors auto-dismiss after 6 s.** Stock, credit, network and approval errors
   disappear before a distracted cashier reads them. Keep errors until dismissed
   or resolved; auto-dismiss only positive notices. The negative-stock warning
   also persists until the next add and is not dismissible; make it per-line or
   dismissible.
4. **Ticket/Facture is buried in Options.** Four clicks and an invisible fiscal
   state; the cashier can issue the wrong document. Add a visible, sticky
   `Ticket | Facture` chip in the dock total card (or a document button next to
   the CTA) and show a “Facture” banner on the cart.
5. **Credit limit is only visible at checkout.** The cart customer row shows
   wallet/encours but not the plafond. Show `Encours / Plafond` and an amber
   warning near/exceeded; prevent the checkout surprise.
6. **No undo for line removal or held-cart deletion.** Clear cart has undo;
   remove line and delete held cart do not. Add an 8 s undo toast or a confirm
   for lines above a threshold.
7. **Closing a register does not warn about the active/held carts.** A cashier
   can close with drafts/held carts and leave the next shift confused. Add a
   confirmation listing the active cart and held count.
8. **The 8 s sale timeout feels frozen.** Show “Enregistrement…” immediately and
   a “Mettre en attente locale” action after 3 s; queue the sale without waiting
   the full 8 s. Keep idempotency.

## P2 — fewer clicks and a clearer view

- **Context-aware keypad.** The right keypad only edits quantity. Add mode tabs
  `Quantité | Montant | Remise` and let the same display target the cash field
  during checkout, the global discount or the selected line price. This removes
  a lot of touch typing.
- **Pinned/recent/frequent products.** A cashier scans the same 20 items all
  day; a “Fréquents” row cuts search clicks. Keep it per device.
- **Quick quantity on cards** (`+1`, `+6`, `+12`) for water, bread, eggs; the
  reference bakery does this. One tap instead of card → add → stepper.
- **Duplicate/repeat line** and **line note** (“sans sucre”, “coupé en 2”).
  Useful for bakery/butcher; note prints on the ticket.
- **Stock on in-cart cards.** The `×qty` badge replaces the stock count, so the
  cashier cannot see the remaining stock of an item already in the cart. Show
  both, or a tooltip/second line.
- **Visible stock-origin indicator.** The “libre/facturé” split is hidden in the
  line edit; in ENABLED mode show a compact “2 libre · 1 à facturer” badge on
  the line. Fiscal-origin users need it at a glance.
- **Customer credit limit in the picker** (it is only in checkout) and a
  `Plafond` line in the cart customer block.
- **Held-cart delete confirm**; it currently deletes immediately.
- **Larger secondary text** (11–12 px) and a `aria-live="polite"` total/change
  announcement for low-vision users.
- **Shortcuts for hold/held/discount**: current F1–F4, Ctrl+Enter and
  Ctrl+Shift+Enter are good; add F5 hold, F6 held, F7 options/discount if they do
  not conflict with the browser.

## P3 — polish

- Cap the in-flow alert stack to 2–3 lines with a “voir plus” expansion; the
  banner now pushes the layout and a long stock warning can dominate the top.
- Add a keypad backspace next to `C`; 3-decimal quantities are easier to fix.
- Add cash rounding/denomination shortcuts if the shop uses them; current quick
  cash is Exact/5/10/20/50.
- Show the cashier name/session in the Keycap dock (the Caisse button is now
  visible, but the cashier identity is still in the tools sheet).
- Keep the option popover open only for the current task; close on `Échap` and
  on a successful `Facture`/delivery change if safe.

## Recommended order

1. Active line follows add/scan + auto-scroll.
2. Persist errors until acknowledged; make negative-stock warning dismissible.
3. Visible Ticket/Facture chip and facture state.
4. Credit-limit exposure in cart/customer.
5. Context-aware keypad (quantity/cash/discount).
6. Undo remove / held delete; close-register warning.
7. Recent/frequent products, quick quantity, line notes, duplicate line.
8. Colour: fix light primary; offer Calm/Daylight; one accent.

The biggest single UX win is **1+2** (knowing which line is active and seeing
it); the biggest error-prevention win is **3+4** (document mode and credit
limit).

---

## Implementation status — 2026-12-04

Implemented after the owner's “proceed all” decision:

- **P1.1/P1.2 — active line and auto-scroll:** every scan/add/duplicate sets
  the active line, scrolls it into view and keeps the 2 px ring. The quick-add,
  delivery and service paths use the same activation flag.
- **P1.3 — persistent errors:** only positive notices auto-dismiss after 6 s.
  Stock, credit, network, approval and data errors stay until closed; the
  in-flow stack is capped and scrollable. The negative-stock warning is now a
  per-line `Stock négatif` badge, and the document/stock-origin badges are
  visible without opening the edit state.
- **P1.4 — document state:** a sticky `Ticket | Facture` segmented control lives
  in the dock next to `Attente` and `Remise`. A facture shows a cart banner and
  the whole cart is readable without reopening Options; Facture is disabled
  offline.
- **P1.5 — credit exposure:** the cart customer block shows `Encours` and
  `Plafond`, with an amber `Plafond bientôt atteint` at 90 % and `Plafond dépassé`
  when debt + this ticket exceeds the limit. The picker also shows the plafond and highlights an exceeded one.
- **P1.6/P1.7 — undo and close guard:** line removal keeps an 8 s undo toast,
  held-cart deletion is a two-step inline confirm, and closing a register with
  an active or held cart shows the count and requires a second confirmation.
- **P1.8 — no frozen sale:** the checkout shows `Traitement…`, switches to
  `Enregistrement…` plus an explanation after 3 s, and a ticket falls back to
  the local outbox after 4 s instead of waiting 8 s. A facture keeps 8 s and is
  resolved through the existing checkout-intent path.
- **P2 — keypad and shortcuts:** `Quantité | Montant | Remise` tabs target the
  selected line; quantity offers `= 1 / 6 / 12` quick values. The keypad and
  cart still meet 44 px targets at normal heights; the quick row collapses at
  ≤820 px height so 1024×768 keeps the full keypad visible.
- **P2 — Favoris tab:** a per-device `Favoris` tab sits after `Tout` and before
  the categories. It is filled automatically by manual catalogue clicks only
  (card/picker/price lookup/text-search Enter); barcode, camera and exact-code
  scans never count. The old separate `Fréquents` row and its duplication are
  gone; the tab is capped at 12 products and persists locally.
- **P2 — repeat line and stock:** the line edit has `Dupliquer`; catalogue
  cards show `×qty · remaining stock` when an item is in the cart.
- **Global search:** a typed term ignores the active tab/category and searches
  the whole sellable catalogue. Typing switches the active tab to `Tout`;
  clicking a category clears the search and applies that category. Exact
  barcode/SKU entry and scans remain global.
- **P1.1 colour bug:** Lumina light primary is now `#0B6B49` (6.14:1 on
  surface, 5.81:1 on the container, 5.44:1 on container-high), so prices and
  labels pass AA at normal text size.
- **Themes shipped:** the per-device picker now offers five themes. `Calm` is
  the graphite/muted-teal default, `Lumina` remains the emerald classic,
  `Warm` is the warm-counter variant, `Daylight` is the paper-light palette,
  and `Keycap` keeps the tactile layout. Calm/Warm/Daylight reuse the
  Lumina centre-cart layout and fonts; only Keycap changes layout/typography.
  The picker is a focus-trapped dialog, pauses scanning, persists per device,
  and leaves the global `jazira_theme` untouched. A one-time versioned
  migration moves the old implicit Lumina default to Calm; Keycap/Warm/
  Daylight choices are preserved, and an explicit Lumina choice sticks.

Deliberately not shipped:

- **Line notes that print on the ticket** need a schema/payload/printing
  change; the current `description` snapshot is not a safe note channel.
- **Global cash field on the keypad during checkout** needs the modal keypad
  to share the dock state; the modal already has quick cash/change, so this is
  a later refinement.
- **F5–F7 shortcuts** conflict with browser refresh/history or need a product
  decision; F1–F4, Ctrl+Enter and Ctrl+Shift+Enter remain the supported set.
- **A full 11–12 px secondary-text sweep** is still open. The new document
  control and Favoris tab use 10–11 px to fit the 290–330 px dock/cards; the
  rest of the 9–10 px overlines are unchanged.

Verification for this status: `npm run build`; targeted Vitest for
`src/components/pos-v2` (84 tests across 19 files, including the new keypad
modes, favorites store and close guard); a 21-test POS/mobile/accessibility
batch passed in full, including the new `21-pos-favorites` spec. Earlier in the
session all 20 then-shipped Playwright specs were exercised; the 38-test POS
batch passed 37/38, the stock-origin test was updated to open the line edit
state and reran green, and the 23-test remainder batch passed in full. The
full Vitest run finished 1,651/1,654 with only the two pre-existing seed-count
assertions and the date-sensitive `SecurityTab` "Actif" assertion failing.
Visual probes at 1440×900 and 1024×768 confirmed no clipped keypad and no
horizontal overflow. A dedicated theme probe selected all five palettes,
confirmed persistence after reload and ran axe on the POS surface for each:
0 serious/critical violations, with screenshots at 1440×900 and 1024×768.

---

## Appendix — palette contrast details

```
Lumina dark: on 14.34, variant 10.85, primary 10.83, container-text 5.20,
             secondary 10.85, tertiary 10.88, error 10.89, info 10.26.
             primary OKLCH L .81 C .15; surface L .19; text L .92.
Lumina light: on 15.29, variant 5.96, primary 4.09, primary/container 3.87,
             container-text 5.20, secondary 7.43, tertiary 4.72,
             error 6.08, info 6.30.
A Graphite: on 13.36, variant 8.50, primary 9.67, container-text 4.86,
             secondary 8.77, warning 8.21, error 7.11, info 8.88.
B Warm: on 13.86, variant 7.78, primary 7.99, container-text 4.59,
             secondary 7.87, warning 6.71, error 6.44, info 8.83.
C Daylight: on 13.27, variant 5.38, primary 5.29, container-text 5.97,
             secondary 5.24, warning 6.01, error 5.79, info 5.72.
```
