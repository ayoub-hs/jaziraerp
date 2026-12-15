import { Router, Request, Response } from 'express';
import { requireSession } from '../middleware/adminGuard.js';
import crypto from 'crypto';
import { getDb } from '../db/index.js';

export const categoriesRouter = Router();

categoriesRouter.use(requireSession);

// GET /api/categories - list all categories with usage counts
categoriesRouter.get('/', (req: Request, res: Response) => {
  const db = getDb();

  // 1. Fetch categories table entries
  const definedCategories: any[] = db.prepare('SELECT * FROM categories ORDER BY name ASC').all();

  // 2. Fetch product and raw-material counts by category
  const catRows: any[] = db.prepare(`
    SELECT c.name as category,
      SUM(CASE WHEN p.stock_role = 'RAW_MATERIAL' THEN 0 ELSE 1 END) as product_count,
      SUM(CASE WHEN p.stock_role = 'RAW_MATERIAL' THEN 1 ELSE 0 END) as material_count
    FROM categories c
    JOIN products p ON p.category_id = c.id AND p.active = 1
    GROUP BY c.id
  `).all();
  const prodCatMap = new Map<string, number>();
  const matCatMap = new Map<string, number>();
  for (const r of catRows) {
    prodCatMap.set(String(r.category).trim(), Number(r.product_count) || 0);
    matCatMap.set(String(r.category).trim(), Number(r.material_count) || 0);
  }

  // Merge everything into a comprehensive map
  const allNames = new Set<string>();
  for (const c of definedCategories) allNames.add(c.name.trim());
  for (const k of prodCatMap.keys()) allNames.add(k);
  for (const k of matCatMap.keys()) allNames.add(k);

  const usedIds = new Set<string>();
  const categories = Array.from(allNames).map(name => {
    const defined = definedCategories.find(c => c.name.toLowerCase() === name.toLowerCase());
    const prodCount = prodCatMap.get(name) || 0;
    const matCount = matCatMap.get(name) || 0;

    let type = defined ? defined.type : 'PRODUCT';
    if (prodCount > 0 && matCount > 0) type = 'BOTH';
    else if (matCount > 0 && prodCount === 0) type = 'MATERIAL';
    else if (prodCount > 0 && matCount === 0) type = 'PRODUCT';

    const baseSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'item';
    let id = defined ? defined.id : `cat-${baseSlug}`;
    if (usedIds.has(id)) {
      id = `${id}-${baseSlug}`;
    }
    usedIds.add(id);

    return {
      id,
      name,
      type,
      product_count: prodCount,
      material_count: matCount,
      total_count: prodCount + matCount,
      created_at: defined ? defined.created_at : new Date().toISOString()
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  res.json(categories);
});

// POST /api/categories - define a new category
categoriesRouter.post('/', (req: Request, res: Response) => {
  const { name, type = 'PRODUCT' } = req.body;
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'Le nom de la catégorie est requis.' });
    return;
  }
  const cleanType = String(type || 'PRODUCT').toUpperCase();
  if (!['PRODUCT', 'MATERIAL', 'BOTH'].includes(cleanType)) {
    res.status(400).json({ error: 'Le type de catégorie doit être PRODUCT, MATERIAL ou BOTH.' });
    return;
  }
  const cleanName = name.trim();
  const db = getDb();
  const existing: any = db.prepare('SELECT * FROM categories WHERE LOWER(name) = LOWER(?)').get(cleanName);
  if (existing) {
    res.status(400).json({ error: `Catégorie « ${cleanName} » existe déjà.` });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO categories (id, name, type, created_at) VALUES (?, ?, ?, ?)').run(
    id, cleanName, type, now
  );

  const created = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  res.status(201).json(created);
});

// PUT /api/categories/rename - rename a category and cascade the raw-material text category
categoriesRouter.put('/rename', (req: Request, res: Response) => {
  const { old_name, new_name, scope = 'ALL' } = req.body;
  if (!old_name || !old_name.trim() || !new_name || !new_name.trim()) {
    res.status(400).json({ error: 'old_name et new_name sont requis.' });
    return;
  }

  const oldClean = old_name.trim();
  const newClean = new_name.trim();
  if (oldClean.toLowerCase() === newClean.toLowerCase()) {
    res.status(400).json({ error: 'Le nouveau nom de catégorie doit être différent de l’ancien.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();

  const renameTransaction = db.transaction(() => {
    let updatedProducts = 0;
    let updatedMaterials = 0;

    const existing: any = db.prepare('SELECT * FROM categories WHERE LOWER(name) = LOWER(?)').get(oldClean);
    if (existing) {
      db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(newClean, existing.id);
      if (scope === 'ALL' || scope === 'PRODUCT') {
        const count: any = db.prepare('SELECT COUNT(*) AS count FROM products WHERE category_id = ?').get(existing.id);
        updatedProducts = Number(count?.count) || 0;
      }
    }

    if ((scope === 'ALL' || scope === 'MATERIAL') && existing) {
      const count: any = db.prepare(`
        SELECT COUNT(*) AS count FROM products
        WHERE category_id = ? AND stock_role = 'RAW_MATERIAL' AND active = 1
      `).get(existing.id);
      updatedMaterials = Number(count?.count) || 0;
    }

    return { updatedProducts, updatedMaterials };
  });

  try {
    const { updatedProducts, updatedMaterials } = renameTransaction();
    res.json({
      success: true,
      old_name: oldClean,
      new_name: newClean,
      updated_products: updatedProducts,
      updated_materials: updatedMaterials
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Échec du renommage de la catégorie.' });
  }
});

// DELETE /api/categories/:name - delete unused category
categoriesRouter.delete('/:name', (req: Request, res: Response) => {
  const categoryName = decodeURIComponent(req.params.name).trim();
  const db = getDb();

  // Check references in products (raw materials are products with stock_role RAW_MATERIAL)
  const category: any = db.prepare('SELECT id FROM categories WHERE LOWER(name) = LOWER(?)').get(categoryName);
  const prodRef: any = category
    ? db.prepare("SELECT COUNT(*) as count FROM products WHERE category_id = ? AND active = 1 AND (stock_role IS NULL OR stock_role <> 'RAW_MATERIAL')").get(category.id)
    : { count: 0 };
  const matRef: any = category
    ? db.prepare("SELECT COUNT(*) as count FROM products WHERE category_id = ? AND active = 1 AND stock_role = 'RAW_MATERIAL'").get(category.id)
    : { count: 0 };

  const totalUsed = (prodRef?.count || 0) + (matRef?.count || 0);
  if (totalUsed > 0) {
    res.status(400).json({
      error: `Impossible de supprimer la catégorie « ${categoryName} » car elle est utilisée par ${prodRef?.count || 0} produit(s) et ${matRef?.count || 0} matière(s) première(s). Réaffectez-les ou renommez-les d’abord.`
    });
    return;
  }

  // Delete from categories table
  db.prepare('DELETE FROM categories WHERE LOWER(name) = LOWER(?)').run(categoryName);

  res.json({ message: `Catégorie « ${categoryName} » supprimée.` });
});
