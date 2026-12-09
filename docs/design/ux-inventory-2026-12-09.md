# UX inventory and Phase 0 wireframes

**Date:** 2026-12-09  
**Scope:** POS desktop/tablet/mobile, back office, approval/exception/pack onboarding  
**Status:** Phase 0 design baseline; not a usability sign-off  
**References:** [`docs/design/stitch/POS_MAIN_SCREEN.md`](stitch/POS_MAIN_SCREEN.md), [`docs/design/stitch/current-pos/README.md`](stitch/current-pos/README.md)

UX is a workstream, not a polish phase. This file is the screen/state inventory
and the low-fidelity prototype for the first high-risk flows. It is updated when
a flow ships, not when it is designed.

## 1. Current screen inventory

| Area | Route / component | Role | Viewports | Primary action | Existing states / tests |
|---|---|---|---|---|---|
| POS catalogue | `/` → `PosV2` / `PosCatalog` | CASHIER+ | 1440, 1280, 1024, 768, 384 | Add a SKU | cards/list, Favoris, global search, 100-card cap, empty/loading/offline |
| POS cart | centre rail / mobile drawer `PosCartPanel` | CASHIER+ | 1440→384 | Select line / change qty | active line, conditionnement, consigne, discount, hold |
| POS dock | `PosCenterDock` | CASHIER+ | 1440→1024 | `Encaisser` | customer, totals, stock split, timbre/retention, `Ticket | Facture`, keypad `Quantité | Prix | Remise` |
| Checkout | `PosCheckoutModal` | CASHIER+ | all | `Valider` / exact cash | tenders, split, credit, wallet, approval PIN, offline queue |
| Cashier session | `PosCashierModal` | CASHIER+ | all | Open session | profile/PIN, device token note |
| Register | `PosRegisterModal` | CASHIER+ | all | Open / close / X / Z | blind count, cash in/out, late close, backup result |
| Refund / avoir | `RefundModal` | CASHIER (own), ADMIN/MANAGER (over-cash) | all | `Confirmer le remboursement` | partial qty, split payout, approval PIN, print avoir |
| Sales history | back office `SalesHistoryTab` | ADMIN/CASHIER read | desktop | Open/print | invoice/BL/avoir, cancel (admin), filters |
| Customers | `CustomersTab`, `CustomerStatementModal` | ADMIN (management), POS picker | desktop/tablet | Create/top-up/statement | wallet, debt, credit limit, MF |
| Orders | `OrdersTab` | ADMIN | desktop | Confirm/convert | NEW→DELIVERED, token, zones |
| Catalogue | `CatalogV2Tab` | ADMIN | desktop | Create/edit SKU | variable options, prices, bulk price, stock |
| Inventory | `InventoryTab` | ADMIN | desktop | Adjust | journal, reversal, origin split |
| Purchases | `PurchasesTab` | ADMIN | desktop | Create/receive | invoice/stock origin, returns, withhold |
| Reports | `ReportsTab` | ADMIN | desktop | Filter/print | Z, VAT, stock origin, negative stock |
| Security | `SecurityTab` | ADMIN | desktop | Read/revoke | audit, device tokens, sessions |
| Settings | `SettingsTab` sections | ADMIN | desktop | Save section | modules, payments, identity, legal, printers |
| Manager exception | **new API only** | ADMIN/MANAGER | desktop/tablet | Filter/read | `GET /api/security/exceptions`; no UI yet |
| Profile/pack | **not shipped** | ADMIN | desktop | Preview/apply | registry only; no wizard |

Mobile is a subset of the same shell: queue busting, market stall, van,
stocktake, BOPIS pick, delivery proof, pop-up, returns at the door. It is not a
second app.

## 2. Required states for every screen

| State | Required UX | Current gap |
|---|---|---|
| Loading | skeleton/stable placeholder, no jump, timeout after 4–8 s | POS bootstrap has loading; some back-office tabs show blank |
| Empty | explain why + next action | catalogue empty exists; exception/pack wizards do not |
| Error | cause + retry + support code; preserve input | API errors shown; no support code on most |
| Offline | badge, queue count, what works/blocks | POS has offline badge; back office has none |
| Syncing | progress, pending, last success, retry/pause | sync-health UI is Phase 1 |
| Pending approval | who/scope/before/after/timeout/deny | PIN modal shows scope implicitly; no before/after |
| Permission denied | role/capability explanation, no dead button | 403 messages exist; manager back office not designed |
| Conflict | changed values + safe resolution + audit | not designed |
| Success | receipt/next action; what was saved | POS receipt exists; settings toasts vary |
| Undo | visible window, target, no traps | undo not shipped for cart/price |
| Partial data | show known, mark missing, never fake | some legacy rows show blank |
| Locked/period | explain fiscal lock, offer read-only/print | API error exists; UI copy is raw |

## 3. Wireframes (low fidelity)

### 3.1 Manager approval modal

```text
┌──────────────────────────────────────────────┐
│  Approbation requise                    [X]  │
│  Action : Remise / prix modifié              │
│  Vente  : REC-AB12-20261209-0007             │
│  Caissier : Amine · Caisse 2 · DEV-AB12      │
│  Avant : 12.500 DT   Après : 11.250 DT       │
│  Motif  : [ Choisir ▾ ]  (prix, geste, ...)  │
│  ┌────────────────────────────────────────┐  │
│  │ PIN responsable / admin                │  │
│  └────────────────────────────────────────┘  │
│  [ Refuser ]              [ Approuver ]      │
│  Valable 2 min · usage unique · traçé        │
└──────────────────────────────────────────────┘
```

Rules: timeout returns to the sale with data intact; wrong PIN shows a retry
count/lockout; no admin bearer is created; approval is disabled offline for a
cashier.

### 3.2 Exception log

```text
┌──────────────────────────────────────────────────────────────┐
│  Journal des exceptions                    Export CSV        │
│  [Date ▾] [Sévérité ▾] [Type ▾] [Caissier] [Caisse] [Appareil]│
│  ─────────────────────────────────────────────────────────── │
│  WARNING  NEGATIVE_STOCK  09/12 14:02  Amine  Caisse 2  DEV-AB12│
│           Stock négatif · 1 article · Vente REC-…-0007        │
│  INFO     MANUAL_APPROVAL 09/12 13:55  Leïla  Caisse 1  DEV-CD34│
│           Remise approuvée · avant 12.500 · après 11.250      │
│  ─────────────────────────────────────────────────────────── │
│  Détail : avant/après · approbation liée · appareil · session │
│  Lecture seule · aucune modification/suppression              │
└──────────────────────────────────────────────────────────────┘
```

Rules: ADMIN/MANAGER read; CASHIER sees only their own if that permission is
later granted; before/after is a diff, not raw JSON; export excludes PII except
the actor identity required for audit.

### 3.3 Profile / pack onboarding

```text
┌──────────────────────────────────────────────────────────────┐
│  Votre commerce                          Étape 1/4           │
│  Type : [ Épicerie ▾ ]  Profil : [ Simple | Standard | Avancé ]│
│  Aperçu :                                                    │
│  ┌────────────────────────────────────────────────────────┐  │
│  │  Catalogue : texte/cartes   Prix : détail              │  │
│  │  Stock : origine            Reçu : thermique           │  │
│  │  Options : lots/péremption, promotions, pas de série   │  │
│  └────────────────────────────────────────────────────────┘  │
│  [ Retour ]                                [ Continuer ]     │
│  Rien n’est appliqué avant la confirmation finale.           │
└──────────────────────────────────────────────────────────────┘
```

Pack apply is ADMIN-only, previewable, idempotent and reversible where safe. It
warns before disabling a feature with historical data and never overwrites
catalogue/customer rows silently.

### 3.4 Scan feedback

```text
[ scan ] → flash line + sound + toast “Savon 1 L · +1 · 2.500 DT”
          target line is the active line; typed qty then scan adds that qty
          pack/unit mismatch → prompt “Ajouter 1 carton (12) ou 1 pièce ?”
```

## 4. UX acceptance template (copy into each story)

```text
As a [role], I can [action] so that [outcome].

UX
- Primary action and placement:
- States: loading / empty / error / offline / syncing / pending approval /
  denied / conflict / success / undo / partial / locked.
- Viewports: 1440×900, 1024×768, 768×1024, 384×725; 125% zoom.
- Themes: Calm (default), Lumina, Warm, Daylight, Keycap; light/dark where
  applicable.
- Keyboard/scanner/touch path:
- French copy reviewed; money 3 decimals; no clipped keypad/CTA.
- Axe serious/critical clean; focus trap; Escape; 44 px targets.

Engineering
- API/data/flag/migration:
- Server authorization (capability/role):
- Audit before/after:
- Rollback/kill switch:

Tests
- Unit/API:
- E2E: desktop 1440/1024, mobile 384/768, offline, approval, print.
- Invariant/perf/a11y:
```

## 5. Usability test plan (first three high-risk flows)

Participants: 3–5 real cashiers per vertical, plus one supervisor. Tasks:

1. **Manager approval**: cashier applies a discount, supervisor approves by PIN,
   second sale reuses no grant. Measure time, wrong-PIN recovery, whether the
   cashier can explain what was approved.
2. **Exception log**: supervisor filters negative stock and an approval, reads
   before/after and identifies the device/counter. Measure time-to-answer and
   trust rating.
3. **Profile/pack onboarding**: owner picks a vertical, previews the POS, applies
   the pack and recovers from a deliberate dependency warning. Measure
   completion, hesitation and whether the preview matched the result.

Protocol: 5-minute intro, think-aloud, no coaching; record task success, time,
errors, hesitation, perceived speed/trust; debrief in the story. Do not ship a
flow that fails the third participant on the primary task.

## 6. Design QA checklist (every UI PR)

- [ ] Screenshots 1440, 1024, 384; light/dark/Calm; 125% zoom.
- [ ] Keyboard-only, scanner and touch paths.
- [ ] Empty/loading/error/offline/pending states.
- [ ] 44 px targets; no clipped text; no horizontal scroll; no layout shift.
- [ ] French copy reviewed; money `12.500 DT`; accents.
- [ ] Axe serious/critical clean; focus trap; Escape.
- [ ] Print preview pure white.
- [ ] Visual baseline updated intentionally.
- [ ] No second shell, fake FAC/BL, hidden totals, icon-only ambiguous action,
      dead disabled button, modal overload or removed line tag/duplicate.

## 7. Phase 0 design gaps to close before Phase 1 UI

- Manager approval modal with before/after/reason/timeout.
- Exception log table + detail/export.
- Profile/pack wizard preview and dependency warnings.
- Sync-health badge and queue detail.
- Scan feedback (sound/flash/toast) and typed-qty × scan prompt.
- Error/support code component used by POS and back office.
