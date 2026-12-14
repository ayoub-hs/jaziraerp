import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';
import { getShopSettingsFromDb } from './settings.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { completeRequest } from '../services/idempotencyService.js';
import { businessDateISO, normalizeFilterDay } from '../utils/businessDate.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { settleClearedCustomerPaper } from '../services/commercialPaperSettlement.js';

export const commercialPaperRouter = Router();

// GET /api/commercial-paper - list checks and drafts
commercialPaperRouter.get('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { type, direction, status, search, due_before, due_after } = req.query;

    let query = 'SELECT * FROM commercial_paper WHERE 1=1';
    const params: any[] = [];

    if (type) {
      query += ' AND type = ?';
      params.push(String(type));
    }
    if (direction) {
      let resolvedDir = String(direction).trim().toUpperCase();
      if (resolvedDir === 'CLIENT') resolvedDir = 'RECEIVED';
      if (resolvedDir === 'FOURNISSEUR') resolvedDir = 'ISSUED';
      query += ' AND direction = ?';
      params.push(resolvedDir);
    }
    if (status) {
      query += ' AND status = ?';
      params.push(String(status));
    }
    if (search) {
      query += ' AND (paper_number LIKE ? OR drawer_name LIKE ? OR payee_name LIKE ? OR bank_name LIKE ?)';
      const term = `%${search}%`;
      params.push(term, term, term, term);
    }
    if (due_before) {
      const normBefore = normalizeFilterDay(due_before);
      query += ' AND due_date <= ?';
      params.push(normBefore || String(due_before));
    }
    if (due_after) {
      const normAfter = normalizeFilterDay(due_after);
      query += ' AND due_date >= ?';
      params.push(normAfter || String(due_after));
    }

    query += ' ORDER BY issue_date DESC, created_at DESC';
    const rows = db.prepare(query).all(...params);
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération des effets de commerce.' });
  }
});

// GET /api/commercial-paper/summary - aggregate metrics
commercialPaperRouter.get('/summary', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const summary: any = db.prepare(`
      SELECT
        COUNT(CASE WHEN status = 'EN_PORTEFEUILLE' THEN 1 END) as portfolio_count,
        COALESCE(SUM(CASE WHEN status = 'EN_PORTEFEUILLE' THEN amount ELSE 0 END), 0) as portfolio_amount,
        COUNT(CASE WHEN status = 'DEPOSE' THEN 1 END) as deposited_count,
        COALESCE(SUM(CASE WHEN status = 'DEPOSE' THEN amount ELSE 0 END), 0) as deposited_amount,
        COUNT(CASE WHEN status = 'ENCAISSE' THEN 1 END) as cleared_count,
        COALESCE(SUM(CASE WHEN status = 'ENCAISSE' THEN amount ELSE 0 END), 0) as cleared_amount,
        COUNT(CASE WHEN status = 'IMPAYE' THEN 1 END) as bounced_count,
        COALESCE(SUM(CASE WHEN status = 'IMPAYE' THEN amount ELSE 0 END), 0) as bounced_amount
      FROM commercial_paper
    `).get();

    res.json({
      portfolio: { count: summary?.portfolio_count || 0, amount: round3(summary?.portfolio_amount || 0) },
      deposited: { count: summary?.deposited_count || 0, amount: round3(summary?.deposited_amount || 0) },
      cleared: { count: summary?.cleared_count || 0, amount: round3(summary?.cleared_amount || 0) },
      bounced: { count: summary?.bounced_count || 0, amount: round3(summary?.bounced_amount || 0) }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération des métriques des effets.' });
  }
});

// GET /api/commercial-paper/:id - single paper
commercialPaperRouter.get('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const paper = db.prepare('SELECT * FROM commercial_paper WHERE id = ?').get(req.params.id);
    if (!paper) {
      res.status(404).json({ error: 'Effet de commerce (chèque / traite) introuvable.' });
      return;
    }
    res.json(paper);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération de l\'effet de commerce.' });
  }
});

// POST /api/commercial-paper - register new check or traite
commercialPaperRouter.post('/', (req: Request, res: Response) => {
  try {
    const {
      paper_number,
      type = 'CHEQUE',
      direction = 'RECEIVED',
      bank_name,
      agency = null,
      amount,
      drawer_name,
      payee_name,
      issue_date = new Date().toISOString().split('T')[0],
      due_date = null,
      status = 'EN_PORTEFEUILLE',
      sale_id = null,
      purchase_id = null,
      customer_id = null,
      supplier_id = null,
      notes = null,
      verification_reference = null
    } = req.body;

    if (!paper_number || String(paper_number).trim().length === 0) {
      res.status(400).json({ error: 'Le numéro de chèque ou de traite est obligatoire.' });
      return;
    }

    const dbClaim = getDb();
    const idem = beginIdempotentRequest(dbClaim, req, res, 'COMMERCIAL_PAPER');
    if (idem.kind === 'REPLAYED') return;
    const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

    // A new instrument starts in the drawer; later states go through PUT /status
    // so lifecycle dates are consistent.
    if (status !== 'EN_PORTEFEUILLE') {
      res.status(400).json({
        error: "Créez l'effet au statut EN_PORTEFEUILLE puis faites-le évoluer via la mise à jour de statut."
      });
      return;
    }

    const validTypes = ['CHEQUE', 'TRAITE'];
    if (!validTypes.includes(type)) {
      res.status(400).json({ error: 'Type invalide: CHEQUE ou TRAITE attendu.' });
      return;
    }

    let resolvedDirection = String(direction || 'RECEIVED').trim().toUpperCase();
    if (resolvedDirection === 'CLIENT') resolvedDirection = 'RECEIVED';
    if (resolvedDirection === 'FOURNISSEUR') resolvedDirection = 'ISSUED';

    const validDirections = ['RECEIVED', 'ISSUED'];
    if (!validDirections.includes(resolvedDirection)) {
      res.status(400).json({ error: 'Direction invalide: RECEIVED, ISSUED, CLIENT ou FOURNISSEUR attendu.' });
      return;
    }

    if (!bank_name || String(bank_name).trim().length === 0) {
      res.status(400).json({ error: 'Le nom de la banque est obligatoire (ex: BIAT, BNA, Attijari, STB).' });
      return;
    }

    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      res.status(400).json({ error: 'Le montant doit être un nombre positif supérieur à zéro.' });
      return;
    }

    if (!drawer_name || String(drawer_name).trim().length === 0) {
      res.status(400).json({ error: 'Le nom du tireur / émetteur est obligatoire.' });
      return;
    }

    const db = getDb();
    const shop = getShopSettingsFromDb(db);
    const resolvedPayee = payee_name && String(payee_name).trim().length > 0
      ? String(payee_name).trim()
      : (resolvedDirection === 'RECEIVED' ? shop.shop_name : '');

    if (!resolvedPayee) {
      res.status(400).json({ error: 'Le nom du bénéficiaire est obligatoire.' });
      return;
    }

    if (type === 'TRAITE' && !due_date) {
      res.status(400).json({ error: 'La date d\'échéance est obligatoire pour une traite bancaire.' });
      return;
    }

    const roundedAmount = round3(amt);
    const amountWords = amountToFrenchWordsTND(roundedAmount, { checkFormatting: true });

    const normalizedPaperNumber = String(paper_number).trim();
    const existingPaper: any = db.prepare(
      'SELECT id FROM commercial_paper WHERE paper_number = ? AND type = ? AND direction = ?'
    ).get(normalizedPaperNumber, type, resolvedDirection);
    if (existingPaper) {
      res.status(400).json({ error: `Numéro déjà enregistré pour ce type et ce sens: ${normalizedPaperNumber}` });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const normalizedIssueDate = normalizeFilterDay(issue_date) || issue_date;
    const normalizedDueDate = due_date ? (normalizeFilterDay(due_date) || due_date) : null;

    try {
      ensurePeriodOpen(db, normalizedIssueDate);
    } catch (err) {
      if (err instanceof FiscalPeriodError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }

  const createTx = db.transaction(() => {
  db.prepare(`
    INSERT INTO commercial_paper (
      id, paper_number, type, direction, bank_name, agency,
      amount, amount_words, drawer_name, payee_name, issue_date,
      due_date, status, deposit_date, deposit_bank, clearance_date,
      sale_id, purchase_id, customer_id, supplier_id, verification_reference, notes,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    normalizedPaperNumber,
    type,
    resolvedDirection,
    String(bank_name).trim(),
    agency ? String(agency).trim() : null,
    roundedAmount,
    amountWords,
    String(drawer_name).trim(),
    resolvedPayee,
    normalizedIssueDate,
    normalizedDueDate,
    status,
    sale_id || null,
    purchase_id || null,
    customer_id || null,
    supplier_id || null,
    verification_reference ? String(verification_reference).trim() || null : null,
    notes ? String(notes).trim() : null,
    now,
    now
  );

  const created = db.prepare('SELECT * FROM commercial_paper WHERE id = ?').get(id);
  if (requestId) {
    completeRequest(db, requestId, { statusCode: 201, resourceId: id, body: created });
  }
  });

  createTx();

  const created = db.prepare('SELECT * FROM commercial_paper WHERE id = ?').get(id);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'COMMERCIAL_PAPER_CREATED',
    entity_type: 'COMMERCIAL_PAPER',
    entity_id: id,
    after: created
  });
  res.status(201).json(created);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la création de l\'effet de commerce.' });
  }
});

// PUT /api/commercial-paper/:id/status - transition lifecycle
commercialPaperRouter.put('/:id/status', (req: Request, res: Response) => {
  try {
    const { status, deposit_bank, deposit_date, clearance_date, notes } = req.body;
    const db = getDb();

    const existing: any = db.prepare('SELECT * FROM commercial_paper WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Effet de commerce introuvable.' });
      return;
    }

    const validStatuses = ['EN_PORTEFEUILLE', 'DEPOSE', 'ENCAISSE', 'IMPAYE', 'ANNULE'];
    if (!status || !validStatuses.includes(status)) {
      res.status(400).json({ error: `Statut invalide. Statuts autorisés: ${validStatuses.join(', ')}` });
      return;
    }

    // Same status is a harmless retry.
    if (status === existing.status) {
      res.json(existing);
      return;
    }

    const ALLOWED_TRANSITIONS: Record<string, string[]> = {
      EN_PORTEFEUILLE: ['DEPOSE', 'ANNULE'],
      DEPOSE: ['ENCAISSE', 'IMPAYE', 'ANNULE'],
      IMPAYE: ['DEPOSE', 'ANNULE'],
      ENCAISSE: [],
      ANNULE: []
    };
    const allowedNext = ALLOWED_TRANSITIONS[existing.status] || [];
    if (!allowedNext.includes(status)) {
      res.status(409).json({
        error: `Transition invalide de ${existing.status} vers ${status}.`
      });
      return;
    }

    const now = new Date().toISOString();
    const today = businessDateISO();
    let resolvedDepositDate = existing.deposit_date;
    let resolvedDepositBank = existing.deposit_bank;
    let resolvedClearanceDate = existing.clearance_date;

    if (status === 'DEPOSE') {
      if (deposit_date !== undefined && deposit_date !== null && deposit_date !== '') {
        const normalized = normalizeFilterDay(deposit_date);
        if (!normalized) {
          res.status(400).json({ error: 'Date de dépôt invalide (format AAAA-MM-JJ).' });
          return;
        }
        resolvedDepositDate = normalized;
      } else {
        resolvedDepositDate = today;
      }
      resolvedDepositBank = deposit_bank ? String(deposit_bank).trim() : existing.bank_name;
      resolvedClearanceDate = null;
    } else if (status === 'ENCAISSE') {
      if (clearance_date !== undefined && clearance_date !== null && clearance_date !== '') {
        const normalized = normalizeFilterDay(clearance_date);
        if (!normalized) {
          res.status(400).json({ error: "Date d'encaissement invalide (format AAAA-MM-JJ)." });
          return;
        }
        resolvedClearanceDate = normalized;
      } else {
        resolvedClearanceDate = today;
      }
    }

    const eventDate = status === 'DEPOSE'
      ? resolvedDepositDate
      : status === 'ENCAISSE'
      ? resolvedClearanceDate
      : today;

    try {
      ensurePeriodOpen(db, eventDate || today);
    } catch (err) {
      if (err instanceof FiscalPeriodError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }

    let updated: any = null;
    let settlement: any = null;
    const transitionTx = db.transaction(() => {
      db.prepare(`
        UPDATE commercial_paper
        SET status = ?,
            deposit_date = ?,
            deposit_bank = ?,
            clearance_date = ?,
            notes = COALESCE(?, notes),
            updated_at = ?
        WHERE id = ?
      `).run(
        status,
        resolvedDepositDate,
        resolvedDepositBank,
        resolvedClearanceDate,
        notes !== undefined ? notes : null,
        now,
        req.params.id
      );

      updated = db.prepare('SELECT * FROM commercial_paper WHERE id = ?').get(req.params.id);

      // Clearing a customer paper settles the receivable created at sale time.
      // A bounce or cancellation never removes that debt.
      if (status === 'ENCAISSE') {
        settlement = settleClearedCustomerPaper(db, updated);
      }
    });
    transitionTx();

    writeAudit(db, actorFromContext(req.auth), {
      action: 'COMMERCIAL_PAPER_STATUS_CHANGED',
      entity_type: 'COMMERCIAL_PAPER',
      entity_id: String(req.params.id),
      before: existing,
      after: updated,
      metadata: settlement ? { debt_settlement: settlement } : undefined
    });
    res.json(settlement ? { ...updated, debt_settlement: settlement } : updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la mise à jour du statut de l\'effet.' });
  }
});

// GET /api/commercial-paper/:id/print-layout - printable layout calibration
commercialPaperRouter.get('/:id/print-layout', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const paper: any = db.prepare('SELECT * FROM commercial_paper WHERE id = ?').get(req.params.id);
    if (!paper) {
      res.status(404).json({ error: 'Effet de commerce introuvable.' });
      return;
    }

    // Load custom offsets from settings
    const offsetXRow: any = db.prepare("SELECT value FROM settings WHERE key = 'check_print_offset_x_mm'").get();
    const offsetYRow: any = db.prepare("SELECT value FROM settings WHERE key = 'check_print_offset_y_mm'").get();
    const cityRow: any = db.prepare("SELECT value FROM settings WHERE key = 'check_default_city'").get();

    const offsetX = Number(offsetXRow?.value) || 0;
    const offsetY = Number(offsetYRow?.value) || 0;
    const city = cityRow?.value || '';

    // Standard Tunisian check slip physical dimensions (175mm wide, 80mm high)
    const layout = {
      dimensions_mm: { width: 175, height: 80 },
      offsets_mm: { x: offsetX, y: offsetY },
      paper: {
        number: paper.paper_number,
        type: paper.type,
        bank: paper.bank_name,
        amount_num: `# ${paper.amount.toFixed(3)} #`,
        amount_words: paper.amount_words,
        payee: paper.payee_name,
        drawer: paper.drawer_name,
        city: city,
        date: paper.issue_date,
        due_date: paper.due_date,
        barred: true
      },
      // Exact printable field coordinates in mm with offsets applied
      fields: {
        amount_numeric: { x_mm: 130 + offsetX, y_mm: 20 + offsetY, text: `# ${paper.amount.toFixed(3)} #` },
        payee: { x_mm: 35 + offsetX, y_mm: 31 + offsetY, text: paper.payee_name },
        amount_words: { x_mm: 25 + offsetX, y_mm: 41 + offsetY, text: paper.amount_words },
        city_and_date: { x_mm: 110 + offsetX, y_mm: 58 + offsetY, text: `A ${city}, le ${paper.issue_date}` },
        barred_label: { x_mm: 10 + offsetX, y_mm: 12 + offsetY, text: 'NON ENDOSSABLE' }
      }
    };

    res.json(layout);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors du chargement du gabarit d\'impression.' });
  }
});
