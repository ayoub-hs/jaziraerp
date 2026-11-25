# Inventory v2 — gate status

Branch: `inventory-v2`  
Baseline: `pre-inventory-v2`  
Strategy: true B (big-bang schema replacement; no legacy facades)

## Confirmed decisions

- Absolute-balance stock sync; pruned change tables.
- Weighted-average costing.
- Negative stock allowed and flagged; never silently blocked.
- `is_sellable` for raw materials.
- `PRAGMA foreign_keys = ON` in app, test app and seed scripts.
- `variant_key = 'default'` for simple products.
- `barcodes.sku_id NOT NULL`.
- Lazy-load new screens.
- One status file per gate; red-test counts reported per phase.

## Gate 0 — golden baseline (complete)

Captured from the legacy app before destructive migration:

- 19% sale.
- 13% sale.
- Mixed 19%/13% sale.
- Line discount.
- Global discount.
- Partial refund + avoir.
- Full refund.
- Service sale.
- VAT return.
- Sales by customer.
- Sales by register.
- Z report.
- Cheque receivable sale.
- Purchase + supplier debt.
- Purchase return.
- Offline sync replay.

Normalized fixture: `tests/golden/inventory-v2-golden.json`  
Capture script: `scripts/capture-inventory-golden.ts`

Not capturable from the legacy app: virtual bundle sale. The legacy sales path has no virtual-bundle support; this will be a v2-only golden scenario.

No test deletions or skips.

## Gate 1 — schema replacement (pending)

- Rename `product_models` to `products`.
- Drop `product_families`, old `products`-as-SKU and `product_pack_sizes`.
- Remove legacy `/api/products`, `routes/materials.ts`, `/pos-v2` and separate catalogue route.
- Rewire sales/stock first.

## Red-test policy

The full suite is expected to be red until fixtures are migrated. Each gate records the number of red tests; no tests are skipped or deleted to make the suite green.
