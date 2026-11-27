import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { getShopSettingsFromDb } from './settings.js';
import { LEGAL_ARCHIVE_FORMAT } from '../../shared/branding.js';
import { normalizeFilterDay, tunisDayRangeUTC } from '../utils/businessDate.js';

export const exportsRouter = Router();
exportsRouter.use(requireAdmin);

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function monthKeysBetween(from: string, to: string): string[] {
  const keys: string[] = [];
  const [fromYear, fromMonth] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);
  let year = fromYear;
  let month = fromMonth;
  while (year < toYear || (year === toYear && month <= toMonth)) {
    keys.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return keys;
}

// GET /api/exports/legal-archive?from=YYYY-MM-DD&to=YYYY-MM-DD
// Reproducible JSON bundle for the accountant: documents, TEJ files, fiscal
// periods, audit entries and a payload hash. Admin-only.
exportsRouter.get('/legal-archive', (req: Request, res: Response) => {
  try {
    const from = normalizeFilterDay(req.query.from);
    const to = normalizeFilterDay(req.query.to);
    if (!from || !to) {
      res.status(400).json({ error: 'Paramètres from et to requis (AAAA-MM-JJ).' });
      return;
    }
    if (from > to) {
      res.status(400).json({ error: 'La date de début doit précéder la date de fin.' });
      return;
    }

    const start = tunisDayRangeUTC(from).start;
    const end = tunisDayRangeUTC(to).end;
    const db = getDb();
    const shop = getShopSettingsFromDb(db);

    const sales = db.prepare(`
      SELECT s.*,
        COALESCE(s.customer_name_snapshot, c.name) as customer_name,
        COALESCE(s.customer_tax_id_snapshot, c.matricule_fiscal) as customer_tax_id,
        COALESCE(s.customer_address_snapshot, c.address) as customer_address
      FROM sales s
      LEFT JOIN customers c ON s.customer_id = c.id
      WHERE s.date >= ? AND s.date < ?
      ORDER BY s.date ASC, s.created_at ASC
    `).all(start, end) as any[];

    const saleDocuments = sales.map(sale => {
      const refunds = db.prepare('SELECT * FROM refunds WHERE sale_id = ? ORDER BY date ASC').all(sale.id) as any[];
      const creditNotes = db.prepare('SELECT * FROM credit_notes WHERE sale_id = ? ORDER BY date ASC').all(sale.id) as any[];
      const deliveryNote = db.prepare('SELECT * FROM delivery_notes WHERE sale_id = ?').get(sale.id) as any;
      return {
        ...sale,
        tax_breakdown: parseJson(sale.tax_breakdown_json),
        items: db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY rowid ASC').all(sale.id)
          .map((item: any) => ({ ...item, tax_breakdown: parseJson(item.tax_breakdown_json) })),
        refunds: refunds.map(refund => ({ ...refund, tax_breakdown: parseJson(refund.tax_breakdown_json) })),
        credit_notes: creditNotes.map(note => ({ ...note, tax_breakdown: parseJson(note.tax_breakdown_json) })),
        delivery_note: deliveryNote || null
      };
    });

    const purchases = db.prepare(`
      SELECT p.*, s.name as supplier_name, s.matricule_fiscal as supplier_tax_id,
        s.address as supplier_address
      FROM purchases p
      JOIN suppliers s ON p.supplier_id = s.id
      WHERE p.date >= ? AND p.date < ?
      ORDER BY p.date ASC, p.created_at ASC
    `).all(start, end) as any[];

    const purchaseDocuments = purchases.map(purchase => ({
      ...purchase,
      tax_breakdown: parseJson(purchase.tax_breakdown_json),
      items: db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY rowid ASC').all(purchase.id)
        .map((item: any) => ({ ...item, tax_breakdown: parseJson(item.tax_breakdown_json) })),
      returns: (db.prepare('SELECT * FROM purchase_returns WHERE purchase_id = ? ORDER BY date ASC').all(purchase.id) as any[])
        .map(note => ({
          ...note,
          tax_breakdown: parseJson(note.tax_breakdown_json),
          items: db.prepare('SELECT * FROM purchase_return_items WHERE return_id = ? ORDER BY rowid ASC').all(note.id)
            .map((item: any) => ({ ...item, tax_breakdown: parseJson(item.tax_breakdown_json) }))
        }))
    }));

    // Deferred invoices are legal documents in their own right and share the
    // FAC sequence with immediate invoices. Include items and sources so the
    // accountant can reproduce the pending-invoice trail.
    const fiscalInvoices = db.prepare(`
      SELECT * FROM fiscal_invoices
      WHERE date >= ? AND date < ?
      ORDER BY date ASC, created_at ASC
    `).all(start, end) as any[];
    const fiscalInvoiceDocuments = fiscalInvoices.map(invoice => ({
      ...invoice,
      items: db.prepare('SELECT * FROM fiscal_invoice_items WHERE invoice_id = ? ORDER BY rowid ASC').all(invoice.id)
        .map((item: any) => ({ ...item, tax_breakdown: parseJson(item.tax_breakdown_json) })),
      sources: db.prepare('SELECT * FROM fiscal_invoice_sources WHERE invoice_id = ? ORDER BY rowid ASC').all(invoice.id),
      credit_notes: (db.prepare('SELECT * FROM credit_notes WHERE fiscal_invoice_id = ? ORDER BY date ASC').all(invoice.id) as any[])
        .map(note => ({ ...note, tax_breakdown: parseJson(note.tax_breakdown_json) }))
    }));

    const withholding = db.prepare(`
      SELECT * FROM withholding_certificates
      WHERE operation_date >= ? AND operation_date < ?
      ORDER BY operation_date ASC, certificate_number ASC
    `).all(start, end) as any[];
    const tejDeclarations = db.prepare(`
      SELECT * FROM tej_declarations
      WHERE generated_at >= ? AND generated_at < ?
      ORDER BY generated_at ASC
    `).all(start, end) as any[];

    const fiscalPeriodKeys = monthKeysBetween(from.slice(0, 7), to.slice(0, 7));
    const fiscalPeriods = fiscalPeriodKeys.length > 0
      ? db.prepare(`
          SELECT * FROM fiscal_periods
          WHERE period_key >= ? AND period_key <= ?
          ORDER BY period_key ASC
        `).all(fiscalPeriodKeys[0], fiscalPeriodKeys[fiscalPeriodKeys.length - 1])
      : [];

    const auditEntries = db.prepare(`
      SELECT * FROM audit_log
      WHERE at >= ? AND at < ?
      ORDER BY rowid ASC
    `).all(start, end) as any[];
    const auditHead = db.prepare('SELECT entry_hash FROM audit_log ORDER BY rowid DESC LIMIT 1').get() as
      | { entry_hash?: string }
      | undefined;

    const data = {
      shop,
      period: { from, to },
      sales: saleDocuments,
      purchases: purchaseDocuments,
      fiscal_invoices: fiscalInvoiceDocuments,
      withholding_certificates: withholding,
      tej_declarations: tejDeclarations,
      fiscal_periods: fiscalPeriods,
      audit_entries: auditEntries
    };

    const payloadSha256 = crypto.createHash('sha256')
      .update(JSON.stringify(data), 'utf8')
      .digest('hex');
    const manifest = {
      format: LEGAL_ARCHIVE_FORMAT,
      version: 1,
      generated_at: new Date().toISOString(),
      period: { from, to },
      counts: {
        sales: saleDocuments.length,
        purchases: purchaseDocuments.length,
        fiscal_invoices: fiscalInvoiceDocuments.length,
        withholding_certificates: withholding.length,
        tej_declarations: tejDeclarations.length,
        audit_entries: auditEntries.length
      },
      retention: {
        years: shop.document_retention_years || null,
        note: shop.document_retention_note || null
      },
      audit_head: auditHead?.entry_hash || null,
      payload_sha256: payloadSha256
    };

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="archive-legale-${from.replace(/-/g, '')}-${to.replace(/-/g, '')}.json"`
    );
    res.json({ manifest, data });
  } catch (err: any) {
    console.error('Error generating legal archive:', err);
    res.status(500).json({ error: 'Erreur lors de la génération de l’archive légale.' });
  }
});
