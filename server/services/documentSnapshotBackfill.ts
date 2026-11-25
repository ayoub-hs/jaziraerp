import type { Database as DatabaseType } from 'better-sqlite3';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';

export interface DocumentSnapshotBackfillResult {
  applied: boolean;
  sales: number;
  items: number;
}

function setting(db: DatabaseType, key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value?: string } | undefined;
  return row?.value ? String(row.value) : '';
}

/**
 * Fills document snapshots for sales issued before snapshots were introduced.
 *
 * This is deliberately a separate, explicit operation: it cannot reconstruct
 * what the shop/customer/product looked like at issuance, so every row it
 * touches is marked `snapshot_source = 'BACKFILL_CURRENT'`. Dry-run is the
 * default; the script requires `--apply`.
 */
export function backfillDocumentSnapshots(
  db: DatabaseType,
  apply = false
): DocumentSnapshotBackfillResult {
  const shop = {
    shop_name: setting(db, 'shop_name') || DEFAULT_SHOP_NAME,
    shop_subtitle: setting(db, 'shop_subtitle'),
    shop_address: setting(db, 'shop_address'),
    shop_phone: setting(db, 'shop_phone'),
    shop_tax_id: setting(db, 'tax_id'),
    receipt_legal_mentions: setting(db, 'receipt_legal_mentions'),
    invoice_legal_mentions: setting(db, 'invoice_legal_mentions'),
    delivery_note_legal_mentions: setting(db, 'delivery_note_legal_mentions')
  };

  const sales = db.prepare(`
    SELECT id, customer_id
    FROM sales
    WHERE snapshot_source IS NULL OR snapshot_source = ''
  `).all() as Array<{ id: string; customer_id: string | null }>;

  const items = db.prepare(`
    SELECT si.id, si.product_id, si.sku_id
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    WHERE (s.snapshot_source IS NULL OR s.snapshot_source = '')
      AND (si.product_id IS NOT NULL OR si.sku_id IS NOT NULL)
  `).all() as Array<{ id: string; product_id: string | null; sku_id: string | null }>;

  if (!apply) {
    return { applied: false, sales: sales.length, items: items.length };
  }

  const updateSale = db.prepare(`
    UPDATE sales
    SET customer_name_snapshot = ?,
        customer_tax_id_snapshot = ?,
        customer_address_snapshot = ?,
        customer_phone_snapshot = ?,
        shop_name_snapshot = ?,
        shop_subtitle_snapshot = ?,
        shop_address_snapshot = ?,
        shop_phone_snapshot = ?,
        shop_tax_id_snapshot = ?,
        receipt_legal_mentions_snapshot = ?,
        invoice_legal_mentions_snapshot = ?,
        delivery_note_legal_mentions_snapshot = ?,
        snapshot_source = 'BACKFILL_CURRENT'
    WHERE id = ? AND (snapshot_source IS NULL OR snapshot_source = '')
  `);
  const updateItem = db.prepare(`
    UPDATE sale_items
    SET product_name_snapshot = ?,
        size_label_snapshot = ?,
        barcode_snapshot = ?
    WHERE id = ?
      AND (product_name_snapshot IS NULL OR product_name_snapshot = '')
  `);

  const tx = db.transaction(() => {
    for (const sale of sales) {
      const customer = sale.customer_id
        ? db.prepare('SELECT name, matricule_fiscal, address, phone FROM customers WHERE id = ?').get(sale.customer_id) as
            | { name?: string; matricule_fiscal?: string; address?: string; phone?: string }
            | undefined
        : undefined;
      updateSale.run(
        customer?.name ?? null,
        customer?.matricule_fiscal ?? null,
        customer?.address ?? null,
        customer?.phone ?? null,
        shop.shop_name,
        shop.shop_subtitle,
        shop.shop_address,
        shop.shop_phone,
        shop.shop_tax_id,
        shop.receipt_legal_mentions,
        shop.invoice_legal_mentions,
        shop.delivery_note_legal_mentions,
        sale.id
      );
    }
    for (const item of items) {
      let product: { name?: string; size_label?: string; barcode?: string } | undefined;
      if (item.sku_id) {
        product = db.prepare(`
          SELECT p.name, s.variant_label AS size_label,
            (SELECT barcode FROM barcodes b WHERE b.sku_id = s.id ORDER BY b.is_primary DESC LIMIT 1) AS barcode
          FROM skus s JOIN products p ON p.id = s.product_id WHERE s.id = ?
        `).get(item.sku_id) as any;
      } else if (item.product_id) {
        product = db.prepare('SELECT name, NULL AS size_label, NULL AS barcode FROM products WHERE id = ?')
          .get(item.product_id) as any;
      }
      if (!product) continue;
      updateItem.run(product.name ?? null, product.size_label ?? null, product.barcode ?? null, item.id);
    }
  });
  tx();

  return { applied: true, sales: sales.length, items: items.length };
}
