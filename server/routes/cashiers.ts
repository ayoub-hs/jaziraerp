import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { tunisDayRangeUTC, normalizeFilterDay } from '../utils/businessDate.js';

export const cashiersRouter = Router();

// GET /api/cashiers - list all active cashiers (PIN is omitted for security, has_pin indicates whether PIN is set)
cashiersRouter.get('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { all } = req.query;
    const query = all === '1'
      ? "SELECT id, name, role, active, (pin IS NOT NULL AND pin != '') AS has_pin, created_at FROM cashiers ORDER BY name ASC"
      : "SELECT id, name, role, active, (pin IS NOT NULL AND pin != '') AS has_pin, created_at FROM cashiers WHERE active = 1 ORDER BY name ASC";
    const cashiers = db.prepare(query).all();
    res.json(cashiers);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération des caissiers.' });
  }
});

// POST /api/cashiers - create a new cashier
cashiersRouter.post('/', (req: Request, res: Response) => {
  try {
    const { name, pin, role = 'CASHIER' } = req.body;

    if (!name || String(name).trim().length === 0) {
      res.status(400).json({ error: 'Le nom du caissier est obligatoire.' });
      return;
    }

    const pinStr = String(pin || '').trim();
    if (!/^\d{4}$/.test(pinStr)) {
      res.status(400).json({ error: 'Le code PIN doit comporter exactement 4 chiffres (ex: 1234).' });
      return;
    }

    const validRoles = ['CASHIER', 'MANAGER', 'ADMIN'];
    if (!validRoles.includes(role)) {
      res.status(400).json({ error: 'Rôle invalide: CASHIER, MANAGER ou ADMIN attendu.' });
      return;
    }

    const db = getDb();
    const id = `cashier-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO cashiers (id, name, pin, role, active, created_at)
      VALUES (?, ?, ?, ?, 1, ?)
    `).run(id, String(name).trim(), pinStr, role, now);

    const created = db.prepare("SELECT id, name, role, active, (pin IS NOT NULL AND pin != '') AS has_pin, created_at FROM cashiers WHERE id = ?").get(id);
    res.status(201).json(created);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la création du caissier.' });
  }
});

// PUT /api/cashiers/:id - update cashier or reset PIN
cashiersRouter.put('/:id', (req: Request, res: Response) => {
  try {
    const { name, pin, role, active } = req.body;
    const db = getDb();

    const existing: any = db.prepare('SELECT * FROM cashiers WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Caissier introuvable.' });
      return;
    }

    let pinVal = existing.pin;
    if (pin !== undefined && pin !== null && String(pin).trim() !== '') {
      const pinStr = String(pin).trim();
      if (!/^\d{4}$/.test(pinStr)) {
        res.status(400).json({ error: 'Le code PIN doit comporter exactement 4 chiffres.' });
        return;
      }
      pinVal = pinStr;
    }

    const roleVal = role && ['CASHIER', 'MANAGER', 'ADMIN'].includes(role) ? role : existing.role;
    const activeVal = active !== undefined ? (active ? 1 : 0) : existing.active;
    const nameVal = name !== undefined && String(name).trim().length > 0 ? String(name).trim() : existing.name;

    db.prepare(`
      UPDATE cashiers
      SET name = ?,
          pin = ?,
          role = ?,
          active = ?
      WHERE id = ?
    `).run(nameVal, pinVal, roleVal, activeVal, req.params.id);

    const updated = db.prepare("SELECT id, name, role, active, (pin IS NOT NULL AND pin != '') AS has_pin, created_at FROM cashiers WHERE id = ?").get(req.params.id);
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la mise à jour du caissier.' });
  }
});

// POST /api/cashiers/set-pin - set/initialize PIN for a cashier (e.g. if not configured yet)
cashiersRouter.post('/set-pin', (req: Request, res: Response) => {
  try {
    const effectiveId = req.body.cashier_id || req.body.id;
    const pinStr = String(req.body.pin || req.body.new_pin || '').trim();

    if (!effectiveId) {
      res.status(400).json({ error: 'ID caissier requis.' });
      return;
    }
    if (!/^\d{4}$/.test(pinStr)) {
      res.status(400).json({ error: 'Le code PIN doit comporter exactement 4 chiffres.' });
      return;
    }

    const db = getDb();
    const existing: any = db.prepare('SELECT id, name, role, pin, active FROM cashiers WHERE id = ?').get(effectiveId);
    if (!existing) {
      res.status(404).json({ error: 'Caissier introuvable.' });
      return;
    }

    db.prepare('UPDATE cashiers SET pin = ? WHERE id = ?').run(pinStr, effectiveId);

    res.json({
      ok: true,
      message: 'Code PIN configuré avec succès.',
      cashier: {
        id: existing.id,
        name: existing.name,
        role: existing.role
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la configuration du code PIN.' });
  }
});

// POST /api/cashiers/verify-pin - fast PIN authentication for switching cashier
cashiersRouter.post('/verify-pin', (req: Request, res: Response) => {
  try {
    const effectiveId = req.body.cashier_id || req.body.id;
    const pinStr = String(req.body.pin || '').trim();

    if (!pinStr) {
      res.status(400).json({ error: 'Code PIN requis.' });
      return;
    }

    const db = getDb();

    if (effectiveId) {
      const cashier: any = db.prepare('SELECT id, name, role, pin, active FROM cashiers WHERE id = ?').get(effectiveId);
      if (!cashier) {
        res.status(404).json({ error: 'Caissier introuvable.' });
        return;
      }
      if (cashier.active !== 1) {
        res.status(403).json({ error: 'Ce profil caissier est désactivé.' });
        return;
      }
      if (!cashier.pin || cashier.pin.trim() === '') {
        res.status(400).json({
          ok: false,
          needs_pin_setup: true,
          error: "Ce caissier n'a pas encore de code PIN configuré. Veuillez en saisir un nouveau."
        });
        return;
      }
      if (cashier.pin !== pinStr) {
        res.status(401).json({ error: 'Code PIN incorrect.' });
        return;
      }

      res.json({
        ok: true,
        cashier: {
          id: cashier.id,
          name: cashier.name,
          role: cashier.role
        }
      });
      return;
    }

    const matched: any = db.prepare('SELECT id, name, role, active FROM cashiers WHERE pin = ? AND active = 1').get(pinStr);
    if (!matched) {
      res.status(401).json({ error: 'Code PIN incorrect.' });
      return;
    }

    res.json({
      ok: true,
      cashier: {
        id: matched.id,
        name: matched.name,
        role: matched.role
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la vérification du code PIN.' });
  }
});

// Helper for sales auditing by cashier
function handleCashierAuditSales(req: Request, res: Response) {
  try {
    const db = getDb();
    const { session_id, from, to, start_date, end_date } = req.query;

    const rawFrom = from || start_date;
    const rawTo = to || end_date;

    let query = `
      SELECT
        COALESCE(cashier_name, 'Non assigné') as cashier_name,
        COALESCE(cashier_id, 'unassigned') as cashier_id,
        COUNT(*) as sales_count,
        COALESCE(SUM(total_ttc), 0) as total_sales,
        COALESCE(SUM(cash_paid), 0) as total_cash,
        COALESCE(SUM(check_paid), 0) as total_check,
        COALESCE(SUM(card_paid), 0) as total_card,
        COALESCE(SUM(wallet_paid), 0) as total_wallet,
        COALESCE(SUM(credit_amount), 0) as total_credit
      FROM sales
      WHERE status != 'CANCELLED'
    `;
    const params: any[] = [];

    if (session_id) {
      query += ' AND session_id = ?';
      params.push(String(session_id));
    }
    if (rawFrom) {
      const normFrom = normalizeFilterDay(rawFrom);
      if (normFrom) {
        query += ' AND date >= ?';
        params.push(tunisDayRangeUTC(normFrom).start);
      }
    }
    if (rawTo) {
      const normTo = normalizeFilterDay(rawTo);
      if (normTo) {
        query += ' AND date < ?';
        params.push(tunisDayRangeUTC(normTo).end);
      }
    }

    query += ' GROUP BY cashier_name, cashier_id ORDER BY total_sales DESC';
    const rows: any[] = db.prepare(query).all(...params);

    const enriched = rows.map(r => ({
      cashier_name: r.cashier_name,
      cashier_id: r.cashier_id,
      sales_count: Number(r.sales_count),
      total_sales: round3(Number(r.total_sales)),
      total_cash: round3(Number(r.total_cash)),
      total_check: round3(Number(r.total_check)),
      total_card: round3(Number(r.total_card)),
      total_wallet: round3(Number(r.total_wallet)),
      total_credit: round3(Number(r.total_credit))
    }));

    res.json(enriched);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de l\'analyse des ventes par caissier.' });
  }
}

// GET /api/cashiers/audit-sales - breakdown of sales and collections by cashier
cashiersRouter.get('/audit-sales', handleCashierAuditSales);

// GET /api/cashiers/audit/sales-breakdown - alias for frontend CashiersView
cashiersRouter.get('/audit/sales-breakdown', handleCashierAuditSales);

