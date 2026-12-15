import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { createProductModel, CatalogV2Error } from '../services/catalogV2Service.js';
import { recordStockMove, StockError } from '../services/stockLedgerService.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { isModuleEnabledInDb } from '../middleware/moduleGuard.js';
import { validateMfForWrite } from '../../shared/tunisianMf.js';
import { round3 } from '../utils/money.js';
import { parseCsvRecords } from '../../shared/csv.js';

export const importRouter = Router();

importRouter.use(requireAdmin);

const MAX_ROWS = 5000;
const ITEM_TYPES = new Set(['SIMPLE', 'SERVICE']);
const STOCK_ROLES = new Set(['GOODS', 'RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED']);

class ImportRollback extends Error {}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function numberValue(value: unknown, fallback: number): number {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const number = Number(String(value).replace(',', '.'));
  return Number.isFinite(number) ? number : NaN;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'oui', 'yes'].includes(normalized)) return true;
  if (['0', 'false', 'non', 'no'].includes(normalized)) return false;
  return fallback;
}

function resolveCategory(db: any, name: string): string | null {
  if (!name) return null;
  const existing: any = db.prepare('SELECT id FROM categories WHERE name = ?').get(name);
  if (existing) return existing.id;
  const id = `cat-${crypto.randomUUID()}`;
  db.prepare("INSERT INTO categories (id, name, type, created_at) VALUES (?, ?, 'PRODUCT', ?)")
    .run(id, name, new Date().toISOString());
  return id;
}

function rowError(row: number, err: unknown): { row: number; error: string } {
  if (err instanceof CatalogV2Error) return { row, error: err.message };
  if (err instanceof StockError) return { row, error: err.message };
  if (err instanceof FiscalPeriodError) return { row, error: err.message };
  return { row, error: err instanceof Error ? err.message : String(err) };
}

function runRows(
  db: any,
  records: Array<Record<string, string>>,
  dryRun: boolean,
  apply: (record: Record<string, string>, rowNumber: number) => void
): { errors: Array<{ row: number; error: string }>; created: number } {
  const errors: Array<{ row: number; error: string }> = [];
  let created = 0;
  const run = db.transaction(() => {
    for (const [index, record] of records.entries()) {
      const rowNumber = index + 2;
      try {
        db.transaction(() => {
          apply(record, rowNumber);
          created += 1;
        })();
      } catch (err) {
        errors.push(rowError(rowNumber, err));
      }
    }
    if (errors.length > 0 || dryRun) throw new ImportRollback();
  });
  try {
    run();
  } catch (err) {
    if (!(err instanceof ImportRollback)) throw err;
  }
  return { errors, created };
}

// POST /api/import/articles - CSV import for simple/service articles.
importRouter.post('/articles', (req: Request, res: Response) => {
  const db = getDb();
  const csv = text(req.body?.csv);
  if (!csv) {
    res.status(400).json({ error: 'Le contenu CSV est requis.' });
    return;
  }

  let records: Array<Record<string, string>>;
  try {
    records = parseCsvRecords(csv);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (records.length === 0) {
    res.status(400).json({ error: 'Le fichier CSV ne contient aucune ligne.' });
    return;
  }
  if (records.length > MAX_ROWS) {
    res.status(400).json({ error: `Maximum ${MAX_ROWS} lignes par import.` });
    return;
  }
  const headers = Object.keys(records[0] || {});
  for (const required of ['name', 'sku_code']) {
    if (!headers.includes(required)) {
      res.status(400).json({ error: `Colonne requise manquante : ${required}.` });
      return;
    }
  }

  const dryRun = booleanValue(req.body?.dry_run, false);
  const dateInput = text(req.body?.date) || new Date().toISOString();
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    res.status(400).json({ error: 'Date d’import invalide.' });
    return;
  }
  try {
    ensurePeriodOpen(db, dateInput);
  } catch (err: any) {
    res.status(err.status || 400).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return;
  }

  const batchId = crypto.randomUUID();
  const errors: Array<{ row: number; error: string }> = [];
  let created = 0;

  const run = db.transaction(() => {
    for (const [index, record] of records.entries()) {
      const rowNumber = index + 2;
      try {
        db.transaction(() => {
          const name = text(record.name);
          if (!name) throw new Error('Le nom est obligatoire.');
          const code = text(record.sku_code);
          if (!code) throw new Error('Le code SKU est obligatoire.');

          const itemType = (text(record.item_type) || 'SIMPLE').toUpperCase();
          if (!ITEM_TYPES.has(itemType)) {
            throw new Error('item_type doit être SIMPLE ou SERVICE (les produits variables sont importés manuellement).');
          }
          const stockRole = (text(record.stock_role) || 'GOODS').toUpperCase();
          if (!STOCK_ROLES.has(stockRole)) throw new Error('stock_role invalide.');
          if (itemType === 'SERVICE' && stockRole === 'RAW_MATERIAL') {
            throw new Error('Un service ne peut pas être une matière première.');
          }

          const retail = numberValue(record.retail_price, 0);
          const wholesale = numberValue(record.wholesale_price, 0);
          const cost = numberValue(record.cost_reference, 0);
          const minStock = numberValue(record.min_stock, 0);
          const stockQuantity = numberValue(record.stock_quantity, 0);
          if ([retail, wholesale, cost, minStock, stockQuantity].some(value => !Number.isFinite(value) || value < 0)) {
            throw new Error('Les prix, coûts et quantités doivent être des nombres positifs ou nuls.');
          }

          const rawAllowDecimal = text(record.allow_decimal_qty).toLowerCase();
          let allowDecimalQty: number | undefined;
          if (rawAllowDecimal !== '') {
            if (['1', 'true', 'yes', 'oui'].includes(rawAllowDecimal)) allowDecimalQty = 1;
            else if (['0', 'false', 'no', 'non'].includes(rawAllowDecimal)) allowDecimalQty = 0;
            else throw new Error('allow_decimal_qty doit valoir 0 ou 1 (vide = auto selon l’unité).');
          }

          const categoryId = resolveCategory(db, text(record.category));
          const barcode = text(record.barcode);
          const stockOrigin = text(record.stock_origin).toUpperCase() === 'NO_INVOICE'
            ? 'NO_INVOICE'
            : 'INVOICE';

          const model = createProductModel(db, {
            name,
            item_type: itemType,
            stock_role: stockRole,
            category_id: categoryId,
            skus: [{
              code,
              name,
              base_uom: text(record.base_uom) || 'pc',
              retail_price: retail,
              wholesale_price: wholesale,
              cost_reference: cost,
              min_stock: minStock,
              is_sellable: booleanValue(record.is_sellable, true),
              track_stock: itemType === 'SERVICE' ? false : booleanValue(record.track_stock, true),
              stock_policy: text(record.stock_policy).toUpperCase() === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE',
              ...(allowDecimalQty !== undefined ? { allow_decimal_qty: allowDecimalQty } : {}),
              barcodes: barcode
                ? [{ barcode, type: text(record.barcode_type).toUpperCase() || 'EAN', is_primary: true }]
                : []
            }]
          });

          if (stockQuantity > 0) {
            recordStockMove(db, {
              skuId: model.skus[0].id,
              qtyBase: stockQuantity,
              unitCost: cost,
              moveType: 'OPENING',
              sourceType: 'CSV_IMPORT',
              sourceId: batchId,
              stockOrigin,
              actor: req.auth?.cashier_name || null,
              idempotencyKey: `csv-import:${batchId}:${model.skus[0].id}:${stockOrigin}`
            });
          }
          created += 1;
        })();
      } catch (err) {
        errors.push(rowError(rowNumber, err));
      }
    }

    if (errors.length > 0 || dryRun) {
      throw new ImportRollback();
    }
  });

  try {
    run();
  } catch (err) {
    if (!(err instanceof ImportRollback)) {
      console.error('[import/articles] unexpected rollback', err);
      res.status(500).json({ error: 'Import impossible. Aucune ligne n’a été enregistrée.' });
      return;
    }
  }

  if (errors.length > 0) {
    res.status(422).json({
      dry_run: dryRun,
      valid: false,
      created: 0,
      errors
    });
    return;
  }

  if (!dryRun) {
    writeAudit(db, actorFromContext(req.auth), {
      action: 'CSV_ARTICLES_IMPORTED',
      entity_type: 'CATALOG_IMPORT',
      entity_id: batchId,
      metadata: { rows: created, date: date.toISOString() }
    });
  }

  res.json({
    dry_run: dryRun,
    valid: true,
    created: dryRun ? 0 : created,
    would_create: dryRun ? created : undefined,
    errors: []
  });
});


function readCsvBody(req: Request, res: Response): Array<Record<string, string>> | null {
  const csv = text(req.body?.csv);
  if (!csv) {
    res.status(400).json({ error: 'Le contenu CSV est requis.' });
    return null;
  }
  try {
    const records = parseCsvRecords(csv);
    if (records.length === 0) {
      res.status(400).json({ error: 'Le fichier CSV ne contient aucune ligne.' });
      return null;
    }
    if (records.length > MAX_ROWS) {
      res.status(400).json({ error: `Maximum ${MAX_ROWS} lignes par import.` });
      return null;
    }
    return records;
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return null;
  }
}

// POST /api/import/customers
importRouter.post('/customers', (req: Request, res: Response) => {
  const db = getDb();
  const records = readCsvBody(req, res);
  if (!records) return;
  if (!Object.keys(records[0] || {}).includes('name')) {
    res.status(400).json({ error: 'Colonne requise manquante : name.' });
    return;
  }
  const dryRun = booleanValue(req.body?.dry_run, false);
  const validTypes = new Set(['RETAIL', 'WHOLESALE', 'RESELLER']);
  const batchId = crypto.randomUUID();
  const now = new Date().toISOString();

  const { errors, created } = runRows(db, records, dryRun, record => {
    const name = text(record.name);
    if (!name) throw new Error('Le nom est obligatoire.');
    const type = (text(record.type) || 'RETAIL').toUpperCase();
    if (!validTypes.has(type)) throw new Error('type doit être RETAIL, WHOLESALE ou RESELLER.');
    if (type === 'RESELLER' && !isModuleEnabledInDb('reseller')) {
      throw new Error('Le profil revendeur est désactivé.');
    }
    const mfCheck = validateMfForWrite(text(record.matricule_fiscal) || null);
    if (!mfCheck.ok) throw new Error(`Matricule fiscal invalide : ${mfCheck.error}`);
    const wallet = numberValue(record.wallet_balance, 0);
    const credit = text(record.credit_limit) === '' ? null : numberValue(record.credit_limit, NaN);
    if (!Number.isFinite(wallet) || wallet < 0 || (credit !== null && (!Number.isFinite(credit) || credit < 0))) {
      throw new Error('Le portefeuille et le plafond de crédit doivent être positifs ou nuls.');
    }
    const postal = text(record.postal_code);
    if (postal !== '' && !/^\d{4}$/.test(postal)) throw new Error('Code postal invalide.');
    const country = (text(record.country) || 'TN').toUpperCase();
    if (!/^[A-Z]{2,3}$/.test(country)) throw new Error('Code pays invalide.');
    const id = crypto.randomUUID();
    const discount = type === 'RESELLER'
      ? Math.max(0, Math.min(100, numberValue(record.reseller_discount_percent, 0) || 0))
      : 0;
    db.prepare(`
      INSERT INTO customers (
        id, name, phone, address, city, postal_code, country, public_entity,
        matricule_fiscal, email, type, reseller_discount_percent, wallet_balance,
        credit_limit, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      id,
      name,
      text(record.phone) || null,
      text(record.address) || null,
      text(record.city) || null,
      postal || null,
      country,
      text(record.matricule_fiscal) || null,
      text(record.email) || null,
      type,
      discount,
      round3(wallet),
      credit === null ? null : round3(credit),
      now,
      now
    );
    if (wallet > 0) {
      db.prepare(`
        INSERT INTO customer_wallet_transactions
          (id, customer_id, date, type, amount, reference_id, notes, created_at)
        VALUES (?, ?, ?, 'TOP_UP', ?, NULL, 'Solde initial (import CSV)', ?)
      `).run(crypto.randomUUID(), id, now, round3(wallet), now);
    }
  });

  if (errors.length > 0) {
    res.status(422).json({ dry_run: dryRun, valid: false, created: 0, errors });
    return;
  }
  if (!dryRun) {
    writeAudit(db, actorFromContext(req.auth), {
      action: 'CSV_CUSTOMERS_IMPORTED',
      entity_type: 'CUSTOMER_IMPORT',
      entity_id: batchId,
      metadata: { rows: created }
    });
  }
  res.json({ dry_run: dryRun, valid: true, created: dryRun ? 0 : created, would_create: dryRun ? created : undefined, errors: [] });
});

// POST /api/import/suppliers
importRouter.post('/suppliers', (req: Request, res: Response) => {
  const db = getDb();
  const records = readCsvBody(req, res);
  if (!records) return;
  if (!Object.keys(records[0] || {}).includes('name')) {
    res.status(400).json({ error: 'Colonne requise manquante : name.' });
    return;
  }
  const dryRun = booleanValue(req.body?.dry_run, false);
  const batchId = crypto.randomUUID();
  const now = new Date().toISOString();

  const { errors, created } = runRows(db, records, dryRun, record => {
    const name = text(record.name);
    if (!name) throw new Error('Le nom est obligatoire.');
    const mfCheck = validateMfForWrite(text(record.matricule_fiscal) || null);
    if (!mfCheck.ok) throw new Error(`Matricule fiscal invalide : ${mfCheck.error}`);
    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, email, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      id,
      name,
      text(record.phone) || null,
      text(record.address) || null,
      text(record.matricule_fiscal) || null,
      text(record.email) || null,
      now,
      now
    );
  });

  if (errors.length > 0) {
    res.status(422).json({ dry_run: dryRun, valid: false, created: 0, errors });
    return;
  }
  if (!dryRun) {
    writeAudit(db, actorFromContext(req.auth), {
      action: 'CSV_SUPPLIERS_IMPORTED',
      entity_type: 'SUPPLIER_IMPORT',
      entity_id: batchId,
      metadata: { rows: created }
    });
  }
  res.json({ dry_run: dryRun, valid: true, created: dryRun ? 0 : created, would_create: dryRun ? created : undefined, errors: [] });
});
