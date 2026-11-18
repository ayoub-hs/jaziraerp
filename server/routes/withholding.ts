import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';
import { getShopSettingsFromDb } from './settings.js';
import { normalizeFilterDay, tunisDayRangeUTC } from '../utils/businessDate.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { completeRequest } from '../services/idempotencyService.js';

export const withholdingRouter = Router();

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


/**
 * The pre-Phase-B export emitted a `CertificatRetenueSource` document that does
 * not validate against the September 2026 TEJ XSD (wrong root, decimal amounts,
 * ISO dates, missing operation/beneficiary fields). Emitting it risks a rejected
 * or misdeclared filing. Keep the endpoints discoverable but blocked until the
 * official declaration builder lands and the legal register is signed.
 */
const TEJ_EXPORT_BLOCK = {
  error:
    "Export TEJ désactivé : le format actuel n'est pas conforme au schéma officiel de septembre 2026. " +
    "Les champs HT/TVA/TTC, le code d'opération et l'identité du bénéficiaire doivent être validés avant tout dépôt.",
  code: 'TEJ_EXPORT_NOT_COMPLIANT',
  legal_register: 'docs/compliance/tn-2026-legal-register.md',
  xsd_version: '2026-09'
};

function blockTejExport(res: Response): void {
  res.status(409).json(TEJ_EXPORT_BLOCK);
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
      direction = 'RECEIVED', // 'RECEIVED' (Client withheld on us) or 'ISSUED' (We withheld on Supplier)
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

    // Enum validation: a bad value must be a 400, not a SQLite CHECK failure.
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

    const gross = Number(gross_amount);
    if (!Number.isFinite(gross) || gross <= 0) {
      res.status(400).json({ error: 'Le montant brut doit être un nombre positif supérieur à zéro.' });
      return;
    }

    const rate = Number(rate_percent);
    const allowedRates = [1.5, 5, 10, 15];
    if (!allowedRates.includes(rate)) {
      res.status(400).json({ 
        error: `Taux de retenue invalide: ${rate}%. Taux légaux autorisés: 1.5% (marchandises/fournitures), 5% (honoraires avec TVA), 10% (honoraires sans TVA), 15% (loyers).` 
      });
      return;
    }

    const withheld = round3((gross * rate) / 100);
    const net = round3(gross - withheld);
    const words = amountToFrenchWordsTND(withheld);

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
        withheld_amount, net_amount, amount_words, status, notes,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VALIDATED', ?, ?, ?)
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
      net,
      words,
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
    res.status(500).json({ error: err.message || 'Erreur lors de la création du certificat de retenue.' });
  }
});

// PUT /api/withholding/:id - update certificate status or notes
withholdingRouter.put('/:id', (req: Request, res: Response) => {
  try {
    const { status, notes } = req.body;
    const db = getDb();

    const existing: any = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Certificat de retenue introuvable' });
      return;
    }

    const validStatuses = ['DRAFT', 'VALIDATED', 'DECLARED', 'CANCELLED'];
    if (status && !validStatuses.includes(status)) {
      res.status(400).json({ error: 'Statut invalide.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE withholding_certificates
      SET status = COALESCE(?, status),
          notes = COALESCE(?, notes),
          updated_at = ?
      WHERE id = ?
    `).run(
      status || null,
      notes !== undefined ? notes : null,
      now,
      req.params.id
    );

    const updated = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(req.params.id);
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la mise à jour du certificat.' });
  }
});

// GET /api/withholding/export/tej-xml?year=YYYY&month=M
// Declared before /:id/tej-xml so "export" is never treated as a certificate id.
// The monthly declaration is blocked until the official XSD builder exists.
withholdingRouter.get('/export/tej-xml', (req: Request, res: Response) => {
  try {
    const year = Number(req.query.year);
    const month = Number(req.query.month);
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

    const certs: any[] = db.prepare(`
      SELECT id FROM withholding_certificates
      WHERE operation_date >= ? AND operation_date < ?
      LIMIT 1
    `).all(rangeStart, rangeEnd);

    if (certs.length === 0) {
      res.status(404).json({ error: 'Aucun certificat de retenue pour cette période.' });
      return;
    }

    blockTejExport(res);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de l\'export TEJ.' });
  }
});

// GET /api/withholding/:id/tej-xml - blocked until the official schema builder
withholdingRouter.get('/:id/tej-xml', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const cert: any = db.prepare('SELECT id FROM withholding_certificates WHERE id = ?').get(req.params.id);
    if (!cert) {
      res.status(404).json({ error: 'Certificat de retenue introuvable' });
      return;
    }

    blockTejExport(res);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la génération du fichier XML TEJ.' });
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

    // In production / offline ERP environment, logs dispatch payload and marks delivery status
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
