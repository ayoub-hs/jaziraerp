# Plan — port the mature v1 POS onto the SKU model

Status: implemented — parity and verification evidence in
`docs/audit-2026-11-26-pos/10_PORT_RESULT.md`  
Reference implementation: `/home/admin/VibeCoding/JaziraERP-legacy` tag
`pre-inventory-v2` (`DesktopPos`, `MobileRegister`, `CheckoutModal`, shared modals
and hooks).  
Current shell: `src/components/pos-v2/PosApp.tsx` (single POS at `/`; `PosV2` is
the stable entry alias).  
Audit: `docs/audit-2026-11-26-pos/00_SUMMARY.md`.

## 1. Objective

Replace the prototype PosV2 checkout with the mature v1 POS workflows, running
on the v2 Products → SKUs / UoM / stock-ledger backend. One POS at `/` when the
port is complete.

Acceptance criteria:

- Every P0/P1 feature in the audit's v1→v2 matrix is implemented.
- Desktop 1600×900 and mobile 384×725/790 have checkout/payment reachable
  without scrolling through the catalogue.
- A sale can use base UoM or pack UoM, retail/wholesale/reseller pricing,
  line/global discount, price override with approval, cash/cheque/traite/
  card/transfer/wallet/credit/split tender.
- Register open (opening cash/counter), close (blind count/Z), cash in/out,
  cashier identity and receipt number are correct.
- Refunds/avoirs, held carts and cart drafts work online and offline.
- Offline sale replays through `/api/sync/flush`, freezes tax and identity,
  and exposes retry/void.
- No legacy `Product`, `ProductFamily`, `PackSize`, `product_id` or `/api/products`
  dependency remains in POS code.
- Full Vitest, Playwright, tsc, build and invariants are green.

## 2. Approach

**Port the old shell in place; do not keep the prototype as the destination and
do not run two exposed POS shells.**

- Build the ported shell under `src/components/pos-v2/ported/`.
- Keep `PosV2.tsx` as the only runtime entry and temporarily select the ported
  shell behind an internal build flag (`VITE_POS_SHELL=ported`) for development
  and parity tests. The flag is removed at cutover.
- Copy components from the legacy worktree into the repository and change their
  imports/types deliberately; never import across worktrees.
- Reuse the mature UI structure (`DesktopCartPanel`, `MobileCartDrawer`,
  `CheckoutModal`, tender sections, held carts, hardware hooks). Do not
  re-invent them in the prototype.
- Reuse the current v2 infrastructure that is already correct:
  `shared/pricing`, `shared/tax`, `shared/paymentMethods`, `syncManager`,
  `clientDb`, `offlineTax`, `deviceIdentity`, `ReceiptPrintModal`.

Rejected alternatives:

- **Keep old POS code unchanged with a compatibility adapter.** It would keep a
  second catalogue model and bypass the v2 stock/tax ledger. Rejected.
- **Keep growing the prototype.** It has already lost v1 workflows; rebuilding
  them ad hoc in the prototype is slower and less testable than porting the
  known components.

## 3. Target data contracts

Create `src/components/pos-v2/ported/types.ts`:

```ts
interface PosUom {
  id: string;
  uom: string;
  factor_to_base: number;
  use_for_sale: number;
  retail_price_override: number | null;
  wholesale_price_override: number | null;
  barcodes: string[];
}

interface PosSku extends SkuCatalogItem {
  category_name: string;
  uoms: PosUom[];
  barcodes: Array<{ barcode: string; uom_id: string | null; is_primary: number }>;
}

interface PosProductGroup {
  id: string;              // products.id
  name: string;
  category: string;
  item_type: string;
  skus: PosSku[];
}

interface SkuCartLine {
  line_id: string;
  sku: PosSku;
  uom: PosUom;             // base UoM is a normal UoM row
  quantity: number;        // entered UoM
  qty_base: number;        // quantity * factor
  unit_price: number;      // resolved TTC per entered UoM
  price_source: 'RETAIL' | 'WHOLESALE' | 'RESELLER' | ...;
  discount_amount: number;
  overridden: boolean;
  loan_container: boolean;
  container_type_id: string | null;
}
```

Mapping from the legacy model:

| v1 | v2 |
|---|---|
| `Product` row | `PosSku` (the SKU) |
| `ProductFamily` | `PosProductGroup` (`products` row) |
| `PackSize` | `sku_uoms` row with `factor_to_base`, price overrides and barcode |
| `CartItem.product_id` | `SkuCartLine.sku.id` |
| `CartItem.selected_pack_size_id` | `SkuCartLine.uom.id` |
| `product.pack_sizes` | `sku.uoms` |
| `family.category` text | category name resolved from `products.category_id` |
| `saleRequest` `product_id` lines | `sku_id` + `uom_id` lines |

Extend `SkuCatalogItem`/`mapCatalogSkus` (or the ported adapter) to carry
`uoms`, all barcodes, `category_name`, `tax_profile_id`, `container_type_id`,
`is_sellable`, `stock_policy`.

## 4. Backend contract

Use the full sale path, not the prototype's limited catalogue-v2 adapter:

- Online sale: `POST /api/sales`
- Offline replay: `POST /api/sync/flush` (`createSale` SYNC mode)
- Catalogue: `GET /api/catalog-v2/bootstrap`, `GET /api/sync/pull`
- Barcode: `GET /api/catalog-v2/lookup/:barcode` (returns SKU + matched UoM)
- Tax preview/cache: `GET /api/tax/catalog`
- Customers: `GET/POST /api/customers`, `POST /api/customers/:id/payments`
- Containers: `GET /api/containers`, `POST /api/containers/transactions`
- Register: `/api/register/open|current|active|close|movement|cash-movements`, session reports
- Refunds: `POST /api/sales/:id/refund`, `GET /api/credit-notes/:id`
- Settings: `/api/settings/shop` + enabled payment methods/modules

`/api/sales` already supports SKU/UoM lines, all tender fields, discounts,
price approval, containers, tax snapshot, receipts and fiscal locks. The ported
POS must send the same payload shape as `saleService.CreateSaleInput`.

## 5. Work breakdown

### Phase 0 — Foundations (small)

- Create ported types and `src/utils/posSkuCart.ts`:
  add/remove/update line, UoM switch, quantity, discount, price override,
  totals, customer repricing, split-payment validation.
- Create `src/utils/posSkuCatalog.ts`: filter/group SKUs, barcode match,
  category list, price labels.
- Add adapter `mapPosCatalogue(models, customers)`.
- Tests: UoM conversion, retail/wholesale/reseller, line/global discounts,
  rounding, barcode/UoM lookup.
- Gate: no UI yet; all pure tests green.

### Phase 1 — Desktop shell (medium)

Port from legacy into `ported/desktop`:

- `DesktopPos`, `DesktopCatalog`, `DesktopCartPanel`, `DesktopCartLine`,
  `DesktopCartTotals`, `DesktopCustomerPicker`, `DesktopCheckoutActions`.
- Replace family/pack props with `PosProductGroup`/`PosSku`/`PosUom`.
- Keep the fixed-height desktop layout (product pane scrolls, cart pane fixed,
  checkout always visible).
- Reuse `usePersistentCart` (ported to SKU lines) and session state.
- Tests: desktop cart, customer pricing, UoM changes, keyboard focus.

### Phase 2 — Tender and checkout (large)

Port `CheckoutModal` and `shared/checkout/*`:

- Tender tabs: cash, card, cheque, traite, transfer, split; wallet/credit where
  enabled; quick cash denominations and change.
- Enforce payment method availability and split validation.
- Submit `SkuCartLine` → `/api/sales` with `sku_id`, `uom_id`, quantity,
  unit price, discounts and tender fields.
- Handle `APPROVAL_REQUIRED`, insufficient wallet/credit, disabled tender,
  negative stock and fiscal errors.
- Post-sale success: print receipt/invoice/BL, start next sale, mirror local
  stock/wallet via `syncManager.recordCompletedSale`.
- Tests: every tender, split, change, UoM pack, discount, approval, error paths.

### Phase 3 — Register, cashier, session (medium)

- Cashier selection/PIN and device token; sales carry cashier identity.
- Open session with counter and opening cash; closing modal with blind count,
  variance, Z report, cash in/out and drawer kick.
- Session-scoped cart drafts; block checkout when closed.
- Tests: blind-count redaction, close/variance, cash movements, cashier
  attribution, opening float.

### Phase 4 — Offline and hardware (medium)

- Extend offline queue payload with `uom_id`, UoM price, pack snapshots and
  container/loan fields; keep tax snapshot built from SKU profiles.
- Port scanner/camera/barcode input, audio beeps and hardware status.
- Add review UI for pending/failed items with retry and ADMIN void; show
  negative-stock warnings.
- Tests: offline UoM sale, tax freeze after rate change, reconnect, review
  retry/void, scanner exact match, printer/drawer commands.

### Phase 5 — Secondary workflows (medium)

- Held carts modal + hold/resume with price-discrepancy warning.
- Refund/avoir modal with tender routing and cash limits.
- Quick add, price lookup, quick copy/school bundle if enabled.
- Customer create, wallet/debt payment, container loans, delivery line.
- Clear-cart undo, negative-stock toast, low-stock badges.
- Tests: hold/resume persistence, refund, customer payment, containers,
  delivery, undo.

### Phase 6 — Mobile port (medium)

- Port `MobileRegister` tabs: Register, Lookup, Quick Edit, Customers.
- Port `MobileCatalog`, `MobileCartDrawer`, `MobileCartLine`.
- Keep the bottom cart bar + drawer; 44px targets; safe-area padding.
- Camera/scanner and hardware entry points.
- Tests: 384×725/790, no horizontal scroll, checkout in drawer, all tabs.

### Phase 7 — Parity gate and cutover (small)

- Run the audit matrix as an explicit checklist; every P0/P1 passes.
- Switch root `/` to the ported shell, remove the prototype path and
  `VITE_POS_SHELL` flag, update AGENTS and status docs.
- Run full Vitest, Playwright desktop/mobile, tsc, build, invariants and
  offline/restore drills.
- Keep the legacy worktree only as historical reference; do not run it.

## 6. Test strategy

- **Unit**: cart math, UoM conversion, pricing tiers, discounts, split payments,
  barcode matching, held-cart serialization, session state.
- **Server integration**: SKU sale with UoM/pack, all tenders, price approval,
  tax snapshot, negative stock, refund/avoir, Z close, offline replay.
- **Playwright**: desktop checkout with each tender, mobile drawer flow,
  hold/resume, refund, close/blind count, scanner, offline queue, review void.
- **Golden accounting**: reuse existing sale/tax/Z/refund fixtures with UoM and
  discount variants.
- **Guards**: `rg` for `ProductFamily|PackSize|product_id|/api/products` in POS;
  no skipped tests.

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Copying old components brings legacy types/imports | Port in a directory with a strict import boundary; add a lint/test that rejects legacy names. |
| Two POS shells drift during the port | Build flag only, no route; parity tests run against both until cutover. |
| Client-side price calculations disagree with server | Use `shared/pricing` and `shared/tax`; server remains authoritative. |
| Offline UoM/tax mismatch | Freeze UoM factor, unit price, tax snapshot and snapshots in the queue payload; server validates. |
| Cashier/auth regression | Port the v1 cashier flow onto `auth/session` + device token; test attribution and revocation. |
| Receipt/hardware regressions | Reuse `ReceiptPrintModal`/ESC-POS; add printer/drawer e2e. |
| Scope creep | Phase gates: P0 tender/UoM/refund/session before P1 speed/hardware. |

## 8. Definition of done

- The audit table in `docs/audit-2026-11-26-pos/00_SUMMARY.md` has no open P0/P1.
- One POS shell at `/`, no prototype fallback.
- All tests and e2e green on desktop and mobile.
- The old POS exists only in the legacy worktree/tag as reference.
