# CSV imports

**Routes:** `POST /api/import/articles`, `POST /api/import/customers`,
`POST /api/import/suppliers` (ADMIN)  
**UI:** Catalogue → **Importer CSV**; Clients and Fournisseurs → **Importer CSV**.

The import is intended for the first catalogue/party load. Article import
creates **one SIMPLE or SERVICE article per CSV row**, optionally with opening
stock. Variable products, bundles and BOMs are created manually.

## Columns

Required:

- `name`
- `sku_code`

Optional:

- `item_type` — `SIMPLE` (default) or `SERVICE`
- `stock_role` — `GOODS` (default), `RAW_MATERIAL`, `SEMI_FINISHED`, `FINISHED`
- `barcode` / `barcode_type` — defaults to `EAN`
- `category` — exact existing name; created if missing
- `base_uom` — default `pc`
- `retail_price`, `wholesale_price`, `cost_reference`, `min_stock`
- `stock_quantity` — opening stock; `0` = no move
- `stock_origin` — `INVOICE` (default) or `NO_INVOICE`
- `is_sellable` — `1`/`0`, default `1`
- `track_stock` — `1`/`0`, default `1`; services are always non-stock
- `stock_policy` — `ALLOW_NEGATIVE` (default) or `BLOCK`

## Behaviour

- `dry_run: true` validates the whole file and rolls back every write.
- On any invalid row, the whole batch is rolled back; the response lists all
  row errors with their line numbers.
- Opening stock is written as an `OPENING` ledger move with
  `source_type = CSV_IMPORT`.
- Raw-material rows still require manufacturing to be enabled
  (`MANUFACTURING_DISABLED`).
- The parser handles quoted fields, escaped quotes, CRLF and a UTF-8 BOM
  (`shared/csv.ts`).
- Maximum 5,000 rows per request.

## Example

```csv
name,item_type,sku_code,barcode,category,base_uom,retail_price,wholesale_price,cost_reference,stock_quantity,stock_origin
Savon 1L,SIMPLE,SKU-SAVON-1,619000000001,Détergents,pc,2.500,2.000,1.500,20,INVOICE
```

## Customer columns

Required: `name`.

Optional: `type` (`RETAIL`/`WHOLESALE`/`RESELLER`), `phone`, `address`, `city`,
`postal_code`, `country`, `matricule_fiscal`, `email`, `wallet_balance`,
`credit_limit`, `reseller_discount_percent`. A RESELLER row is rejected while
the reseller capability is off.

## Supplier columns

Required: `name`.

Optional: `phone`, `address`, `matricule_fiscal`, `email`.

Both party imports support `dry_run` and the same all-or-nothing rollback.
