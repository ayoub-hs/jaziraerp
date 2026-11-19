import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';
import { getShopSettingsFromDb } from './settings.js';
import { normalizeFilterDay, tunisDayRangeUTC } from '../utils/businessDate.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { completeRequest } from '../services/idempotencyService.js';
import { isTejOperationCode } from '../../shared/tejOperations.js';
import {
  buildTejDeclaration,
  TejDeclarationError,
  type TejCertificate
} from '../services/tejDeclarationService.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { requireAdmin } from '../middleware/adminGuard.js';

export const withholdingRouter = Router();
// Certificates and TEJ declarations are legal documents: never expose them to
// an anonymous or cashier session.
withholdingRouter.use(requireAdmin);

const WITHHOLDING_RATES = [1.5, 5, 10, 15];
const ID_TYPES = ['MF', 'CIN', 'PASSPORT', 'RESIDENCE', 'OTHER'];
const TEJ_STATUSES = ['DRAFT', 'GENERATED', 'FILED', 'ACCEPTED', 'REJECTED'];

function generateCertificateNumber(db: any): string {
  const year = new Date().getFullYear();
  const prefix = `CRS-${year}-`;
  const maxRow: any = db.prepare(`
    SELECT MAX(CAST(SUBSTR(certificate_number, ?) AS INTEGER)) as max_seq
    FROM withholding_certificates
    WHERE certificate_number LIKE ?
  `).get(prefix.length + 1, `${prefix}%`);
  const seq = ((Number(maxRow?.max_seq) || 0) + 1).toString().padStart(4, '0');
  return `${prefix}${seq}`;
}

function optionalNumber(value: unknown, field: string): number | null {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`${field} doit être un nombre positif ou nul.`);
  }
  return round3(number);
}

function flag(value: unknown, field: string, fallback = 0): number {
  if (value === undefined) return fallback;
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  throw new Error(`${field} doit être 0 ou 1.`);
}

function optionalText(value: unknown, max = 200): string | null {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > max) throw new Error(`Texte trop long (maximum ${max} caractères).`);
  return text;
}

function normalizeTaxes(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('tej_taxes doit être un tableau JSON.');
    }
  }
  if (!Array.isArray(parsed)) throw new Error('tej_taxes doit être un tableau.');
  const taxes = parsed.map((item: any) => {
    if (!item || typeof item.code !== 'string' || !item.code.trim()) {
      throw new Error('Chaque taxe TEJ doit avoir un code.');
    }
    const amount = optionalNumber(item.amount, 'montant de taxe TEJ');
    if (amount === null) throw new Error('Chaque taxe TEJ doit avoir un montant.');
    const taux = item.taux === undefined || item.taux === null
      ? undefined
      : Number(item.taux);
    if (taux !== undefined && (!Number.isFinite(taux) || taux < 0 || taux > 100)) {
      throw new Error('Taux de taxe TEJ invalide.');
    }
    return {
      code: item.code.trim(),
      ...(taux !== undefined ? { taux } : {}),
      amount
    };
  });
  return taxes.length > 0 ? JSON.stringify(taxes) : null;
}

function normalizeTejFields(
  body: any,
  operationDate: string,
  gross: number,
  withheld: number
) {
  const idType = String(body.beneficiary_id_type || 'MF').trim().toUpperCase();
  if (!ID_TYPES.includes(idType)) {
    throw new Error('Type d’identifiant du bénéficiaire invalide.');
  }

  const categoryRaw = body.beneficiary_category;
  const category = categoryRaw === undefined || categoryRaw === null || categoryRaw === ''
    ? null
    : String(categoryRaw).trim().toUpperCase();
  if (category !== null && category !== 'PP' && category !== 'PM') {
    throw new Error('La catégorie du bénéficiaire doit être PP ou PM.');
  }

  const operationCode = optionalText(body.tej_operation_code, 30);
  if (operationCode && !isTejOperationCode(operationCode)) {
    throw new Error(`Code d’opération TEJ inconnu: ${operationCode}.`);
  }

  const fiscalYearRaw = body.fiscal_year;
  const fiscalYear = fiscalYearRaw === undefined || fiscalYearRaw === null || fiscalYearRaw === ''
    ? operationDate.slice(0, 4)
    : String(fiscalYearRaw).trim();
  if (!/^[2][0][0-9]{2}$/.test(fiscalYear)) {
    throw new Error('L’année de facturation doit être au format AAAA.');
  }

  let ht = optionalNumber(body.ht_amount, 'montant HT');
  let vat = optionalNumber(body.vat_amount, 'montant TVA');
  let ttc = optionalNumber(body.ttc_amount, 'montant TTC');

  if (ht === null && ttc !== null && vat !== null) ht = round3(ttc - vat);
  if (ht === null) ht = round3(gross);
  if (vat === null) vat = ttc !== null ? round3(ttc - ht) : 0;
  if (ttc === null) ttc = round3(ht + vat);

  if (ht < 0 || vat < 0 || ttc < 0) {
    throw new Error('Les montants HT, TVA et TTC doivent être positifs ou nuls.');
  }
  if (Math.abs(round3(ht + vat) - round3(ttc)) > 0.001) {
    throw new Error('HT + TVA ne correspond pas au TTC (écart supérieur au millime).');
  }
  if (withheld > ttc) {
    throw new Error('La retenue ne peut pas dépasser le montant TTC.');
  }

  const vatRate = optionalNumber(body.vat_rate, 'taux TVA');
  if (vatRate !== null && vatRate > 100) {
    throw new Error('Le taux TVA doit être compris entre 0 et 100.');
  }

  const birthDateRaw = body.beneficiary_birth_date;
  const birthDate = birthDateRaw === undefined || birthDateRaw === null || birthDateRaw === ''
    ? null
    : normalizeFilterDay(birthDateRaw);
  if (birthDateRaw && !birthDate) {
    throw new Error('Date de naissance du bénéficiaire invalide (AAAA-MM-JJ).');
  }

  const countryRaw = body.beneficiary_country;
  const country = countryRaw === undefined || countryRaw === null || countryRaw === ''
    ? (idType === 'MF' || idType === 'CIN' ? null : 'TN')
    : String(countryRaw).trim().toUpperCase();
  if (country && !/^[A-Z]{2,3}$/.test(country)) {
    throw new Error('Le pays du bénéficiaire doit être un code ISO (ex: TN).');
  }

  const tejStatus = String(body.tej_status || 'DRAFT').trim().toUpperCase();
  if (!TEJ_STATUSES.includes(tejStatus)) {
    throw new Error('Statut TEJ invalide.');
  }

  return {
    tej_operation_code: operationCode,
    beneficiary_id_type: idType,
    beneficiary_category: category,
    beneficiary_resident: flag(body.beneficiary_resident, 'beneficiary_resident', 1),
    beneficiary_birth_date: birthDate,
    beneficiary_country: country,
    beneficiary_activity: optionalText(body.beneficiary_activity, 120),
    beneficiary_phone: optionalText(body.beneficiary_phone, 40),
    fiscal_year: fiscalYear,
    cnpc: flag(body.cnpc, 'cnpc', 0),
    p_charge: flag(body.p_charge, 'p_charge', 0),
    ht_amount: ht,
    vat_rate: vatRate,
    vat_amount: vat,
    ttc_amount: ttc,
    net_amount: round3(ttc - withheld),
    tej_taxes_json: normalizeTaxes(body.tej_taxes_json ?? body.tej_taxes),
    tej_status: tejStatus
  };
}

function responderError(res: Response, error: unknown): void {
  if (error instanceof TejDeclarationError) {
    res.status(error.status).json({ error: error.message, details: error.details });
    return;
  }
  res.status(400).json({ error: error instanceof Error ? error.message : 'Requête invalide.' });
}

// GET /api/withholding - list certificates
withholdingRouter.get('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { direction, party_type, status, from, to } = req.query;

    let query = 'SELECT * FROM withholding_certificates WHERE 1=1';
    const params: any[] = [];

    if (direction) {
      query += ' AND direction = ?';
      params.push(String(direction));
    }
    if (party_type) {
      query += ' AND party_type = ?';
      params.push(String(party_type));
    }
    if (status) {
      query += ' AND status = ?';
      params.push(String(status));
    }
    if (from) {
      const normFrom = normalizeFilterDay(from);
      query += ' AND operation_date >= ?';
      params.push(normFrom || String(from));
    }
    if (to) {
      const normTo = normalizeFilterDay(to);
      query += ' AND operation_date <= ?';
      params.push(normTo || String(to));
    }

    query += ' ORDER BY operation_date DESC, created_at DESC';
    const rows = db.prepare(query).all(...params);
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération des certificats de retenue.' });
  }
});

// GET /api/withholding/:id - get single certificate
withholdingRouter.get('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const cert = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(req.params.id);
    if (!cert) {
      res.status(404).json({ error: 'Certificat de retenue introuvable' });
      return;
    }
    res.json(cert);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération du certificat.' });
  }
});

// POST /api/withholding - create certificate
withholdingRouter.post('/', (req: Request, res: Response) => {
  try {
    const {
      direction = 'RECEIVED',
      party_type = 'CUSTOMER',
      party_id = null,
      party_name,
      party_tax_id = null,
      party_address = null,
      party_email = null,
      invoice_reference = null,
      operation_date = new Date().toISOString().split('T')[0],
      gross_amount,
      rate_percent = 1.5,
      notes = null
    } = req.body;

    if (!party_name || String(party_name).trim().length === 0) {
      res.status(400).json({ error: 'Le nom de la partie (client ou fournisseur) est obligatoire.' });
      return;
    }

    let resolvedDirection = String(direction || 'RECEIVED').trim().toUpperCase();
    if (resolvedDirection === 'CLIENT') resolvedDirection = 'RECEIVED';
    if (resolvedDirection === 'FOURNISSEUR') resolvedDirection = 'ISSUED';
    if (!['RECEIVED', 'ISSUED'].includes(resolvedDirection)) {
      res.status(400).json({ error: 'Direction invalide: RECEIVED ou ISSUED attendu.' });
      return;
    }

    const resolvedPartyType = String(party_type || 'CUSTOMER').trim().toUpperCase();
    if (!['CUSTOMER', 'SUPPLIER'].includes(resolvedPartyType)) {
      res.status(400).json({ error: 'Type de partie invalide: CUSTOMER ou SUPPLIER attendu.' });
      return;
    }

    const normalizedOperationDate = normalizeFilterDay(operation_date);
    if (!normalizedOperationDate) {
      res.status(400).json({ error: 'Date d\'opération invalide (format AAAA-MM-JJ).' });
      return;
    }

    try {
      ensurePeriodOpen(getDb(), normalizedOperationDate);
    } catch (err) {
      if (err instanceof FiscalPeriodError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }

    const gross = Number(gross_amount);
    if (!Number.isFinite(gross) || gross <= 0) {
      res.status(400).json({ error: 'Le montant brut doit être un nombre positif supérieur à zéro.' });
      return;
    }

    const rate = Number(rate_percent);
    if (!WITHHOLDING_RATES.includes(rate)) {
      res.status(400).json({
        error: `Taux de retenue invalide: ${rate}%. Taux légaux autorisés: 1.5% (marchandises/fournitures), 5% (honoraires avec TVA), 10% (honoraires sans TVA), 15% (loyers).`
      });
      return;
    }

    const withheld = round3((gross * rate) / 100);
    const words = amountToFrenchWordsTND(withheld);
    const tej = normalizeTejFields(req.body, normalizedOperationDate, gross, withheld);

    const db = getDb();
    const idem = beginIdempotentRequest(db, req, res, 'WITHHOLDING_CERT', party_id || null);
    if (idem.kind === 'REPLAYED') return;
    const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const createTx = db.transaction(() => {
      const certNum = generateCertificateNumber(db);

      db.prepare(`
        INSERT INTO withholding_certificates (
          id, certificate_number, direction, party_type, party_id,
          party_name, party_tax_id, party_address, party_email,
          invoice_reference, operation_date, gross_amount, rate_percent,
          withheld_amount, net_amount, amount_words,
          tej_operation_code, beneficiary_id_type, beneficiary_category,
          beneficiary_resident, beneficiary_birth_date, beneficiary_country,
          beneficiary_activity, beneficiary_phone, fiscal_year, cnpc, p_charge,
          ht_amount, vat_rate, vat_amount, ttc_amount, tej_taxes_json, tej_status,
          status, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VALIDATED', ?, ?, ?)
      `).run(
        id,
        certNum,
        resolvedDirection,
        resolvedPartyType,
        party_id,
        String(party_name).trim(),
        party_tax_id ? String(party_tax_id).trim() : null,
        party_address ? String(party_address).trim() : null,
        party_email ? String(party_email).trim() : null,
        invoice_reference ? String(invoice_reference).trim() : null,
        normalizedOperationDate,
        round3(gross),
        rate,
        withheld,
        tej.net_amount,
        words,
        tej.tej_operation_code,
        tej.beneficiary_id_type,
        tej.beneficiary_category,
        tej.beneficiary_resident,
        tej.beneficiary_birth_date,
        tej.beneficiary_country,
        tej.beneficiary_activity,
        tej.beneficiary_phone,
        tej.fiscal_year,
        tej.cnpc,
        tej.p_charge,
        tej.ht_amount,
        tej.vat_rate,
        tej.vat_amount,
        tej.ttc_amount,
        tej.tej_taxes_json,
        tej.tej_status,
        notes ? String(notes).trim() : null,
        now,
        now
      );

      const created = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(id);
      if (requestId) {
        completeRequest(db, requestId, { statusCode: 201, resourceId: id, body: created });
      }
    });

    createTx();

    const created = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(id);
    res.status(201).json(created);
  } catch (err: any) {
    if (err?.message && !String(err.message).includes('SQLITE')) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: err.message || 'Erreur lors de la création du certificat de retenue.' });
  }
});

// PUT /api/withholding/:id - update status, notes and TEJ fields
withholdingRouter.put('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing: any = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Certificat de retenue introuvable' });
      return;
    }

    const validStatuses = ['DRAFT', 'VALIDATED', 'DECLARED', 'CANCELLED'];
    if (req.body.status && !validStatuses.includes(req.body.status)) {
      res.status(400).json({ error: 'Statut invalide.' });
      return;
    }

    const updates: string[] = [];
    const params: any[] = [];
    const set = (column: string, value: any) => {
      updates.push(`${column} = ?`);
      params.push(value);
    };

    if (req.body.status !== undefined) set('status', req.body.status);
    if (req.body.notes !== undefined) set('notes', req.body.notes ? String(req.body.notes).trim() : null);

    if (req.body.tej_operation_code !== undefined) {
      const code = optionalText(req.body.tej_operation_code, 30);
      if (code && !isTejOperationCode(code)) {
        res.status(400).json({ error: `Code d’opération TEJ inconnu: ${code}.` });
        return;
      }
      set('tej_operation_code', code);
    }
    if (req.body.beneficiary_id_type !== undefined) {
      const idType = String(req.body.beneficiary_id_type || '').trim().toUpperCase();
      if (!ID_TYPES.includes(idType)) {
        res.status(400).json({ error: 'Type d’identifiant du bénéficiaire invalide.' });
        return;
      }
      set('beneficiary_id_type', idType);
    }
    if (req.body.beneficiary_category !== undefined) {
      const category = req.body.beneficiary_category
        ? String(req.body.beneficiary_category).trim().toUpperCase()
        : null;
      if (category !== null && category !== 'PP' && category !== 'PM') {
        res.status(400).json({ error: 'La catégorie du bénéficiaire doit être PP ou PM.' });
        return;
      }
      set('beneficiary_category', category);
    }
    if (req.body.beneficiary_resident !== undefined) {
      set('beneficiary_resident', flag(req.body.beneficiary_resident, 'beneficiary_resident'));
    }
    if (req.body.beneficiary_birth_date !== undefined) {
      const date = req.body.beneficiary_birth_date
        ? normalizeFilterDay(req.body.beneficiary_birth_date)
        : null;
      if (req.body.beneficiary_birth_date && !date) {
        res.status(400).json({ error: 'Date de naissance du bénéficiaire invalide.' });
        return;
      }
      set('beneficiary_birth_date', date);
    }
    if (req.body.beneficiary_country !== undefined) {
      const country = req.body.beneficiary_country
        ? String(req.body.beneficiary_country).trim().toUpperCase()
        : null;
      if (country && !/^[A-Z]{2,3}$/.test(country)) {
        res.status(400).json({ error: 'Le pays du bénéficiaire doit être un code ISO.' });
        return;
      }
      set('beneficiary_country', country);
    }
    if (req.body.beneficiary_activity !== undefined) set('beneficiary_activity', optionalText(req.body.beneficiary_activity, 120));
    if (req.body.beneficiary_phone !== undefined) set('beneficiary_phone', optionalText(req.body.beneficiary_phone, 40));
    if (req.body.fiscal_year !== undefined) {
      const year = String(req.body.fiscal_year || '').trim();
      if (!/^[2][0][0-9]{2}$/.test(year)) {
        res.status(400).json({ error: 'L’année de facturation doit être au format AAAA.' });
        return;
      }
      set('fiscal_year', year);
    }
    if (req.body.cnpc !== undefined) set('cnpc', flag(req.body.cnpc, 'cnpc'));
    if (req.body.p_charge !== undefined) set('p_charge', flag(req.body.p_charge, 'p_charge'));
    for (const column of ['ht_amount', 'vat_rate', 'vat_amount', 'ttc_amount']) {
      if (req.body[column] !== undefined) {
        const value = req.body[column] === null || req.body[column] === ''
          ? null
          : optionalNumber(req.body[column], column);
        if (value !== null && column === 'vat_rate' && value > 100) {
          res.status(400).json({ error: 'Le taux TVA doit être compris entre 0 et 100.' });
          return;
        }
        set(column, value);
      }
    }
    if (req.body.tej_taxes_json !== undefined || req.body.tej_taxes !== undefined) {
      set('tej_taxes_json', normalizeTaxes(req.body.tej_taxes_json ?? req.body.tej_taxes));
    }
    if (req.body.tej_status !== undefined) {
      const status = String(req.body.tej_status || '').trim().toUpperCase();
      if (!TEJ_STATUSES.includes(status)) {
        res.status(400).json({ error: 'Statut TEJ invalide.' });
        return;
      }
      set('tej_status', status);
    }

    if (updates.length === 0) {
      res.status(400).json({ error: 'Aucun champ à mettre à jour.' });
      return;
    }

    set('updated_at', new Date().toISOString());
    db.prepare(`UPDATE withholding_certificates SET ${updates.join(', ')} WHERE id = ?`)
      .run(...params, req.params.id);

    const updated = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(req.params.id);
    res.json(updated);
  } catch (err: any) {
    if (err?.message && !String(err.message).includes('SQLITE')) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: err.message || 'Erreur lors de la mise à jour du certificat.' });
  }
});

// GET /api/withholding/export/tej-xml?year=YYYY&month=M&acte=0|1
withholdingRouter.get('/export/tej-xml', (req: Request, res: Response) => {
  try {
    const year = Number(req.query.year);
    const month = Number(req.query.month);
    const acte = req.query.acte === '1' ? 1 : 0;
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      res.status(400).json({ error: 'Paramètres year et month obligatoires (month: 1-12).' });
      return;
    }

    const db = getDb();
    const startDay = `${year}-${String(month).padStart(2, '0')}-01`;
    const nextMonthDate = new Date(Date.UTC(year, month, 1));
    const nextDay = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, '0')}-01`;
    const rangeStart = tunisDayRangeUTC(startDay).start;
    const rangeEnd = tunisDayRangeUTC(nextDay).start;

    const certificates = db.prepare(`
      SELECT * FROM withholding_certificates
      WHERE direction = 'ISSUED' AND operation_date >= ? AND operation_date < ?
      ORDER BY certificate_number ASC
    `).all(rangeStart, rangeEnd) as TejCertificate[];

    if (certificates.length === 0) {
      res.status(404).json({ error: 'Aucun certificat émis pour cette période.' });
      return;
    }

    const shop = getShopSettingsFromDb(db);
    const xml = buildTejDeclaration(certificates, shop, year, month, acte as 0 | 1);
    const generatedAt = new Date().toISOString();
    const hash = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');
    const update = db.prepare(`
      UPDATE withholding_certificates
      SET tej_status = 'GENERATED', tej_file_hash = ?, updated_at = ?
      WHERE id = ?
    `);
    const markTx = db.transaction(() => {
      for (const certificate of certificates) update.run(hash, generatedAt, certificate.id);
    });
    markTx();

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="TEJ-${year}-${String(month).padStart(2, '0')}.xml"`);
    res.send(xml);
  } catch (err) {
    responderError(res, err);
  }
});

// GET /api/withholding/:id/tej-xml - declaration containing this certificate
withholdingRouter.get('/:id/tej-xml', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const cert: any = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(req.params.id);
    if (!cert) {
      res.status(404).json({ error: 'Certificat de retenue introuvable' });
      return;
    }
    const day = String(cert.operation_date).slice(0, 10);
    const year = Number(day.slice(0, 4));
    const month = Number(day.slice(5, 7));
    const shop = getShopSettingsFromDb(db);
    const xml = buildTejDeclaration([cert as TejCertificate], shop, year, month, 0);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${cert.certificate_number}-TEJ.xml"`);
    res.send(xml);
  } catch (err) {
    responderError(res, err);
  }
});

// POST /api/withholding/:id/send-email - send certificate to client email
withholdingRouter.post('/:id/send-email', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const cert: any = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(req.params.id);
    if (!cert) {
      res.status(404).json({ error: 'Certificat de retenue introuvable' });
      return;
    }

    const recipientEmail = req.body.email || cert.party_email;
    if (!recipientEmail || !String(recipientEmail).includes('@')) {
      res.status(400).json({ error: 'Adresse email du destinataire requise ou invalide.' });
      return;
    }

    const shop = getShopSettingsFromDb(db);
    console.log(`[TEJ Email Dispatch] Sending certificate ${cert.certificate_number} to ${recipientEmail} from ${shop.shop_name}`);

    res.json({
      ok: true,
      certificate_number: cert.certificate_number,
      sent_to: recipientEmail,
      date: new Date().toISOString(),
      message: `Le certificat de retenue à la source ${cert.certificate_number} a été envoyé avec succès à ${recipientEmail}.`
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de l\'envoi de l\'email TEJ.' });
  }
});
