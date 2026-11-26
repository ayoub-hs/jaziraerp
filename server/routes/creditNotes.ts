import { Router, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { normalizeFilterDay } from '../utils/businessDate.js';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';

export const creditNotesRouter = Router();
// An avoir is an issued legal document. ADMIN can read/cancel any; the
// cashier who created the refund may read and print that one avoir.
creditNotesRouter.use(requireSession);

function parseBreakdown(raw: unknown): any[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// GET /api/credit-notes - list legal credit notes (avoirs)
creditNotesRouter.get('/', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { from, to, sale_id, search } = req.query;
    let query = 'SELECT cn.*, r.refund_number FROM credit_notes cn LEFT JOIN refunds r ON r.id = cn.refund_id WHERE 1=1';
    const params: any[] = [];

    if (sale_id) {
      query += ' AND cn.sale_id = ?';
      params.push(String(sale_id));
    }
    if (from) {
      const value = normalizeFilterDay(from);
      query += ' AND cn.date >= ?';
      params.push(value || String(from));
    }
    if (to) {
      const value = normalizeFilterDay(to);
      query += ' AND cn.date <= ?';
      params.push(value || String(to));
    }
    if (search) {
      query += ' AND (cn.credit_note_number LIKE ? OR cn.customer_name LIKE ? OR cn.original_document_ref LIKE ?)';
      const term = `%${String(search)}%`;
      params.push(term, term, term);
    }

    query += ' ORDER BY cn.date DESC, cn.created_at DESC';
    const rows = db.prepare(query).all(...params) as any[];
    res.json(rows.map(row => ({ ...row, tax_breakdown: parseBreakdown(row.tax_breakdown_json) })));
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération des avoirs.' });
  }
});

// POST /api/credit-notes/:id/cancel - void an issued avoir without deleting it
creditNotesRouter.post('/:id/cancel', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3) {
      res.status(400).json({ error: 'Le motif d’annulation est obligatoire (3 caractères minimum).' });
      return;
    }

    const note: any = db.prepare('SELECT * FROM credit_notes WHERE id = ?').get(req.params.id);
    if (!note) {
      res.status(404).json({ error: 'Avoir introuvable.' });
      return;
    }
    if (note.status === 'CANCELLED') {
      res.status(409).json({ error: 'Cet avoir est déjà annulé.' });
      return;
    }

    try {
      ensurePeriodOpen(db, note.date || note.created_at);
    } catch (err) {
      if (err instanceof FiscalPeriodError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE credit_notes
      SET status = 'CANCELLED',
          cancelled_at = ?,
          cancelled_by = ?,
          cancellation_reason = ?
      WHERE id = ?
    `).run(now, req.auth?.cashier_name || 'Administrateur', reason, note.id);

    const updated: any = db.prepare('SELECT * FROM credit_notes WHERE id = ?').get(note.id);
    writeAudit(db, actorFromContext(req.auth), {
      action: 'CREDIT_NOTE_CANCELLED',
      entity_type: 'CREDIT_NOTE',
      entity_id: note.id,
      before: note,
      after: updated,
      metadata: { reason }
    });

    res.json({
      ...updated,
      tax_breakdown: parseBreakdown(updated.tax_breakdown_json)
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de l’annulation de l’avoir.' });
  }
});

// GET /api/credit-notes/:id - full printable credit note
creditNotesRouter.get('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const note: any = db.prepare(`
      SELECT cn.*, r.refund_number, r.cash_refunded, r.wallet_refunded, r.credit_reduced,
             r.created_by_cashier_id, r.created_by_name
      FROM credit_notes cn
      LEFT JOIN refunds r ON r.id = cn.refund_id
      WHERE cn.id = ?
    `).get(req.params.id);

    if (!note) {
      res.status(404).json({ error: 'Avoir introuvable.' });
      return;
    }
    if (req.auth?.role !== 'ADMIN' && note.created_by_cashier_id !== req.auth?.cashier_id) {
      res.status(403).json({ error: 'Cet avoir appartient à un autre caissier.' });
      return;
    }

    const items = db.prepare(`
      SELECT ri.id, ri.sale_item_id, ri.quantity_refunded, ri.amount_refunded,
        si.unit_price, si.quick_add_name, si.is_quick_add,
        COALESCE(si.product_name_snapshot, p.name, sk.name) as product_name,
        COALESCE(si.variant_label_snapshot, si.size_label_snapshot, sk.variant_label) as size_label
      FROM refund_items ri
      JOIN sale_items si ON si.id = ri.sale_item_id
      LEFT JOIN skus sk ON sk.id = si.sku_id
      LEFT JOIN products p ON p.id = sk.product_id
      WHERE ri.refund_id = ?
      ORDER BY ri.id ASC
    `).all(note.refund_id) as any[];

    res.json({
      ...note,
      tax_breakdown: parseBreakdown(note.tax_breakdown_json),
      items: items.map(item => ({
        ...item,
        description: item.is_quick_add
          ? item.quick_add_name || 'Article'
          : [item.product_name, item.size_label].filter(Boolean).join(' · ') || 'Article'
      }))
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération de l’avoir.' });
  }
});
