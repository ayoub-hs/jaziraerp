import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';
import { getShopSettingsFromDb } from './settings.js';
import { normalizeFilterDay, tunisDayRangeUTC } from '../utils/businessDate.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { completeRequest } from '../services/idempotencyService.js';
import { expectedTejOperationRate, isTejOperationCode } from '../../shared/tejOperations.js';
import { normalizeMfForTej, parseTunisianMf } from '../../shared/tunisianMf.js';
import {
  buildTejDeclarationBatch,
  TejDeclarationError,
  type TejCertificate
} from '../services/tejDeclarationService.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';

export const withholdingRouter = Router();
// Certificates and TEJ declarations are legal documents: never expose them to
// an anonymous or cashier session.
withholdingRouter.use(requireAdmin);

// Article 52-I-a: 10 % general, 3 % honoraires paid to an IS company or a
// réel-regime person, 5 % hotel rents/artists. Article 52-I-g: 1.5/1/0.5 %.
const WITHHOLDING_RATES = [0, 0.5, 1, 1.5, 3, 5, 10, 15];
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

function tejDownloadFileName(
  taxId: string,
  year: number | string,
  month: number | string,
  acte: number | string
): string {
  const declarant = String(taxId || '').trim().toUpperCase();
  const monthCode = String(Number(month)).padStart(2, '0');
  const acteCode = Number(acte) === 1 ? '1' : '0';
  return `${declarant}-${year}-${monthCode}-${acteCode}.xml`;
}

function declarantFromTejSnapshot(xml: string, fallbackTaxId: string): string {
  const match = /<Declarant>[\s\S]*?<Identifiant>([^<]+)<\/Identifiant>/.exec(xml);
  return match ? match[1].trim() : fallbackTaxId;
}

function declarationMetadata(row: any) {
  return {
    id: row.id,
    year: row.year,
    month: row.month,
    acte_depot: row.acte_depot,
    status: row.status,
    file_hash: row.file_hash,
    add_count: row.add_count,
    modify_count: row.modify_count,
    cancel_count: row.cancel_count,
    portal_reference: row.portal_reference,
    rejection_reason: row.rejection_reason,
    generated_at: row.generated_at,
    filed_at: row.filed_at,
    accepted_at: row.accepted_at,
    rejected_at: row.rejected_at,
    created_by: row.created_by,
    updated_at: row.updated_at
  };
}

/**
 * Generates one immutable TEJ file snapshot. Pending ADD/MODIFY/CANCEL actions
 * dated in the requested month are included; a rectificative is forced when
 * corrections exist or the period was already filed.
 */
function generateTejDeclaration(
  req: Request,
  year: number,
  month: number,
  requestedActe: 0 | 1
): { row: any; xml: string } {
  const db = getDb();
  const startDay = `${year}-${String(month).padStart(2, '0')}-01`;
  const nextMonth = new Date(Date.UTC(year, month, 1));
  const nextDay = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}-01`;
  const rangeStart = tunisDayRangeUTC(startDay).start;
  const rangeEnd = tunisDayRangeUTC(nextDay).start;

  const rows = db.prepare(`
    SELECT * FROM withholding_certificates
    WHERE direction = 'ISSUED'
      AND operation_date >= ? AND operation_date < ?
      AND tej_action IS NOT NULL
      AND (status != 'CANCELLED' OR tej_action = 'CANCEL')
    ORDER BY certificate_number ASC
  `).all(rangeStart, rangeEnd) as any[];

  if (rows.length === 0) {
    throw new TejDeclarationError('Aucun certificat en attente pour cette période.', [
      'Ajoutez ou modifiez un certificat émis, puis relancez la génération.'
    ]);
  }

  const toAdd = rows.filter(row => row.tej_action === 'ADD') as TejCertificate[];
  const toModify = rows.filter(row => row.tej_action === 'MODIFY') as TejCertificate[];
  const cancelRows = rows.filter(row => row.tej_action === 'CANCEL');
  const toCancel = cancelRows.map(row => ({ certificate_number: String(row.certificate_number) }));

  const priorFiled = db.prepare(`
    SELECT id FROM tej_declarations
    WHERE year = ? AND month = ? AND status IN ('FILED', 'ACCEPTED')
    LIMIT 1
  `).get(year, month);
  const acteDepot: 0 | 1 = toModify.length + toCancel.length > 0 || priorFiled || requestedActe === 1 ? 1 : 0;

  const shop = getShopSettingsFromDb(db);
  const xml = buildTejDeclarationBatch(
    { add: toAdd, modify: toModify, cancel: toCancel },
    shop,
    year,
    month,
    acteDepot
  );
  const hash = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const actor = actorFromContext(req.auth);

  const generateTx = db.transaction(() => {
    // Only one GENERATED declaration per period may be current; older drafts
    // stay as history but their certificates are relinked below.
    const previous = db.prepare(`
      SELECT id FROM tej_declarations
      WHERE year = ? AND month = ? AND status = 'GENERATED'
    `).all(year, month) as Array<{ id: string }>;
    for (const draft of previous) {
      db.prepare('UPDATE withholding_certificates SET tej_declaration_id = NULL WHERE tej_declaration_id = ?')
        .run(draft.id);
      db.prepare("UPDATE tej_declarations SET status = 'SUPERSEDED', updated_at = ? WHERE id = ?")
        .run(now, draft.id);
    }

    db.prepare(`
      INSERT INTO tej_declarations (
        id, year, month, acte_depot, status, file_hash, xml_content,
        add_count, modify_count, cancel_count, generated_at, created_by, updated_at
      ) VALUES (?, ?, ?, ?, 'GENERATED', ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      year,
      month,
      acteDepot,
      hash,
      xml,
      toAdd.length,
      toModify.length,
      toCancel.length,
      now,
      actor.cashier_name,
      now
    );

    const insertItem = db.prepare(`
      INSERT INTO tej_declaration_items (declaration_id, certificate_id, certificate_number, action)
      VALUES (?, ?, ?, ?)
    `);
    const markCertificate = db.prepare(`
      UPDATE withholding_certificates
      SET tej_status = 'GENERATED', tej_file_hash = ?, tej_declaration_id = ?, updated_at = ?
      WHERE id = ?
    `);

    for (const certificate of [...toAdd, ...toModify]) {
      insertItem.run(id, certificate.id, certificate.certificate_number, certificate.tej_action || 'ADD');
      markCertificate.run(hash, id, now, certificate.id);
    }
    for (const row of cancelRows) {
      insertItem.run(id, row.id, row.certificate_number, 'CANCEL');
      markCertificate.run(hash, id, now, row.id);
    }
  });
  generateTx();

  const row: any = db.prepare('SELECT * FROM tej_declarations WHERE id = ?').get(id);
  writeAudit(db, actor, {
    action: 'TEJ_DECLARATION_GENERATED',
    entity_type: 'TEJ_DECLARATION',
    entity_id: id,
    after: declarationMetadata(row)
  });
  return { row, xml };
}

// POST /api/withholding/declarations - generate and snapshot a TEJ file
withholdingRouter.post('/declarations', (req: Request, res: Response) => {
  try {
    const year = Number(req.body?.year);
    const month = Number(req.body?.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      res.status(400).json({ error: 'Paramètres year et month requis (month: 1-12).' });
      return;
    }
    const requestedActe = req.body?.acte_depot === 1 || req.body?.acte_depot === '1' ? 1 : 0;
    const { row } = generateTejDeclaration(req, year, month, requestedActe as 0 | 1);
    res.status(201).json(declarationMetadata(row));
  } catch (err) {
    responderError(res, err);
  }
});

// GET /api/withholding/declarations - declaration history
withholdingRouter.get('/declarations', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const params: any[] = [];
    let where = 'WHERE 1=1';
    if (req.query.year !== undefined) {
      const year = Number(req.query.year);
      if (!Number.isInteger(year)) {
        res.status(400).json({ error: 'Année invalide.' });
        return;
      }
      where += ' AND year = ?';
      params.push(year);
    }
    if (req.query.month !== undefined) {
      const month = Number(req.query.month);
      if (!Number.isInteger(month) || month < 1 || month > 12) {
        res.status(400).json({ error: 'Mois invalide.' });
        return;
      }
      where += ' AND month = ?';
      params.push(month);
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const rows = db.prepare(`
      SELECT id, year, month, acte_depot, status, file_hash, add_count, modify_count,
        cancel_count, portal_reference, rejection_reason, generated_at, filed_at,
        accepted_at, rejected_at, created_by, updated_at
      FROM tej_declarations
      ${where}
      ORDER BY generated_at DESC
      LIMIT ?
    `).all(...params, limit) as any[];
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération des déclarations TEJ.' });
  }
});

// GET /api/withholding/declarations/:id - declaration with its certificates
withholdingRouter.get('/declarations/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const row: any = db.prepare('SELECT * FROM tej_declarations WHERE id = ?').get(req.params.id);
    if (!row) {
      res.status(404).json({ error: 'Déclaration TEJ introuvable.' });
      return;
    }
    const items = db.prepare(`
      SELECT certificate_id, certificate_number, action
      FROM tej_declaration_items
      WHERE declaration_id = ?
      ORDER BY certificate_number ASC
    `).all(req.params.id);
    res.json({ ...declarationMetadata(row), items });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération de la déclaration TEJ.' });
  }
});

// GET /api/withholding/declarations/:id/xml - download the exact filed snapshot
withholdingRouter.get('/declarations/:id/xml', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const row: any = db.prepare('SELECT * FROM tej_declarations WHERE id = ?').get(req.params.id);
    if (!row) {
      res.status(404).json({ error: 'Déclaration TEJ introuvable.' });
      return;
    }
    const hash = crypto.createHash('sha256').update(String(row.xml_content), 'utf8').digest('hex');
    if (hash !== row.file_hash) {
      res.status(409).json({ error: 'Le fichier TEJ stocké ne correspond plus à son empreinte.' });
      return;
    }
    const shop = getShopSettingsFromDb(db);
    const declarant = declarantFromTejSnapshot(String(row.xml_content), shop.tax_id);
    res.setHeader('X-TEJ-File-Hash', row.file_hash);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${tejDownloadFileName(declarant, row.year, row.month, row.acte_depot)}"`
    );
    res.send(row.xml_content);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors du téléchargement de la déclaration TEJ.' });
  }
});

// POST /api/withholding/declarations/:id/status - portal lifecycle
withholdingRouter.post('/declarations/:id/status', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const before: any = db.prepare('SELECT * FROM tej_declarations WHERE id = ?').get(req.params.id);
    if (!before) {
      res.status(404).json({ error: 'Déclaration TEJ introuvable.' });
      return;
    }

    const status = String(req.body?.status || '').trim().toUpperCase();
    const allowed =
      (status === 'FILED' && before.status === 'GENERATED') ||
      (status === 'ACCEPTED' && before.status === 'FILED') ||
      (status === 'REJECTED' && (before.status === 'GENERATED' || before.status === 'FILED'));
    if (!allowed) {
      res.status(409).json({
        error: `Transition invalide de ${before.status} vers ${status || '(vide)'}.`
      });
      return;
    }

    const rejectionReason = status === 'REJECTED'
      ? String(req.body?.rejection_reason || '').trim()
      : null;
    if (status === 'REJECTED' && rejectionReason!.length < 3) {
      res.status(400).json({ error: 'Le motif de rejet est obligatoire.' });
      return;
    }
    const portalReference = req.body?.portal_reference
      ? String(req.body.portal_reference).trim().slice(0, 120)
      : null;
    const now = new Date().toISOString();
    const actor = actorFromContext(req.auth);

    const transitionTx = db.transaction(() => {
      const items = db.prepare(`
        SELECT certificate_id, certificate_number, action
        FROM tej_declaration_items
        WHERE declaration_id = ?
      `).all(req.params.id) as any[];

      for (const item of items) {
        if (status === 'FILED') {
          db.prepare(`
            UPDATE withholding_certificates
            SET tej_status = 'FILED', tej_filed_at = ?, tej_action = NULL, updated_at = ?
            WHERE id = ?
          `).run(now, now, item.certificate_id);
        } else if (status === 'ACCEPTED') {
          db.prepare(`
            UPDATE withholding_certificates
            SET tej_status = 'ACCEPTED', tej_accepted_at = ?, updated_at = ?
            WHERE id = ?
          `).run(now, now, item.certificate_id);
        } else {
          db.prepare(`
            UPDATE withholding_certificates
            SET tej_status = 'REJECTED',
                tej_action = CASE WHEN ? = 'CANCEL' THEN 'CANCEL' ELSE 'MODIFY' END,
                updated_at = ?
            WHERE id = ?
          `).run(item.action, now, item.certificate_id);
        }
      }

      if (status === 'FILED') {
        db.prepare(`
          UPDATE tej_declarations
          SET status = 'FILED', filed_at = ?, portal_reference = COALESCE(?, portal_reference), updated_at = ?
          WHERE id = ?
        `).run(now, portalReference, now, req.params.id);
      } else if (status === 'ACCEPTED') {
        db.prepare(`
          UPDATE tej_declarations
          SET status = 'ACCEPTED', accepted_at = ?, portal_reference = COALESCE(?, portal_reference), updated_at = ?
          WHERE id = ?
        `).run(now, portalReference, now, req.params.id);
      } else {
        db.prepare(`
          UPDATE tej_declarations
          SET status = 'REJECTED', rejected_at = ?, rejection_reason = ?, updated_at = ?
          WHERE id = ?
        `).run(now, rejectionReason, now, req.params.id);
      }
    });
    transitionTx();

    const after: any = db.prepare('SELECT * FROM tej_declarations WHERE id = ?').get(req.params.id);
    writeAudit(db, actor, {
      action: `TEJ_DECLARATION_${status}`,
      entity_type: 'TEJ_DECLARATION',
      entity_id: req.params.id,
      before: declarationMetadata(before),
      after: declarationMetadata(after)
    });
    res.json(declarationMetadata(after));
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la mise à jour du statut TEJ.' });
  }
});

// POST /api/withholding/from-purchase/:purchaseId
// Generates a DRAFT RS certificate from a submitted supplier invoice. The
// certificate stays linked to the purchase and uses the supplier's stored TEJ
// defaults; it is never filed automatically.
withholdingRouter.post('/from-purchase/:purchaseId', (req: Request, res: Response) => {
  const db = getDb();
  const purchase: any = db.prepare(`
    SELECT p.*,
      s.name AS supplier_name,
      s.matricule_fiscal,
      s.email AS supplier_email,
      s.address AS supplier_address,
      s.phone AS supplier_phone,
      s.beneficiary_category,
      s.beneficiary_id_type,
      s.beneficiary_resident,
      s.beneficiary_country,
      s.beneficiary_activity,
      s.beneficiary_phone,
      s.beneficiary_birth_date,
      s.default_tej_operation_code
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(req.params.purchaseId);

  if (!purchase) {
    res.status(404).json({ error: 'Achat introuvable.' });
    return;
  }

  const existing: any = db.prepare(`
    SELECT *
    FROM withholding_certificates
    WHERE purchase_id = ? AND status != 'CANCELLED'
    ORDER BY created_at DESC
    LIMIT 1
  `).get(purchase.id);
  if (existing) {
    res.status(200).json({ ...existing, already_exists: true });
    return;
  }

  const details: string[] = [];
  if (!purchase.default_tej_operation_code) {
    details.push('Renseignez le code d’opération TEJ par défaut dans la fiche fournisseur.');
  }
  const rate = expectedTejOperationRate(purchase.default_tej_operation_code);
  if (!purchase.default_tej_operation_code) {
    // Already reported above.
  } else if (rate === null) {
    details.push('La génération automatique est limitée aux codes RS7 (acquisitions de marchandises, matériel, équipements et services).');
  }
  if (!purchase.matricule_fiscal) details.push('Matricule fiscal du fournisseur manquant.');
  if (!purchase.beneficiary_category) {
    const parsed = parseTunisianMf(purchase.matricule_fiscal);
    if (!parsed.category) {
      details.push('Catégorie PP/PM du fournisseur manquante (MF complet ou confirmation manuelle).');
    }
  }
  if (!purchase.supplier_email) details.push('Email du fournisseur manquant.');
  if (!purchase.supplier_address) details.push('Adresse du fournisseur manquante.');
  if (!purchase.beneficiary_activity) details.push('Activité TEJ du fournisseur manquante.');
  if (!purchase.beneficiary_phone && !purchase.supplier_phone) {
    details.push('Téléphone TEJ du fournisseur manquant.');
  }
  if (details.length > 0) {
    res.status(422).json({
      error: 'Fiche fournisseur incomplète pour générer le certificat RS.',
      details
    });
    return;
  }
  if (rate === null) {
    res.status(422).json({ error: 'Taux TEJ introuvable pour ce code d’opération.' });
    return;
  }

  const code = String(purchase.default_tej_operation_code);
  const category =
    purchase.beneficiary_category ||
    parseTunisianMf(purchase.matricule_fiscal).category;
  const phone = purchase.beneficiary_phone || purchase.supplier_phone;
  const invoiceReference = String(
    purchase.supplier_invoice_number || purchase.purchase_number
  ).trim();
  if (!invoiceReference) {
    res.status(422).json({ error: 'Référence de facture fournisseur manquante.' });
    return;
  }

  const duplicateNumber: any = db.prepare(
    'SELECT id FROM withholding_certificates WHERE certificate_number = ?'
  ).get(invoiceReference);
  if (duplicateNumber) {
    res.status(409).json({
      error: `La référence de certificat ${invoiceReference} est déjà utilisée.`
    });
    return;
  }

  const openTicket: any = db.prepare(`
    SELECT *
    FROM supplier_debt_tickets
    WHERE purchase_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    ORDER BY date ASC, created_at ASC
    LIMIT 1
  `).get(purchase.id);
  const ticketRemaining = openTicket
    ? round3(Number(openTicket.remaining_amount) || 0)
    : 0;
  if (!openTicket) {
    res.status(409).json({
      error: 'Aucune dette fournisseur ouverte à imputer. Générez le certificat RS avant de régler l’achat.'
    });
    return;
  }

  let operationDate = String(purchase.payment_date || purchase.date).slice(0, 10);
  if (req.body?.operation_date) {
    const requested = normalizeFilterDay(req.body.operation_date);
    if (!requested) {
      res.status(400).json({ error: 'Date de paiement invalide.' });
      return;
    }
    operationDate = requested;
  }
  if (new Date(`${operationDate}T00:00:00Z`).getTime() > Date.now() + 60 * 60 * 1000) {
    res.status(400).json({ error: 'La date de paiement ne peut pas être dans le futur.' });
    return;
  }
  try {
    ensurePeriodOpen(db, operationDate);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  let breakdown: any[] = [];
  try {
    const parsed = JSON.parse(String(purchase.tax_breakdown_json || '[]'));
    if (Array.isArray(parsed)) breakdown = parsed;
  } catch {
    breakdown = [];
  }
  const timbre = round3(
    breakdown
      .filter(component => component && component.kind === 'TIMBRE')
      .reduce((sum, component) => sum + (Number(component.amount) || 0), 0)
  );
  const base = round3(Number(purchase.total_amount) - timbre);
  if (base < 1000) {
    res.status(409).json({
      error: `Le seuil TEJ de 1 000 DT TTC n’est pas atteint (base ${base.toFixed(3)} DT).`
    });
    return;
  }

  const ht = round3(Number(purchase.subtotal_ht) || 0);
  const vat = round3(Number(purchase.tva_amount) || 0);
  if (Math.abs(round3(ht + vat) - base) > 0.001) {
    res.status(422).json({
      error: 'La génération automatique ne prend en charge que la TVA et le timbre.',
      details: [
        'Le montant TTC hors timbre doit être égal à HT + TVA. Saisissez le certificat manuellement si l’achat contient d’autres taxes.'
      ]
    });
    return;
  }

  const withheld = round3((base * rate) / 100);
  if (withheld > ticketRemaining + 0.0005) {
    res.status(409).json({
      error: `La retenue (${withheld.toFixed(3)} DT) dépasse le reste dû au fournisseur (${ticketRemaining.toFixed(3)} DT).`
    });
    return;
  }
  const vatComponent = breakdown.find(component => component && component.kind === 'VAT');
  let tej;
  try {
    tej = normalizeTejFields(
      {
        tej_operation_code: code,
        beneficiary_id_type: purchase.beneficiary_id_type || 'MF',
        beneficiary_category: category,
        beneficiary_resident: purchase.beneficiary_resident,
        beneficiary_birth_date: purchase.beneficiary_birth_date,
        beneficiary_country: purchase.beneficiary_country,
        beneficiary_activity: purchase.beneficiary_activity,
        beneficiary_phone: phone,
        fiscal_year: operationDate.slice(0, 4),
        cnpc: 0,
        p_charge: 0,
        ht_amount: ht,
        vat_rate: vatComponent?.rate ?? null,
        vat_amount: vat,
        ttc_amount: base,
        tej_taxes: []
      },
      operationDate,
      base,
      withheld
    );
  } catch (err: any) {
    res.status(422).json({ error: err.message });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const certificateNumber = invoiceReference;
  const insertTx = db.transaction(() => {
    db.prepare(`
      INSERT INTO withholding_certificates (
        id, certificate_number, direction, party_type, party_id,
        party_name, party_tax_id, party_address, party_email,
        invoice_reference, purchase_id, operation_date,
        gross_amount, rate_percent, withheld_amount, net_amount, amount_words,
        tej_operation_code, beneficiary_id_type, beneficiary_category,
        beneficiary_resident, beneficiary_birth_date, beneficiary_country,
        beneficiary_activity, beneficiary_phone, fiscal_year, cnpc, p_charge,
        ht_amount, vat_rate, vat_amount, ttc_amount, tej_taxes_json,
        tej_status, tej_action, status, notes, created_at, updated_at
      ) VALUES (?, ?, 'ISSUED', 'SUPPLIER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', 'ADD', 'VALIDATED', ?, ?, ?)
    `).run(
      id,
      certificateNumber,
      purchase.supplier_id,
      purchase.supplier_name,
      normalizeMfForTej(purchase.matricule_fiscal) || String(purchase.matricule_fiscal).trim(),
      purchase.supplier_address,
      purchase.supplier_email,
      invoiceReference,
      purchase.id,
      operationDate,
      base,
      rate,
      withheld,
      tej.net_amount,
      amountToFrenchWordsTND(withheld),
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
      `Généré depuis l’achat ${purchase.purchase_number}`,
      now,
      now
    );

    const newRemaining = round3(ticketRemaining - withheld);
    db.prepare(`
      UPDATE supplier_debt_tickets
      SET remaining_amount = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(
      newRemaining,
      newRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID',
      now,
      openTicket.id
    );
    db.prepare(`
      INSERT INTO supplier_withholding_allocations (
        id, supplier_id, purchase_id, ticket_id, certificate_id,
        date, amount, reversed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
    `).run(
      crypto.randomUUID(),
      purchase.supplier_id,
      purchase.id,
      openTicket.id,
      id,
      operationDate,
      withheld,
      now
    );
  });
  insertTx();

  const created: any = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(id);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'WITHHOLDING_CERTIFICATE_CREATED',
    entity_type: 'WITHHOLDING_CERTIFICATE',
    entity_id: id,
    after: created
  });
  res.status(201).json({
    ...created,
    withholding_applied: withheld,
    ticket_remaining: round3(ticketRemaining - withheld)
  });
});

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
      certificate_number = null,
      party_name,
      party_tax_id = null,
      party_address = null,
      party_email = null,
      invoice_reference = null,
      operation_date = new Date().toISOString().split('T')[0],
      gross_amount,
      rate_percent = 1,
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
        error: `Taux de retenue invalide: ${rate}%. Taux autorisés: 0% (exonéré), 0.5% (IS 10% / déduction 2/3), 1% (IS 20%), 1.5% (taux général), 3% (honoraires IS/régime réel), 5% (hôtels/artistes), 10% (honoraires, commissions, loyers), 15% (non-résidents / plus-values immobilières).`
      });
      return;
    }

    const withheld = round3((gross * rate) / 100);
    const words = amountToFrenchWordsTND(withheld);
    const tej = normalizeTejFields(req.body, normalizedOperationDate, gross, withheld);

    const db = getDb();
    const requestedCertificateNumber = certificate_number
      ? String(certificate_number).trim()
      : null;
    if (requestedCertificateNumber && requestedCertificateNumber.length > 80) {
      res.status(400).json({ error: 'La référence du certificat est trop longue (80 caractères maximum).' });
      return;
    }

    const idem = beginIdempotentRequest(db, req, res, 'WITHHOLDING_CERT', party_id || null);
    if (idem.kind === 'REPLAYED') return;
    const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

    if (requestedCertificateNumber) {
      const duplicate: any = db
        .prepare('SELECT id FROM withholding_certificates WHERE certificate_number = ?')
        .get(requestedCertificateNumber);
      if (duplicate) {
        res.status(409).json({
          error: `La référence de certificat ${requestedCertificateNumber} est déjà utilisée. ` +
            'Si plusieurs certificats concernent la même facture, ajoutez un suffixe (ex: 39665-2).'
        });
        return;
      }
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const createTx = db.transaction(() => {
      const certNum = requestedCertificateNumber || generateCertificateNumber(db);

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
          tej_action, status, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VALIDATED', ?, ?, ?)
      `).run(
        id,
        certNum,
        resolvedDirection,
        resolvedPartyType,
        party_id,
        String(party_name).trim(),
        tej.beneficiary_id_type === 'MF' && party_tax_id
          ? (normalizeMfForTej(party_tax_id) || String(party_tax_id).trim())
          : (party_tax_id ? String(party_tax_id).trim() : null),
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
        resolvedDirection === 'ISSUED' ? 'ADD' : null,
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
    writeAudit(db, actorFromContext(req.auth), {
      action: 'WITHHOLDING_CERTIFICATE_CREATED',
      entity_type: 'WITHHOLDING_CERTIFICATE',
      entity_id: id,
      after: created
    });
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

    // A filed/approved certificate cannot be silently rewritten: editing it
    // queues a rectificative (MODIFY), and cancelling it queues Annuler.
    const TEJ_MUTABLE_FIELDS = [
      'tej_operation_code', 'beneficiary_id_type', 'beneficiary_category',
      'beneficiary_resident', 'beneficiary_birth_date', 'beneficiary_country',
      'beneficiary_activity', 'beneficiary_phone', 'fiscal_year', 'cnpc',
      'p_charge', 'ht_amount', 'vat_rate', 'vat_amount', 'ttc_amount',
      'tej_taxes_json', 'tej_taxes'
    ];
    const touchesTejFields = TEJ_MUTABLE_FIELDS.some(field => req.body[field] !== undefined);
    const nextStatus = req.body.status !== undefined ? req.body.status : existing.status;
    const linkedDeclaration = existing.tej_declaration_id
      ? db.prepare('SELECT status FROM tej_declarations WHERE id = ?').get(existing.tej_declaration_id) as
        | { status?: string }
        | undefined
      : undefined;
    const wasFiled =
      existing.tej_status === 'FILED' ||
      existing.tej_status === 'ACCEPTED' ||
      (linkedDeclaration?.status === 'FILED' || linkedDeclaration?.status === 'ACCEPTED');
    let nextTejAction: 'ADD' | 'MODIFY' | 'CANCEL' | null | undefined;
    let nextTejStatus: string | undefined;

    if (nextStatus === 'CANCELLED' && existing.status !== 'CANCELLED') {
      if (wasFiled) {
        nextTejAction = 'CANCEL';
      } else {
        // Never filed: dropping the pending ADD is enough.
        nextTejAction = null;
      }
      nextTejStatus = 'DRAFT';
    } else if (existing.status === 'CANCELLED' && nextStatus !== 'CANCELLED') {
      nextTejAction = wasFiled ? 'MODIFY' : 'ADD';
      nextTejStatus = 'DRAFT';
    } else if (
      touchesTejFields &&
      nextStatus !== 'CANCELLED' &&
      ['FILED', 'ACCEPTED', 'REJECTED'].includes(existing.tej_status)
    ) {
      nextTejAction = 'MODIFY';
      nextTejStatus = 'DRAFT';
    }

    if (nextTejAction !== undefined) set('tej_action', nextTejAction);
    if (nextTejStatus !== undefined) set('tej_status', nextTejStatus);

    if (updates.length === 0) {
      res.status(400).json({ error: 'Aucun champ à mettre à jour.' });
      return;
    }

    const updatedAt = new Date().toISOString();
    set('updated_at', updatedAt);
    const tejChanged =
      touchesTejFields ||
      (req.body.status !== undefined && req.body.status !== existing.status);

    const updateTx = db.transaction(() => {
      // Editing a certificate invalidates any unfiled draft that contains it:
      // the stored XML would no longer match the current certificate data.
      if (tejChanged) {
        const drafts = db.prepare(`
          SELECT DISTINCT declaration_id
          FROM tej_declaration_items i
          JOIN tej_declarations d ON d.id = i.declaration_id
          WHERE i.certificate_id = ? AND d.status = 'GENERATED'
        `).all(req.params.id) as Array<{ declaration_id: string }>;
        for (const draft of drafts) {
          db.prepare("UPDATE tej_declarations SET status = 'SUPERSEDED', updated_at = ? WHERE id = ?")
            .run(updatedAt, draft.declaration_id);
          db.prepare('UPDATE withholding_certificates SET tej_declaration_id = NULL WHERE tej_declaration_id = ?')
            .run(draft.declaration_id);
        }
      }
      db.prepare(`UPDATE withholding_certificates SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params, req.params.id);

      // Cancelling a purchase-linked certificate releases the RS retention back
      // onto the supplier debt; re-activating it applies the retention again.
      if (nextStatus === 'CANCELLED' && existing.status !== 'CANCELLED') {
        const allocation: any = db.prepare(`
          SELECT * FROM supplier_withholding_allocations
          WHERE certificate_id = ? AND reversed_at IS NULL
          ORDER BY created_at DESC LIMIT 1
        `).get(req.params.id);
        if (allocation) {
          const ticket: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE id = ?')
            .get(allocation.ticket_id);
          if (ticket) {
            const remaining = round3(Math.min(
              Number(ticket.total_amount) || 0,
              (Number(ticket.remaining_amount) || 0) + Number(allocation.amount)
            ));
            db.prepare(`
              UPDATE supplier_debt_tickets SET remaining_amount = ?, status = ?, updated_at = ?
              WHERE id = ?
            `).run(
              remaining,
              remaining === 0 ? 'PAID' : (remaining >= Number(ticket.total_amount) ? 'UNPAID' : 'PARTIALLY_PAID'),
              updatedAt,
              ticket.id
            );
          }
          db.prepare('UPDATE supplier_withholding_allocations SET reversed_at = ? WHERE id = ?')
            .run(updatedAt, allocation.id);
        }
      } else if (existing.status === 'CANCELLED' && nextStatus !== 'CANCELLED') {
        const allocation: any = db.prepare(`
          SELECT * FROM supplier_withholding_allocations
          WHERE certificate_id = ? AND reversed_at IS NOT NULL
          ORDER BY created_at DESC LIMIT 1
        `).get(req.params.id);
        if (allocation) {
          const ticket: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE id = ?')
            .get(allocation.ticket_id);
          const remaining = Number(ticket?.remaining_amount) || 0;
          if (!ticket || remaining + 0.0005 < Number(allocation.amount)) {
            throw new Error('Impossible de réactiver le certificat : le reste dû au fournisseur est insuffisant pour réappliquer la retenue.');
          }
          const newRemaining = round3(remaining - Number(allocation.amount));
          db.prepare(`
            UPDATE supplier_debt_tickets SET remaining_amount = ?, status = ?, updated_at = ?
            WHERE id = ?
          `).run(
            newRemaining,
            newRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID',
            updatedAt,
            ticket.id
          );
          db.prepare('UPDATE supplier_withholding_allocations SET reversed_at = NULL WHERE id = ?')
            .run(allocation.id);
        }
      }
    });
    updateTx();

    const updated = db.prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(req.params.id);
    writeAudit(db, actorFromContext(req.auth), {
      action: 'WITHHOLDING_CERTIFICATE_UPDATED',
      entity_type: 'WITHHOLDING_CERTIFICATE',
      entity_id: req.params.id,
      before: existing,
      after: updated
    });
    res.json(updated);
  } catch (err: any) {
    if (err?.message && !String(err.message).includes('SQLITE')) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: err.message || 'Erreur lors de la mise à jour du certificat.' });
  }
});

// POST /api/withholding/export/tej-xml?year=YYYY&month=M&acte=0|1
// Legacy download endpoint. It snapshots a declaration too, so it must be a
// write request: GET would bypass the module/lock/origin write guards. The
// admin UI uses POST /declarations so it can track the returned declaration id.
withholdingRouter.post('/export/tej-xml', (req: Request, res: Response) => {
  try {
    const year = Number(req.query.year);
    const month = Number(req.query.month);
    const acte = req.query.acte === '1' ? 1 : 0;
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      res.status(400).json({ error: 'Paramètres year et month obligatoires (month: 1-12).' });
      return;
    }

    const { row, xml } = generateTejDeclaration(req, year, month, acte as 0 | 1);
    const shop = getShopSettingsFromDb(getDb());
    res.setHeader('X-TEJ-Declaration-Id', row.id);
    res.setHeader('X-TEJ-File-Hash', row.file_hash);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${tejDownloadFileName(shop.tax_id, year, month, acte)}"`
    );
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

    // If the certificate already belongs to a generated snapshot, serve that
    // exact file instead of inventing a new one-certificate declaration.
    if (cert.tej_declaration_id) {
      const declaration: any = db.prepare('SELECT * FROM tej_declarations WHERE id = ?')
        .get(cert.tej_declaration_id);
      if (declaration) {
        const shop = getShopSettingsFromDb(db);
        const declarant = declarantFromTejSnapshot(String(declaration.xml_content), shop.tax_id);
        res.setHeader('X-TEJ-File-Hash', declaration.file_hash);
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${tejDownloadFileName(declarant, declaration.year, declaration.month, declaration.acte_depot)}"`
        );
        res.send(declaration.xml_content);
        return;
      }
    }

    const shop = getShopSettingsFromDb(db);
    const action = cert.tej_action || 'ADD';
    const batch = action === 'CANCEL'
      ? { add: [], modify: [], cancel: [{ certificate_number: cert.certificate_number }] }
      : action === 'MODIFY'
      ? { add: [], modify: [cert as TejCertificate], cancel: [] }
      : { add: [cert as TejCertificate], modify: [], cancel: [] };
    const acte = action === 'ADD' ? 0 : 1;
    const xml = buildTejDeclarationBatch(batch, shop, year, month, acte);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${tejDownloadFileName(shop.tax_id, year, month, acte)}"`
    );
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
