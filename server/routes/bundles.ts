import { Router, Request, Response } from 'express';
import { requireSession } from '../middleware/adminGuard.js';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3, addMoney, multiplyMoney } from '../utils/money.js';
import {
  requireFinitePositive,
  requireFiniteNonNegative,
  ValidationError,
  sanitizeErrorMessage
} from '../utils/validation.js';

export const bundlesRouter = Router();

bundlesRouter.use(requireSession);

// GET /api/bundles - list all bundles (with embedded items)
bundlesRouter.get('/', (req: Request, res: Response) => {
  const db = getDb();
  const { active = '1' } = req.query;

  let query = 'SELECT * FROM product_bundles WHERE 1=1';
  const params: any[] = [];

  if (active === '1') {
    query += ' AND active = 1';
  } else if (active === '0') {
    query += ' AND active = 0';
  }

  query += ' ORDER BY name ASC';

  const bundles: any[] = db.prepare(query).all(...params);

  const enriched = bundles.map((b) => {
    const items = db.prepare(`
      SELECT bi.id, bi.bundle_id, bi.sku_id, bi.quantity,
             p.name as product_name, s.variant_label as size_label,
             (SELECT barcode FROM barcodes b WHERE b.sku_id = s.id ORDER BY b.is_primary DESC LIMIT 1) as barcode,
             (SELECT value FROM product_identifiers pi WHERE pi.sku_id = s.id AND pi.type = 'ISBN' LIMIT 1) as isbn,
             s.retail_price,
             COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.sku_id = s.id), 0) as stock_quantity,
             CASE WHEN p.item_type = 'SERVICE' THEN 1 ELSE 0 END as is_service
      FROM product_bundle_items bi
      JOIN skus s ON bi.sku_id = s.id
      JOIN products p ON p.id = s.product_id
      WHERE bi.bundle_id = ?
    `).all(b.id);

    let calculatedTotal = 0;
    for (const it of items as any[]) {
      const lineCost = multiplyMoney(Number(it.retail_price) || 0, Number(it.quantity) || 0);
      calculatedTotal = addMoney(calculatedTotal, lineCost);
    }

    return {
      ...b,
      price: round3(b.price),
      calculated_total: calculatedTotal,
      items
    };
  });

  res.json(enriched);
});

// GET /api/bundles/:id - single bundle
bundlesRouter.get('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const bundle: any = db.prepare('SELECT * FROM product_bundles WHERE id = ?').get(req.params.id);

  if (!bundle) {
    res.status(404).json({ error: 'Pack ou liste scolaire introuvable.' });
    return;
  }

  const items = db.prepare(`
    SELECT bi.id, bi.bundle_id, bi.sku_id, bi.quantity,
           p.name as product_name, s.variant_label as size_label,
           (SELECT barcode FROM barcodes b WHERE b.sku_id = s.id ORDER BY b.is_primary DESC LIMIT 1) as barcode,
           (SELECT value FROM product_identifiers pi WHERE pi.sku_id = s.id AND pi.type = 'ISBN' LIMIT 1) as isbn,
           s.retail_price,
           COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.sku_id = s.id), 0) as stock_quantity,
           CASE WHEN p.item_type = 'SERVICE' THEN 1 ELSE 0 END as is_service
    FROM product_bundle_items bi
    JOIN skus s ON bi.sku_id = s.id
    JOIN products p ON p.id = s.product_id
    WHERE bi.bundle_id = ?
  `).all(bundle.id);

  let calculatedTotal = 0;
  for (const it of items as any[]) {
    const lineCost = multiplyMoney(Number(it.retail_price) || 0, Number(it.quantity) || 0);
    calculatedTotal = addMoney(calculatedTotal, lineCost);
  }

  res.json({
    ...bundle,
    price: round3(bundle.price),
    calculated_total: calculatedTotal,
    items
  });
});

// POST /api/bundles - create bundle
bundlesRouter.post('/', (req: Request, res: Response) => {
  const { name, description, price, items } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'Le nom du pack scolaire est obligatoire.' });
    return;
  }

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Le pack doit contenir au moins un article.' });
    return;
  }

  const db = getDb();

  // Validate items
  const validatedItems: { sku_id: string; quantity: number }[] = [];
  let calculatedSum = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item.sku_id || typeof item.sku_id !== 'string') {
      res.status(400).json({ error: `Article #${i + 1}: identifiant SKU manquant.` });
      return;
    }

    const prod: any = db.prepare('SELECT id, retail_price FROM skus WHERE id = ?').get(item.sku_id);
    if (!prod) {
      res.status(400).json({ error: `Article #${i + 1}: produit introuvable (${item.sku_id}).` });
      return;
    }

    let qty: number;
    try {
      qty = requireFinitePositive(item.quantity, `quantité de l'article #${i + 1}`);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
      return;
    }

    validatedItems.push({ sku_id: prod.id, quantity: qty });
    calculatedSum = addMoney(calculatedSum, multiplyMoney(Number(prod.retail_price) || 0, qty));
  }

  let finalPrice: number;
  if (price !== undefined && price !== null && price !== '') {
    try {
      finalPrice = requireFiniteNonNegative(price, 'prix du pack');
    } catch (err: any) {
      res.status(400).json({ error: err.message });
      return;
    }
  } else {
    finalPrice = calculatedSum;
  }

  const bundleId = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    const insertTx = db.transaction(() => {
      db.prepare(`
        INSERT INTO product_bundles (id, name, description, price, active, created_at)
        VALUES (?, ?, ?, ?, 1, ?)
      `).run(bundleId, name.trim(), description ? String(description).trim() : null, round3(finalPrice), now);

      const insertItem = db.prepare(`
        INSERT INTO product_bundle_items (id, bundle_id, sku_id, quantity)
        VALUES (?, ?, ?, ?)
      `);

      for (const vi of validatedItems) {
        insertItem.run(crypto.randomUUID(), bundleId, vi.sku_id, vi.quantity);
      }
    });

    insertTx();
  } catch (err: any) {
    res.status(400).json({ error: sanitizeErrorMessage(err, 'Échec de création du pack.') });
    return;
  }

  const created: any = db.prepare('SELECT * FROM product_bundles WHERE id = ?').get(bundleId);
  const createdItems = db.prepare(`
    SELECT bi.id, bi.bundle_id, bi.sku_id, bi.quantity,
           p.name as product_name, s.variant_label as size_label,
           (SELECT barcode FROM barcodes b WHERE b.sku_id = s.id ORDER BY b.is_primary DESC LIMIT 1) as barcode,
           (SELECT value FROM product_identifiers pi WHERE pi.sku_id = s.id AND pi.type = 'ISBN' LIMIT 1) as isbn,
           s.retail_price,
           COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.sku_id = s.id), 0) as stock_quantity,
           CASE WHEN p.item_type = 'SERVICE' THEN 1 ELSE 0 END as is_service
    FROM product_bundle_items bi
    JOIN skus s ON bi.sku_id = s.id
    JOIN products p ON p.id = s.product_id
    WHERE bi.bundle_id = ?
  `).all(bundleId);

  res.status(201).json({
    ...created,
    items: createdItems
  });
});

// PUT /api/bundles/:id - update bundle
bundlesRouter.put('/:id', (req: Request, res: Response) => {
  const { name, description, price, active, items } = req.body;
  const db = getDb();

  const existing: any = db.prepare('SELECT * FROM product_bundles WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Pack scolaire introuvable.' });
    return;
  }

  let validPrice: number | undefined;
  if (price !== undefined && price !== null && price !== '') {
    try {
      validPrice = requireFiniteNonNegative(price, 'prix du pack');
    } catch (err: any) {
      res.status(400).json({ error: err.message });
      return;
    }
  }

  let validatedItems: { sku_id: string; quantity: number }[] | undefined;
  if (Array.isArray(items)) {
    if (items.length === 0) {
      res.status(400).json({ error: 'Le pack doit contenir au moins un article.' });
      return;
    }
    validatedItems = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.sku_id || typeof item.sku_id !== 'string') {
        res.status(400).json({ error: `Article #${i + 1}: identifiant SKU manquant.` });
        return;
      }
      const prod: any = db.prepare('SELECT id FROM skus WHERE id = ?').get(item.sku_id);
      if (!prod) {
        res.status(400).json({ error: `Article #${i + 1}: produit introuvable (${item.sku_id}).` });
        return;
      }
      let qty: number;
      try {
        qty = requireFinitePositive(item.quantity, `quantité de l'article #${i + 1}`);
      } catch (err: any) {
        res.status(400).json({ error: err.message });
        return;
      }
      validatedItems.push({ sku_id: prod.id, quantity: qty });
    }
  }

  try {
    const updateTx = db.transaction(() => {
      db.prepare(`
        UPDATE product_bundles
        SET name = COALESCE(?, name),
            description = ?,
            price = COALESCE(?, price),
            active = COALESCE(?, active)
        WHERE id = ?
      `).run(
        name !== undefined ? name.trim() : null,
        description !== undefined ? (description ? String(description).trim() : null) : existing.description,
        validPrice !== undefined ? round3(validPrice) : null,
        active !== undefined ? Number(active) : null,
        req.params.id
      );

      if (validatedItems) {
        db.prepare('DELETE FROM product_bundle_items WHERE bundle_id = ?').run(req.params.id);
        const insertItem = db.prepare(`
          INSERT INTO product_bundle_items (id, bundle_id, sku_id, quantity)
          VALUES (?, ?, ?, ?)
        `);
        for (const vi of validatedItems) {
          insertItem.run(crypto.randomUUID(), req.params.id, vi.sku_id, vi.quantity);
        }
      }
    });

    updateTx();
  } catch (err: any) {
    res.status(400).json({ error: sanitizeErrorMessage(err, 'Échec de mise à jour du pack.') });
    return;
  }

  const updated: any = db.prepare('SELECT * FROM product_bundles WHERE id = ?').get(req.params.id);
  const updatedItems = db.prepare(`
    SELECT bi.id, bi.bundle_id, bi.sku_id, bi.quantity,
           p.name as product_name, s.variant_label as size_label,
           (SELECT barcode FROM barcodes b WHERE b.sku_id = s.id ORDER BY b.is_primary DESC LIMIT 1) as barcode,
           (SELECT value FROM product_identifiers pi WHERE pi.sku_id = s.id AND pi.type = 'ISBN' LIMIT 1) as isbn,
           s.retail_price,
           COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.sku_id = s.id), 0) as stock_quantity,
           CASE WHEN p.item_type = 'SERVICE' THEN 1 ELSE 0 END as is_service
    FROM product_bundle_items bi
    JOIN skus s ON bi.sku_id = s.id
    JOIN products p ON p.id = s.product_id
    WHERE bi.bundle_id = ?
  `).all(req.params.id);

  res.json({
    ...updated,
    items: updatedItems
  });
});

// DELETE /api/bundles/:id - archive or delete
bundlesRouter.delete('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const existing: any = db.prepare('SELECT * FROM product_bundles WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Pack scolaire introuvable.' });
    return;
  }

  if (req.query.hard === 'true') {
    const deleteTx = db.transaction(() => {
      db.prepare('DELETE FROM product_bundle_items WHERE bundle_id = ?').run(req.params.id);
      db.prepare('DELETE FROM product_bundles WHERE id = ?').run(req.params.id);
    });
    deleteTx();
    res.json({ message: 'Pack supprimé définitivement.' });
  } else {
    db.prepare('UPDATE product_bundles SET active = 0 WHERE id = ?').run(req.params.id);
    res.json({ message: 'Pack désactivé avec succès.' });
  }
});
