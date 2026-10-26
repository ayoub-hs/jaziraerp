import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';

export const cashiersRouter = Router();

// GET /api/cashiers - list all active cashiers (PIN is omitted for security)
cashiersRouter.get('/', (req: Request, res: Response) => {
  const db = getDb();
  const { all } = req.query;
  const query = all === '1'
    ? 'SELECT id, name, role, active, created_at FROM cashiers ORDER BY name ASC'
    : 'SELECT id, name, role, active, created_at FROM cashiers WHERE active = 1 ORDER BY name ASC';
  const cashiers = db.prepare(query).all();
  res.json(cashiers);
});

// POST /api/cashiers - create a new cashier
cashiersRouter.post('/', (req: Request, res: Response) => {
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

  const created = db.prepare('SELECT id, name, role, active, created_at FROM cashiers WHERE id = ?').get(id);
  res.status(201).json(created);
});

// PUT /api/cashiers/:id - update cashier or reset PIN
cashiersRouter.put('/:id', (req: Request, res: Response) => {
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

  const updated = db.prepare('SELECT id, name, role, active, created_at FROM cashiers WHERE id = ?').get(req.params.id);
  res.json(updated);
});

// POST /api/cashiers/verify-pin - fast PIN authentication for switching cashier
cashiersRouter.post('/verify-pin', (req: Request, res: Response) => {
  const { pin, cashier_id } = req.body;
  const pinStr = String(pin || '').trim();

  if (!pinStr) {
    res.status(400).json({ error: 'Code PIN requis.' });
    return;
  }

  const db = getDb();
  let query = 'SELECT id, name, role, active FROM cashiers WHERE pin = ? AND active = 1';
  const params: any[] = [pinStr];

  if (cashier_id) {
    query += ' AND id = ?';
    params.push(cashier_id);
  }

  const matched: any = db.prepare(query).get(...params);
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
});

// GET /api/cashiers/audit-sales - breakdown of sales and collections by cashier
cashiersRouter.get('/audit-sales', (req: Request, res: Response) => {
  const db = getDb();
  const { session_id, from, to } = req.query;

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
  if (from) {
    query += ' AND date >= ?';
    params.push(String(from));
  }
  if (to) {
    query += ' AND date <= ?';
    params.push(String(to));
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
});
