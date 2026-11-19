import { Router, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { normalizeFilterDay, tunisDayRangeUTC } from '../utils/businessDate.js';

export const purchaseReturnsRouter = Router();

function parseBreakdown(raw: unknown): any[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// GET /api/purchase-returns - list supplier credit notes (AVF)
purchaseReturnsRouter.get('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { supplier_id, purchase_id, from, to, search } = req.query;
    let query = `
      SELECT pr.*,
        (SELECT COUNT(*) FROM purchase_return_items pri WHERE pri.return_id = pr.id) as item_count
      FROM purchase_returns pr
      WHERE 1=1
    `;
    const params: any[] = [];

    if (supplier_id) {
      query += ' AND pr.supplier_id = ?';
      params.push(String(supplier_id));
    }
    if (purchase_id) {
      query += ' AND pr.purchase_id = ?';
      params.push(String(purchase_id));
    }
    if (from) {
      const day = normalizeFilterDay(from);
      if (!day) {
        res.status(400).json({ error: 'Date de début invalide.' });
        return;
      }
      query += ' AND pr.date >= ?';
      params.push(tunisDayRangeUTC(day).start);
    }
    if (to) {
      const day = normalizeFilterDay(to);
      if (!day) {
        res.status(400).json({ error: 'Date de fin invalide.' });
        return;
      }
      query += ' AND pr.date < ?';
      params.push(tunisDayRangeUTC(day).end);
    }
    if (search) {
      query += ' AND (pr.return_number LIKE ? OR pr.supplier_name LIKE ? OR pr.purchase_number LIKE ?)';
      const term = `%${String(search)}%`;
      params.push(term, term, term);
    }

    query += ' ORDER BY pr.date DESC, pr.created_at DESC';
    const rows = db.prepare(query).all(...params) as any[];
    res.json(rows.map(row => ({ ...row, tax_breakdown: parseBreakdown(row.tax_breakdown_json) })));
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération des retours fournisseur.' });
  }
});

// GET /api/purchase-returns/:id - printable supplier credit note
purchaseReturnsRouter.get('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const note: any = db.prepare('SELECT * FROM purchase_returns WHERE id = ?').get(req.params.id);
    if (!note) {
      res.status(404).json({ error: 'Avoir fournisseur introuvable.' });
      return;
    }
    const items = db.prepare(`
      SELECT * FROM purchase_return_items
      WHERE return_id = ?
      ORDER BY rowid ASC
    `).all(req.params.id) as any[];

    res.json({
      ...note,
      tax_breakdown: parseBreakdown(note.tax_breakdown_json),
      items: items.map(item => ({
        ...item,
        tax_breakdown: parseBreakdown(item.tax_breakdown_json)
      }))
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération de l’avoir fournisseur.' });
  }
});
