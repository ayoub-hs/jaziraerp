import { Router, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { tunisDayRangeUTC, normalizeFilterDay, businessDateISO } from '../utils/businessDate.js';
import { requireAdmin, requireManager } from '../middleware/adminGuard.js';

export const reportsRouter = Router();

// Late offline replays: a completed offline sale or register close accepted
// into a month that was locked while the device was offline. Admin-only so the
// owner/accountant can review the exception instead of discovering it in a
// silent retry queue.
reportsRouter.get('/late-offline', requireAdmin, (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const sales = db.prepare(`
      SELECT id, receipt_number, date, total_ttc, cashier_name, synced_from_client_id,
             customer_name_snapshot, created_at
      FROM sales
      WHERE late_offline = 1
      ORDER BY date DESC
      LIMIT 500
    `).all();
    const registerCloses = db.prepare(`
      SELECT id, session_number, counter_name, opened_at, closed_at,
             counted_cash, expected_cash, difference, notes
      FROM register_sessions
      WHERE late_close = 1
      ORDER BY closed_at DESC
      LIMIT 500
    `).all();
    res.json({ sales, register_closes: registerCloses, count: sales.length + registerCloses.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors du rapport des synchronisations tardives.' });
  }
});

// ==========================================
// Dashboard day summary (T9)
// ==========================================

// One server-side aggregate for the back-office dashboard: same netting
// logic as sales-by-customer (sales in the business day, all of their
// refunds joined by sale), with no row cap. Manager/admin only, like the
// other reports — a cashier must never derive open-session cash totals.
reportsRouter.get('/dashboard-summary', requireManager, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const day = normalizeFilterDay(String(req.query.date || businessDateISO()));
    if (!day) {
      return res.status(400).json({ error: 'Date invalide. Format attendu : AAAA-MM-JJ.' });
    }
    const range = tunisDayRangeUTC(day);
    const row: any = db.prepare(`
      SELECT
        COUNT(s.id) AS sale_count,
        ROUND(COALESCE(SUM(s.total_ttc), 0), 3) AS gross_ttc,
        ROUND(COALESCE(SUM(r.total_refunded), 0), 3) AS refunded_ttc,
        ROUND(COALESCE(SUM(s.cash_paid - s.cash_rounding_amount), 0), 3) AS gross_cash,
        ROUND(COALESCE(SUM(r.cash_refunded), 0), 3) AS cash_refunded,
        ROUND(COALESCE(SUM(s.card_paid), 0), 3) AS card_paid,
        ROUND(COALESCE(SUM(s.wallet_paid), 0), 3) AS gross_wallet,
        ROUND(COALESCE(SUM(r.wallet_refunded), 0), 3) AS wallet_refunded,
        ROUND(COALESCE(SUM(s.credit_amount), 0), 3) AS gross_credit,
        ROUND(COALESCE(SUM(r.credit_reduced), 0), 3) AS credit_reduced,
        ROUND(COALESCE(SUM(s.check_paid), 0), 3) AS check_paid,
        ROUND(COALESCE(SUM(s.traite_paid), 0), 3) AS traite_paid,
        ROUND(COALESCE(SUM(s.transfer_paid), 0), 3) AS transfer_paid
      FROM sales s
      LEFT JOIN (
        SELECT sale_id,
          SUM(total_refunded) AS total_refunded,
          SUM(cash_refunded) AS cash_refunded,
          SUM(wallet_refunded) AS wallet_refunded,
          SUM(credit_reduced) AS credit_reduced
        FROM refunds
        GROUP BY sale_id
      ) r ON s.id = r.sale_id
      WHERE s.status IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'FULLY_REFUNDED')
        AND s.date >= ? AND s.date < ?
    `).get(range.start, range.end);

    res.json({
      date: day,
      sales_count: Number(row?.sale_count || 0),
      total_ttc: round3(Number(row?.gross_ttc || 0) - Number(row?.refunded_ttc || 0)),
      total_gross_ttc: round3(Number(row?.gross_ttc || 0)),
      total_refunded: round3(Number(row?.refunded_ttc || 0)),
      cash_paid: round3(Number(row?.gross_cash || 0) - Number(row?.cash_refunded || 0)),
      card_paid: round3(Number(row?.card_paid || 0)),
      wallet_paid: round3(Number(row?.gross_wallet || 0) - Number(row?.wallet_refunded || 0)),
      credit_amount: round3(Number(row?.gross_credit || 0) - Number(row?.credit_reduced || 0)),
      check_paid: round3(Number(row?.check_paid || 0)),
      traite_paid: round3(Number(row?.traite_paid || 0)),
      transfer_paid: round3(Number(row?.transfer_paid || 0))
    });
  } catch (err: any) {
    console.error('Error generating dashboard summary:', err);
    res.status(500).json({ error: 'Erreur interne lors du résumé du tableau de bord', details: err?.message || String(err) });
  }
});

// ==========================================
// Fiscal origin reports (stock facturé / stock libre)
// ==========================================

reportsRouter.get('/stock-origin', requireAdmin, (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const rows = db.prepare(`
      SELECT
        s.id AS sku_id, s.code, s.name, p.name AS product_name, s.variant_label,
        COALESCE(total.qty, 0) AS stock_quantity,
        COALESCE(total.value, 0) AS stock_value,
        COALESCE(inv.qty, 0) AS stock_invoice_quantity,
        COALESCE(inv.value, 0) AS stock_invoice_value,
        COALESCE(lib.qty, 0) AS stock_libre_quantity,
        COALESCE(lib.value, 0) AS stock_libre_value
      FROM skus s
      JOIN products p ON p.id = s.product_id
      LEFT JOIN (
        SELECT sku_id, ROUND(SUM(qty), 3) AS qty, ROUND(SUM(value), 3) AS value
        FROM stock_levels GROUP BY sku_id
      ) total ON total.sku_id = s.id
      LEFT JOIN (
        SELECT sku_id, ROUND(SUM(qty), 3) AS qty, ROUND(SUM(value), 3) AS value
        FROM stock_origin_levels WHERE origin = 'INVOICE' GROUP BY sku_id
      ) inv ON inv.sku_id = s.id
      LEFT JOIN (
        SELECT sku_id, ROUND(SUM(qty), 3) AS qty, ROUND(SUM(value), 3) AS value
        FROM stock_origin_levels WHERE origin = 'NO_INVOICE' GROUP BY sku_id
      ) lib ON lib.sku_id = s.id
      WHERE s.track_stock = 1
      ORDER BY p.name ASC, s.variant_label ASC
    `).all() as any[];
    const totals = rows.reduce((acc, row) => ({
      quantity: round3(acc.quantity + (Number(row.stock_quantity) || 0)),
      value: round3(acc.value + (Number(row.stock_value) || 0)),
      invoice_quantity: round3(acc.invoice_quantity + (Number(row.stock_invoice_quantity) || 0)),
      invoice_value: round3(acc.invoice_value + (Number(row.stock_invoice_value) || 0)),
      libre_quantity: round3(acc.libre_quantity + (Number(row.stock_libre_quantity) || 0)),
      libre_value: round3(acc.libre_value + (Number(row.stock_libre_value) || 0))
    }), { quantity: 0, value: 0, invoice_quantity: 0, invoice_value: 0, libre_quantity: 0, libre_value: 0 });
    res.json({ rows, totals });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur du rapport stock facturé/libre.' });
  }
});

reportsRouter.get('/purchases-origin', requireAdmin, (req: Request, res: Response) => {
  try {
    const from = req.query.from ? normalizeFilterDay(req.query.from) : null;
    const to = req.query.to ? normalizeFilterDay(req.query.to) : null;
    if (!from || !to) {
      res.status(400).json({ error: 'Paramètres from et to requis (AAAA-MM-JJ).' });
      return;
    }
    const db = getDb();
    const start = tunisDayRangeUTC(from).start;
    const end = tunisDayRangeUTC(to).end;
    const rows = db.prepare(`
      SELECT p.has_invoice,
        COUNT(*) AS purchase_count,
        ROUND(SUM(p.subtotal_ht), 3) AS subtotal_ht,
        ROUND(SUM(p.tax_amount), 3) AS tax_amount,
        ROUND(SUM(p.total_amount), 3) AS total_amount
      FROM purchases p
      WHERE p.date >= ? AND p.date < ?
      GROUP BY p.has_invoice
    `).all(start, end) as any[];
    const returns = db.prepare(`
      SELECT pr.is_fiscal,
        COUNT(*) AS return_count,
        ROUND(SUM(pr.subtotal_ht), 3) AS subtotal_ht,
        ROUND(SUM(pr.tax_amount), 3) AS tax_amount,
        ROUND(SUM(pr.total_ttc), 3) AS total_amount
      FROM purchase_returns pr
      WHERE pr.date >= ? AND pr.date < ?
      GROUP BY pr.is_fiscal
    `).all(start, end) as any[];
    res.json({
      with_invoice: rows.find(row => Number(row.has_invoice) === 1) || { has_invoice: 1, purchase_count: 0, subtotal_ht: 0, tax_amount: 0, total_amount: 0 },
      without_invoice: rows.find(row => Number(row.has_invoice) === 0) || { has_invoice: 0, purchase_count: 0, subtotal_ht: 0, tax_amount: 0, total_amount: 0 },
      returns: {
        fiscal: returns.find(row => Number(row.is_fiscal) === 1) || { is_fiscal: 1, return_count: 0, subtotal_ht: 0, tax_amount: 0, total_amount: 0 },
        internal: returns.find(row => Number(row.is_fiscal) === 0) || { is_fiscal: 0, return_count: 0, subtotal_ht: 0, tax_amount: 0, total_amount: 0 }
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur du rapport achats avec/sans facture.' });
  }
});

reportsRouter.get('/sales-origin', requireAdmin, (req: Request, res: Response) => {
  try {
    const from = req.query.from ? normalizeFilterDay(req.query.from) : null;
    const to = req.query.to ? normalizeFilterDay(req.query.to) : null;
    if (!from || !to) {
      res.status(400).json({ error: 'Paramètres from et to requis (AAAA-MM-JJ).' });
      return;
    }
    const db = getDb();
    const start = tunisDayRangeUTC(from).start;
    const end = tunisDayRangeUTC(to).end;
    const rows = db.prepare(`
      SELECT s.id, s.receipt_number, s.date, s.document_type, s.total_ttc,
        s.subtotal_ht, s.tva_amount, s.fodec_amount
      FROM sales s
      WHERE s.date >= ? AND s.date < ?
        AND COALESCE(s.invoice_status, 'NONE') != 'CANCELLED'
      ORDER BY s.date ASC
    `).all(start, end) as any[];
    const items = db.prepare(`
      SELECT si.sale_id, si.quantity, si.invoice_qty, si.libre_qty,
        si.net_total, si.tva_amount, si.fodec_amount
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE s.date >= ? AND s.date < ?
        AND COALESCE(s.invoice_status, 'NONE') != 'CANCELLED'
    `).all(start, end) as any[];
    const bySale = new Map<string, { invoice_ttc: number; libre_ttc: number; invoice_qty: number; libre_qty: number }>();
    for (const item of items) {
      const totalQty = Number(item.quantity) || 0;
      const ratio = totalQty > 0 ? (Number(item.invoice_qty) || 0) / totalQty : 0;
      const entry = bySale.get(item.sale_id) || { invoice_ttc: 0, libre_ttc: 0, invoice_qty: 0, libre_qty: 0 };
      entry.invoice_ttc = round3(entry.invoice_ttc + (Number(item.net_total) || 0) * ratio);
      entry.libre_ttc = round3(entry.libre_ttc + (Number(item.net_total) || 0) * (1 - ratio));
      entry.invoice_qty = round3(entry.invoice_qty + (Number(item.invoice_qty) || 0));
      entry.libre_qty = round3(entry.libre_qty + (Number(item.libre_qty) || 0));
      bySale.set(item.sale_id, entry);
    }
    const facture = rows.filter(row => row.document_type === 'FACTURE');
    const comptoir = rows.filter(row => row.document_type !== 'FACTURE');
    const sum = (list: any[], key: string) => round3(list.reduce((total, row) => total + (Number(row[key]) || 0), 0));
    const comptoirInvoiceTtc = round3(comptoir.reduce((total, row) => total + (bySale.get(row.id)?.invoice_ttc || 0), 0));
    const comptoirLibreTtc = round3(comptoir.reduce((total, row) => total + (bySale.get(row.id)?.libre_ttc || 0), 0));
    res.json({
      ventes_facturees: {
        count: facture.length,
        subtotal_ht: sum(facture, 'subtotal_ht'),
        tva_amount: sum(facture, 'tva_amount'),
        fodec_amount: sum(facture, 'fodec_amount'),
        total_ttc: sum(facture, 'total_ttc')
      },
      ventes_comptoir: {
        count: comptoir.length,
        total_ttc: sum(comptoir, 'total_ttc'),
        a_facturer_ttc: comptoirInvoiceTtc,
        hors_facturation_ttc: comptoirLibreTtc,
        stock_facture_qty: round3(comptoir.reduce((total, row) => total + (bySale.get(row.id)?.invoice_qty || 0), 0)),
        stock_libre_qty: round3(comptoir.reduce((total, row) => total + (bySale.get(row.id)?.libre_qty || 0), 0))
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur du rapport ventes facturées/comptoir.' });
  }
});

reportsRouter.get('/pending-invoices', requireAdmin, (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const rows = db.prepare(`
      SELECT si.id AS sale_item_id, si.sale_id, s.receipt_number, s.date AS sale_date,
        s.customer_id, COALESCE(s.customer_name_snapshot, c.name) AS customer_name,
        si.sku_id, si.product_name_snapshot, si.size_label_snapshot, si.quantity,
        si.invoice_qty, si.invoiced_qty,
        MAX(0, ROUND(si.invoice_qty - si.invoiced_qty -
          MAX(0, si.invoice_qty_returned - si.invoiced_qty_returned), 3)) AS remaining_qty,
        si.unit_price, si.net_total, si.fodec_amount, si.tva_amount,
        si.invoice_qty_base
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.document_type = 'TICKET'
        AND COALESCE(s.invoice_status, 'NONE') != 'CANCELLED'
        AND si.invoice_qty - si.invoiced_qty -
          MAX(0, si.invoice_qty_returned - si.invoiced_qty_returned) > 0.0005
      ORDER BY s.date ASC, s.receipt_number ASC
    `).all() as any[];
    const nowMs = Date.now();
    const enriched = rows.map(row => {
      const ratio = Number(row.quantity) > 0 ? Number(row.remaining_qty) / Number(row.quantity) : 0;
      const ttc = round3((Number(row.net_total) || 0) * ratio);
      const fodec = round3((Number(row.fodec_amount) || 0) * ratio);
      const tva = round3((Number(row.tva_amount) || 0) * ratio);
      const ht = round3(Math.max(0, ttc - fodec - tva));
      const ageDays = Math.max(0, Math.floor((nowMs - new Date(row.sale_date).getTime()) / 86400000));
      return {
        ...row,
        remaining_qty_base: round3((Number(row.invoice_qty_base) || 0) * (Number(row.invoice_qty) > 0
          ? Number(row.remaining_qty) / Number(row.invoice_qty)
          : 0)),
        remaining_ht: ht,
        remaining_fodec: fodec,
        remaining_tva: tva,
        remaining_ttc: ttc,
        age_days: ageDays
      };
    });
    const totals = enriched.reduce((acc, row) => ({
      remaining_qty: round3(acc.remaining_qty + (Number(row.remaining_qty) || 0)),
      remaining_ht: round3(acc.remaining_ht + row.remaining_ht),
      remaining_fodec: round3(acc.remaining_fodec + row.remaining_fodec),
      remaining_tva: round3(acc.remaining_tva + row.remaining_tva),
      remaining_ttc: round3(acc.remaining_ttc + row.remaining_ttc)
    }), { remaining_qty: 0, remaining_ht: 0, remaining_fodec: 0, remaining_tva: 0, remaining_ttc: 0 });
    res.json({ rows: enriched, totals });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur du rapport à facturer.' });
  }
});

reportsRouter.get('/origin-margin', requireAdmin, (req: Request, res: Response) => {
  try {
    const from = req.query.from ? normalizeFilterDay(req.query.from) : null;
    const to = req.query.to ? normalizeFilterDay(req.query.to) : null;
    if (!from || !to) {
      res.status(400).json({ error: 'Paramètres from et to requis (AAAA-MM-JJ).' });
      return;
    }
    const db = getDb();
    const start = tunisDayRangeUTC(from).start;
    const end = tunisDayRangeUTC(to).end;
    const items = db.prepare(`
      SELECT si.invoice_qty, si.libre_qty, si.quantity, si.net_total
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.date >= ? AND s.date < ? AND s.document_type = 'TICKET'
    `).all(start, end) as any[];
    let invoiceRevenue = 0;
    let libreRevenue = 0;
    for (const item of items) {
      const totalQty = Number(item.quantity) || 0;
      const ratio = totalQty > 0 ? (Number(item.invoice_qty) || 0) / totalQty : 0;
      invoiceRevenue = round3(invoiceRevenue + (Number(item.net_total) || 0) * ratio);
      libreRevenue = round3(libreRevenue + (Number(item.net_total) || 0) * (1 - ratio));
    }
    const costs = db.prepare(`
      SELECT stock_origin, ROUND(-SUM(total_cost), 3) AS cost
      FROM stock_moves
      WHERE move_type = 'SALE' AND created_at >= ? AND created_at < ?
      GROUP BY stock_origin
    `).all(start, end) as any[];
    const invoiceCost = round3(Number(costs.find(row => row.stock_origin === 'INVOICE')?.cost) || 0);
    const libreCost = round3(Number(costs.find(row => row.stock_origin === 'NO_INVOICE')?.cost) || 0);
    res.json({
      stock_facture: {
        revenue_ttc: invoiceRevenue,
        cost: invoiceCost,
        margin: round3(invoiceRevenue - invoiceCost)
      },
      stock_libre: {
        revenue_ttc: libreRevenue,
        cost: libreCost,
        margin: round3(libreRevenue - libreCost)
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur du rapport de marge par origine.' });
  }
});

// ==========================================
// 1. Sales by Period & Customer
// ==========================================
reportsRouter.get('/sales-by-customer', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { start_date, end_date, customer_id } = req.query;

    let whereClause = "WHERE s.status IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'FULLY_REFUNDED')";
    const params: any[] = [];

    if (start_date) {
      const normStart = normalizeFilterDay(start_date);
      if (!normStart) {
        return res.status(400).json({ error: "Date de début invalide. Format attendu: JJ/MM/AAAA ou AAAA-MM-JJ" });
      }
      whereClause += " AND s.date >= ?";
      params.push(tunisDayRangeUTC(normStart).start);
    }
    if (end_date) {
      const normEnd = normalizeFilterDay(end_date);
      if (!normEnd) {
        return res.status(400).json({ error: "Date de fin invalide. Format attendu: JJ/MM/AAAA ou AAAA-MM-JJ" });
      }
      whereClause += " AND s.date < ?";
      params.push(tunisDayRangeUTC(normEnd).end);
    }
    if (customer_id) {
      if (customer_id === 'WALK_IN' || customer_id === 'walk-in') {
        whereClause += " AND s.customer_id IS NULL";
      } else {
        whereClause += " AND s.customer_id = ?";
        params.push(String(customer_id));
      }
    }

    const query = `
      SELECT 
        COALESCE(s.customer_id, 'WALK_IN') as customer_id,
        COALESCE(c.name, 'Walk-in Customer') as customer_name,
        c.phone as customer_phone,
        COUNT(s.id) as sale_count,
        ROUND(SUM(s.subtotal_ht), 3) as gross_ht,
        ROUND(SUM(COALESCE(r.refunded_ht, 0)), 3) as refunded_ht,
        ROUND(SUM(s.subtotal_ht) - SUM(COALESCE(r.refunded_ht, 0)), 3) as net_ht,
        ROUND(SUM(s.subtotal_ht) - SUM(COALESCE(r.refunded_ht, 0)), 3) as total_ht,
        ROUND(SUM(s.tva_amount), 3) as gross_tva,
        ROUND(SUM(COALESCE(r.refunded_tva, 0)), 3) as refunded_tva,
        ROUND(SUM(s.tva_amount) - SUM(COALESCE(r.refunded_tva, 0)), 3) as net_tva,
        ROUND(SUM(s.tva_amount) - SUM(COALESCE(r.refunded_tva, 0)), 3) as total_tva,
        ROUND(SUM(s.total_ttc), 3) as gross_ttc,
        ROUND(SUM(COALESCE(r.total_refunded, 0)), 3) as refunded_amount,
        ROUND(SUM(s.total_ttc) - SUM(COALESCE(r.total_refunded, 0)), 3) as net_ttc,
        ROUND(SUM(s.total_ttc) - SUM(COALESCE(r.total_refunded, 0)), 3) as total_ttc,
        ROUND(SUM(s.cash_paid - s.cash_rounding_amount), 3) as gross_cash,
        ROUND(SUM(COALESCE(r.cash_refunded, 0)), 3) as cash_refunded,
        ROUND(SUM(s.cash_paid - s.cash_rounding_amount) - SUM(COALESCE(r.cash_refunded, 0)), 3) as cash_paid,
        ROUND(SUM(s.wallet_paid), 3) as gross_wallet,
        ROUND(SUM(COALESCE(r.wallet_refunded, 0)), 3) as wallet_refunded,
        ROUND(SUM(s.wallet_paid) - SUM(COALESCE(r.wallet_refunded, 0)), 3) as wallet_paid,
        ROUND(SUM(s.credit_amount), 3) as gross_credit,
        ROUND(SUM(COALESCE(r.credit_reduced, 0)), 3) as credit_reduced,
        ROUND(SUM(s.credit_amount) - SUM(COALESCE(r.credit_reduced, 0)), 3) as credit_amount
      FROM sales s
      LEFT JOIN (
        SELECT 
          sale_id,
          SUM(total_refunded) as total_refunded,
          SUM(refunded_ht) as refunded_ht,
          SUM(refunded_tva) as refunded_tva,
          SUM(cash_refunded) as cash_refunded,
          SUM(wallet_refunded) as wallet_refunded,
          SUM(credit_reduced) as credit_reduced
        FROM refunds
        GROUP BY sale_id
      ) r ON s.id = r.sale_id
      LEFT JOIN customers c ON s.customer_id = c.id
      ${whereClause}
      GROUP BY COALESCE(s.customer_id, 'WALK_IN')
      ORDER BY net_ttc DESC
    `;

    const rows: any[] = db.prepare(query).all(...params);

    // Summary totals
    let grandGrossHt = 0;
    let grandRefundedHt = 0;
    let grandNetHt = 0;
    let grandGrossTva = 0;
    let grandRefundedTva = 0;
    let grandNetTva = 0;
    let grandGrossTtc = 0;
    let grandRefunded = 0;
    let grandNetTtc = 0;
    let grandCash = 0;
    let grandWallet = 0;
    let grandCredit = 0;
    let grandCount = 0;

    for (const r of rows) {
      grandGrossHt += r.gross_ht || 0;
      grandRefundedHt += r.refunded_ht || 0;
      grandNetHt += r.net_ht || 0;
      grandGrossTva += r.gross_tva || 0;
      grandRefundedTva += r.refunded_tva || 0;
      grandNetTva += r.net_tva || 0;
      grandGrossTtc += r.gross_ttc || 0;
      grandRefunded += r.refunded_amount || 0;
      grandNetTtc += r.net_ttc || 0;
      grandCash += r.cash_paid || 0;
      grandWallet += r.wallet_paid || 0;
      grandCredit += r.credit_amount || 0;
      grandCount += r.sale_count || 0;
    }

    res.json({
      start_date: start_date || null,
      end_date: end_date || null,
      customer_sales: rows,
      summary: {
        total_sales_count: grandCount,
        total_gross_ht: round3(grandGrossHt),
        total_refunded_ht: round3(grandRefundedHt),
        total_net_ht: round3(grandNetHt),
        total_ht: round3(grandNetHt),
        total_gross_tva: round3(grandGrossTva),
        total_refunded_tva: round3(grandRefundedTva),
        total_net_tva: round3(grandNetTva),
        total_tva: round3(grandNetTva),
        total_gross_ttc: round3(grandGrossTtc),
        total_refunded: round3(grandRefunded),
        total_net_ttc: round3(grandNetTtc),
        total_ttc: round3(grandNetTtc),
        total_cash: round3(grandCash),
        total_wallet: round3(grandWallet),
        total_credit: round3(grandCredit)
      }
    });
  } catch (err: any) {
    console.error('Error generating sales-by-customer report:', err);
    res.status(500).json({ error: 'Erreur interne lors de la génération du rapport', details: err?.message || String(err) });
  }
});

// ==========================================
// 2. Sales by Register & Period
// ==========================================
reportsRouter.get('/sales-by-register', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { start_date, end_date, counter_name } = req.query;

    let whereClause = "WHERE s.status IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'FULLY_REFUNDED')";
    const params: any[] = [];

    if (start_date) {
      const normStart = normalizeFilterDay(start_date);
      if (!normStart) {
        return res.status(400).json({ error: "Date de début invalide. Format attendu: JJ/MM/AAAA ou AAAA-MM-JJ" });
      }
      whereClause += " AND s.date >= ?";
      params.push(tunisDayRangeUTC(normStart).start);
    }
    if (end_date) {
      const normEnd = normalizeFilterDay(end_date);
      if (!normEnd) {
        return res.status(400).json({ error: "Date de fin invalide. Format attendu: JJ/MM/AAAA ou AAAA-MM-JJ" });
      }
      whereClause += " AND s.date < ?";
      params.push(tunisDayRangeUTC(normEnd).end);
    }
    if (counter_name) {
      whereClause += " AND LOWER(COALESCE(rs.counter_name, 'Unassigned')) = LOWER(?)";
      params.push(String(counter_name));
    }

    const query = `
      SELECT 
        COALESCE(rs.counter_name, 'Countertop') as counter_name,
        COUNT(DISTINCT s.session_id) as session_count,
        COUNT(s.id) as sale_count,
        ROUND(SUM(s.subtotal_ht), 3) as gross_ht,
        ROUND(SUM(COALESCE(r.refunded_ht, 0)), 3) as refunded_ht,
        ROUND(SUM(s.subtotal_ht) - SUM(COALESCE(r.refunded_ht, 0)), 3) as net_ht,
        ROUND(SUM(s.subtotal_ht) - SUM(COALESCE(r.refunded_ht, 0)), 3) as total_ht,
        ROUND(SUM(s.tva_amount), 3) as gross_tva,
        ROUND(SUM(COALESCE(r.refunded_tva, 0)), 3) as refunded_tva,
        ROUND(SUM(s.tva_amount) - SUM(COALESCE(r.refunded_tva, 0)), 3) as net_tva,
        ROUND(SUM(s.tva_amount) - SUM(COALESCE(r.refunded_tva, 0)), 3) as total_tva,
        ROUND(SUM(s.total_ttc), 3) as gross_ttc,
        ROUND(SUM(COALESCE(r.total_refunded, 0)), 3) as refunded_amount,
        ROUND(SUM(s.total_ttc) - SUM(COALESCE(r.total_refunded, 0)), 3) as net_ttc,
        ROUND(SUM(s.total_ttc) - SUM(COALESCE(r.total_refunded, 0)), 3) as total_ttc,
        ROUND(SUM(s.cash_paid - s.cash_rounding_amount), 3) as gross_cash,
        ROUND(SUM(COALESCE(r.cash_refunded, 0)), 3) as cash_refunded,
        ROUND(SUM(s.cash_paid - s.cash_rounding_amount) - SUM(COALESCE(r.cash_refunded, 0)), 3) as cash_paid,
        ROUND(SUM(s.wallet_paid), 3) as gross_wallet,
        ROUND(SUM(COALESCE(r.wallet_refunded, 0)), 3) as wallet_refunded,
        ROUND(SUM(s.wallet_paid) - SUM(COALESCE(r.wallet_refunded, 0)), 3) as wallet_paid,
        ROUND(SUM(s.credit_amount), 3) as gross_credit,
        ROUND(SUM(COALESCE(r.credit_reduced, 0)), 3) as credit_reduced,
        ROUND(SUM(s.credit_amount) - SUM(COALESCE(r.credit_reduced, 0)), 3) as credit_amount
      FROM sales s
      LEFT JOIN (
        SELECT 
          sale_id,
          SUM(total_refunded) as total_refunded,
          SUM(refunded_ht) as refunded_ht,
          SUM(refunded_tva) as refunded_tva,
          SUM(cash_refunded) as cash_refunded,
          SUM(wallet_refunded) as wallet_refunded,
          SUM(credit_reduced) as credit_reduced
        FROM refunds
        GROUP BY sale_id
      ) r ON s.id = r.sale_id
      LEFT JOIN register_sessions rs ON s.session_id = rs.id
      ${whereClause}
      GROUP BY COALESCE(rs.counter_name, 'Countertop')
      ORDER BY net_ttc DESC
    `;

    const rows: any[] = db.prepare(query).all(...params);

    // Price overrides are a deliberate POS feature, so they are reported rather
    // than blocked: how many lines sold away from catalog price, and by how much.
    const overrideRow: any = db.prepare(`
      SELECT COUNT(*) as override_count,
             ROUND(COALESCE(SUM((si.catalog_unit_price - si.unit_price) * si.quantity), 0), 3) as override_delta
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      LEFT JOIN register_sessions rs ON s.session_id = rs.id
      ${whereClause}
        AND si.overridden = 1
    `).get(...params);

    let grandGrossHt = 0;
    let grandRefundedHt = 0;
    let grandNetHt = 0;
    let grandGrossTva = 0;
    let grandRefundedTva = 0;
    let grandNetTva = 0;
    let grandGrossTtc = 0;
    let grandRefunded = 0;
    let grandNetTtc = 0;
    let grandCash = 0;
    let grandWallet = 0;
    let grandCredit = 0;
    let grandCount = 0;

    for (const r of rows) {
      grandGrossHt += r.gross_ht || 0;
      grandRefundedHt += r.refunded_ht || 0;
      grandNetHt += r.net_ht || 0;
      grandGrossTva += r.gross_tva || 0;
      grandRefundedTva += r.refunded_tva || 0;
      grandNetTva += r.net_tva || 0;
      grandGrossTtc += r.gross_ttc || 0;
      grandRefunded += r.refunded_amount || 0;
      grandNetTtc += r.net_ttc || 0;
      grandCash += r.cash_paid || 0;
      grandWallet += r.wallet_paid || 0;
      grandCredit += r.credit_amount || 0;
      grandCount += r.sale_count || 0;
    }

    res.json({
      start_date: start_date || null,
      end_date: end_date || null,
      register_sales: rows,
      summary: {
        total_sales_count: grandCount,
        total_gross_ht: round3(grandGrossHt),
        total_refunded_ht: round3(grandRefundedHt),
        total_net_ht: round3(grandNetHt),
        total_ht: round3(grandNetHt),
        total_gross_tva: round3(grandGrossTva),
        total_refunded_tva: round3(grandRefundedTva),
        total_net_tva: round3(grandNetTva),
        total_tva: round3(grandNetTva),
        total_gross_ttc: round3(grandGrossTtc),
        total_refunded: round3(grandRefunded),
        total_net_ttc: round3(grandNetTtc),
        total_ttc: round3(grandNetTtc),
        total_cash: round3(grandCash),
        total_wallet: round3(grandWallet),
        total_credit: round3(grandCredit),
        price_override_count: Number(overrideRow?.override_count) || 0,
        price_override_delta: round3(Number(overrideRow?.override_delta) || 0)
      }
    });
  } catch (err: any) {
    console.error('Error generating sales-by-register report:', err);
    res.status(500).json({ error: 'Erreur interne lors de la génération du rapport', details: err?.message || String(err) });
  }
});

// ==========================================
// 3. Customer Debt Payments by Period
// ==========================================
reportsRouter.get('/customer-debt-payments', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { start_date, end_date, customer_id } = req.query;

    let whereClause = "WHERE 1=1";
    const params: any[] = [];

    if (start_date) {
      const normStart = normalizeFilterDay(start_date);
      if (!normStart) {
        return res.status(400).json({ error: "Date de début invalide. Format attendu: JJ/MM/AAAA ou AAAA-MM-JJ" });
      }
      whereClause += " AND cp.date >= ?";
      params.push(tunisDayRangeUTC(normStart).start);
    }
    if (end_date) {
      const normEnd = normalizeFilterDay(end_date);
      if (!normEnd) {
        return res.status(400).json({ error: "Date de fin invalide. Format attendu: JJ/MM/AAAA ou AAAA-MM-JJ" });
      }
      whereClause += " AND cp.date < ?";
      params.push(tunisDayRangeUTC(normEnd).end);
    }
    if (customer_id) {
      whereClause += " AND cp.customer_id = ?";
      params.push(String(customer_id));
    }

    // 1. Detailed payments log
    const paymentsQuery = `
      SELECT 
        cp.id,
        cp.date,
        ROUND(cp.amount, 3) as amount,
        cp.payment_method,
        cp.notes,
        COALESCE(c.id, cp.customer_id) as customer_id,
        COALESCE(c.name, 'Client Inconnu') as customer_name,
        c.phone as customer_phone
      FROM customer_payments cp
      LEFT JOIN customers c ON cp.customer_id = c.id
      ${whereClause}
      ORDER BY cp.date DESC
    `;
    const payments: any[] = db.prepare(paymentsQuery).all(...params);

    // 2. Grouped by customer
    const groupedQuery = `
      SELECT 
        COALESCE(c.id, cp.customer_id) as customer_id,
        COALESCE(c.name, 'Client Inconnu') as customer_name,
        c.phone as customer_phone,
        COUNT(cp.id) as payment_count,
        ROUND(SUM(cp.amount), 3) as total_paid
      FROM customer_payments cp
      LEFT JOIN customers c ON cp.customer_id = c.id
      ${whereClause}
      GROUP BY COALESCE(c.id, cp.customer_id)
      ORDER BY total_paid DESC
    `;
    const groupedByCustomer: any[] = db.prepare(groupedQuery).all(...params);

    let totalAmount = 0;
    for (const p of payments) {
      totalAmount += p.amount || 0;
    }

    res.json({
      start_date: start_date || null,
      end_date: end_date || null,
      payments,
      by_customer: groupedByCustomer,
      summary: {
        total_payments_count: payments.length,
        total_amount_paid: round3(totalAmount)
      }
    });
  } catch (err: any) {
    console.error('Error generating customer-debt-payments report:', err);
    res.status(500).json({ error: 'Erreur interne lors de la génération du rapport', details: err?.message || String(err) });
  }
});

// ==========================================
// 4. Inventory Valuation Report
// ==========================================
reportsRouter.get('/inventory-valuation', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { type = 'ALL' } = req.query;

    let products: any[] = [];
    let materials: any[] = [];

    if (type === 'ALL' || type === 'PRODUCTS') {
      products = db.prepare(`
        SELECT
          sk.id,
          sk.name,
          p.name as product_name,
          COALESCE(c.name, 'General') as category,
          sk.variant_label as size_label,
          (SELECT barcode FROM barcodes b WHERE b.sku_id = sk.id ORDER BY b.is_primary DESC LIMIT 1) as barcode,
          ROUND(COALESCE(SUM(sl.qty), 0), 3) as stock_quantity,
          ROUND(CASE WHEN COALESCE(SUM(sl.qty), 0) > 0 THEN SUM(sl.value) / SUM(sl.qty) ELSE sk.cost_reference END, 3) as unit_cost,
          ROUND(COALESCE(SUM(sl.value), 0), 3) as line_cost_valuation,
          ROUND(sk.retail_price, 3) as retail_price,
          ROUND(COALESCE(SUM(sl.qty), 0) * sk.retail_price, 3) as line_retail_valuation
        FROM skus sk
        JOIN products p ON p.id = sk.product_id
        LEFT JOIN categories c ON c.id = p.category_id
        LEFT JOIN stock_levels sl ON sl.sku_id = sk.id
        WHERE sk.active = 1 AND p.active = 1 AND sk.track_stock = 1
          AND (p.stock_role IS NULL OR p.stock_role <> 'RAW_MATERIAL')
        GROUP BY sk.id
        ORDER BY category ASC, sk.name ASC
      `).all();
    }

    if (type === 'ALL' || type === 'MATERIALS') {
      materials = db.prepare(`
        SELECT
          sk.id,
          p.name as name,
          COALESCE(c.name, 'General') as category,
          sk.base_uom as unit,
          ROUND(COALESCE(SUM(sl.qty), 0), 3) as stock_quantity,
          ROUND(CASE WHEN COALESCE(SUM(sl.qty), 0) > 0 THEN SUM(sl.value) / SUM(sl.qty) ELSE sk.cost_reference END, 3) as latest_purchase_cost,
          ROUND(CASE WHEN COALESCE(SUM(sl.qty), 0) > 0 THEN SUM(sl.value) / SUM(sl.qty) ELSE sk.cost_reference END, 3) as unit_cost,
          ROUND(CASE WHEN COALESCE(SUM(sl.qty), 0) > 0 THEN SUM(sl.value) / SUM(sl.qty) ELSE sk.cost_reference END, 3) as current_cost_per_unit,
          ROUND(COALESCE(SUM(sl.value), 0), 3) as line_cost_valuation
        FROM skus sk
        JOIN products p ON p.id = sk.product_id
        LEFT JOIN categories c ON c.id = p.category_id
        LEFT JOIN stock_levels sl ON sl.sku_id = sk.id
        WHERE sk.active = 1 AND p.active = 1 AND sk.track_stock = 1 AND p.stock_role = 'RAW_MATERIAL'
        GROUP BY sk.id
        ORDER BY category ASC, p.name ASC
      `).all();
    }

    let productCostValuation = 0;
    let productRetailValuation = 0;
    for (const p of products) {
      productCostValuation += p.line_cost_valuation || 0;
      productRetailValuation += p.line_retail_valuation || 0;
    }

    let materialCostValuation = 0;
    for (const m of materials) {
      materialCostValuation += m.line_cost_valuation || 0;
    }

    res.json({
      generated_at: new Date().toISOString(),
      products,
      materials,
      summary: {
        product_count: products.length,
        material_count: materials.length,
        product_cost_valuation: round3(productCostValuation),
        product_retail_valuation: round3(productRetailValuation),
        material_cost_valuation: round3(materialCostValuation),
        grand_total_cost_valuation: round3(productCostValuation + materialCostValuation)
      }
    });
  } catch (err: any) {
    console.error('Error generating inventory-valuation report:', err);
    res.status(500).json({ error: 'Erreur interne lors de la valorisation du stock', details: err?.message || String(err) });
  }
});

// ==========================================
// 4b. Negative stock / inventory discrepancy report
// ==========================================
reportsRouter.get('/negative-stock', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();

    const products: any[] = db.prepare(`
      SELECT
        sk.id,
        sk.name,
        sk.variant_label as size_label,
        (SELECT barcode FROM barcodes b WHERE b.sku_id = sk.id ORDER BY b.is_primary DESC LIMIT 1) as barcode,
        ROUND(COALESCE(SUM(sl.qty), 0), 3) as stock_quantity,
        sk.min_stock as low_stock_threshold,
        sk.stock_policy,
        sk.active,
        p.name as product_name,
        COALESCE(c.name, 'General') as category,
        ROUND(sk.cost_reference, 3) as unit_cost,
        ROUND(COALESCE(SUM(sl.value), 0), 3) as stock_cost_value
      FROM skus sk
      JOIN products p ON p.id = sk.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN stock_levels sl ON sl.sku_id = sk.id
      WHERE sk.active = 1 AND sk.track_stock = 1
        AND (p.stock_role IS NULL OR p.stock_role <> 'RAW_MATERIAL')
      GROUP BY sk.id
      HAVING COALESCE(SUM(sl.qty), 0) < 0
      ORDER BY stock_quantity ASC
    `).all();

    const materials: any[] = db.prepare(`
      SELECT
        sk.id,
        p.name as name,
        COALESCE(c.name, 'General') as category,
        sk.base_uom as unit,
        ROUND(COALESCE(SUM(sl.qty), 0), 3) as stock_quantity,
        sk.min_stock as low_stock_threshold,
        sk.active,
        ROUND(sk.cost_reference, 3) as unit_cost,
        ROUND(COALESCE(SUM(sl.value), 0), 3) as stock_cost_value
      FROM skus sk
      JOIN products p ON p.id = sk.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN stock_levels sl ON sl.sku_id = sk.id
      WHERE sk.active = 1 AND sk.track_stock = 1 AND p.stock_role = 'RAW_MATERIAL'
      GROUP BY sk.id
      HAVING COALESCE(SUM(sl.qty), 0) < 0
      ORDER BY stock_quantity ASC, p.name ASC
    `).all();

    const recentEvents: any[] = (db.prepare(`
      SELECT at, entity_id, actor_name, metadata_json
      FROM audit_log
      WHERE action = 'STOCK_WENT_NEGATIVE'
      ORDER BY at DESC
      LIMIT 100
    `).all() as any[]).flatMap((row: any) => {
      try {
        const meta = JSON.parse(row.metadata_json || '{}');
        return [{
          at: row.at,
          sale_id: row.entity_id,
          actor_name: row.actor_name,
          receipt_number: meta.receipt_number || null,
          items: Array.isArray(meta.items) ? meta.items : []
        }];
      } catch {
        return [];
      }
    });

    const productShortageUnits = products.reduce(
      (sum, p) => sum + Math.abs(Number(p.stock_quantity) || 0),
      0
    );
    const materialShortageUnits = materials.reduce(
      (sum, m) => sum + Math.abs(Number(m.stock_quantity) || 0),
      0
    );
    const productCostImpact = products.reduce(
      (sum, p) => sum + Math.abs(Number(p.stock_cost_value) || 0),
      0
    );
    const materialCostImpact = materials.reduce(
      (sum, m) => sum + Math.abs(Number(m.stock_cost_value) || 0),
      0
    );

    res.json({
      generated_at: new Date().toISOString(),
      products,
      materials,
      recent_events: recentEvents,
      summary: {
        product_count: products.length,
        material_count: materials.length,
        product_shortage_units: round3(productShortageUnits),
        material_shortage_units: round3(materialShortageUnits),
        product_cost_impact: round3(productCostImpact),
        material_cost_impact: round3(materialCostImpact),
        grand_total_cost_impact: round3(productCostImpact + materialCostImpact)
      }
    });
  } catch (err: any) {
    console.error('Error generating negative stock report:', err);
    res.status(500).json({ error: 'Erreur interne lors du rapport de stock négatif', details: err?.message || String(err) });
  }
});

// ==========================================
// 8. VAT return (draft) — sales output VAT minus recoverable purchase VAT
// ==========================================
interface VatRateRow {
  rate: number;
  output_base: number;
  output_vat: number;
  input_base: number;
  input_vat: number;
}

function parseTaxBreakdown(raw: unknown): any[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function addVatRates(
  map: Map<number, VatRateRow>,
  rows: any[],
  mode: 'output' | 'output_reverse' | 'input' | 'input_reverse'
): void {
  for (const row of rows) {
    for (const component of parseTaxBreakdown(row.tax_breakdown_json)) {
      if (component?.kind !== 'VAT') continue;
      const rate = Number(component.rate);
      if (!Number.isFinite(rate)) continue;
      const entry = map.get(rate) || {
        rate,
        output_base: 0,
        output_vat: 0,
        input_base: 0,
        input_vat: 0
      };
      const base = round3(Number(component.base) || 0);
      const amount = round3(Number(component.amount) || 0);
      if (mode === 'output' || mode === 'output_reverse') {
        const sign = mode === 'output_reverse' ? -1 : 1;
        entry.output_base = round3(entry.output_base + sign * base);
        entry.output_vat = round3(entry.output_vat + sign * amount);
      } else if (component.recoverable !== 0) {
        const sign = mode === 'input_reverse' ? -1 : 1;
        entry.input_base = round3(entry.input_base + sign * base);
        entry.input_vat = round3(entry.input_vat + sign * amount);
      }
      map.set(rate, entry);
    }
  }
}

reportsRouter.get('/vat-return', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const from = req.query.from ? normalizeFilterDay(req.query.from) : null;
    const to = req.query.to ? normalizeFilterDay(req.query.to) : null;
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

    const sales = db.prepare(`
      SELECT subtotal_ht, fodec_amount, tva_amount, total_ttc, vat_retention_paid, tax_breakdown_json
      FROM sales
      WHERE date >= ? AND date < ?
        AND document_type = 'FACTURE'
        AND COALESCE(invoice_status, 'NONE') != 'CANCELLED'
    `).all(start, end) as any[];
    const refunds = db.prepare(`
      SELECT r.fiscal_refunded_ht AS refunded_ht, r.fiscal_refunded_fodec AS refunded_fodec,
        r.fiscal_refunded_tva AS refunded_tva,
        ROUND(r.fiscal_refunded_ht + r.fiscal_refunded_fodec + r.fiscal_refunded_tva, 3) AS total_refunded,
        r.fiscal_vat_retention_reversed AS vat_retention_reversed, r.tax_breakdown_json
      FROM refunds r
      JOIN sales s ON s.id = r.sale_id
      WHERE r.date >= ? AND r.date < ?
        AND (s.document_type = 'FACTURE' OR r.fiscal_invoice_id IS NOT NULL)
    `).all(start, end) as any[];
    const purchases = db.prepare(`
      SELECT subtotal_ht, tva_amount, tax_amount, recoverable_tax_amount,
        non_recoverable_tax_amount, tax_breakdown_json
      FROM purchases WHERE date >= ? AND date < ? AND has_invoice = 1
    `).all(start, end) as any[];
    const purchaseReturns = db.prepare(`
      SELECT subtotal_ht, tva_amount, tax_amount, recoverable_tax_amount,
        non_recoverable_tax_amount, total_ttc, tax_breakdown_json
      FROM purchase_returns WHERE date >= ? AND date < ? AND is_fiscal = 1
    `).all(start, end) as any[];
    const fiscalInvoices = db.prepare(`
      SELECT id, subtotal_ht, fodec_amount, tva_amount, total_ttc, vat_retention_paid,
        timbre_amount, net_to_collect
      FROM fiscal_invoices
      WHERE date >= ? AND date < ? AND status = 'ISSUED'
    `).all(start, end) as any[];
    const fiscalInvoiceItems = db.prepare(`
      SELECT fii.line_ht, fii.fodec_amount, fii.tva_amount, fii.line_ttc, fii.tax_rate
      FROM fiscal_invoice_items fii
      JOIN fiscal_invoices fi ON fi.id = fii.invoice_id
      WHERE fi.date >= ? AND fi.date < ? AND fi.status = 'ISSUED'
    `).all(start, end) as any[];
    // T15/D1: all-sales taxable totals (every document type, stock libre
    // included), net of refunds of those sales — an extra labelled figure
    // beside the fiscal scope above, which is unchanged.
    const allSalesRows = db.prepare(`
      SELECT s.subtotal_ht, s.fodec_amount, s.tva_amount, s.total_ttc,
        COALESCE(r.refunded_ht, 0) AS refunded_ht,
        COALESCE(r.refunded_fodec, 0) AS refunded_fodec,
        COALESCE(r.refunded_tva, 0) AS refunded_tva,
        COALESCE(r.total_refunded, 0) AS refunded_ttc
      FROM sales s
      LEFT JOIN (
        SELECT sale_id, SUM(refunded_ht) AS refunded_ht, SUM(refunded_fodec) AS refunded_fodec,
          SUM(refunded_tva) AS refunded_tva, SUM(total_refunded) AS total_refunded
        FROM refunds GROUP BY sale_id
      ) r ON r.sale_id = s.id
      WHERE s.date >= ? AND s.date < ?
        AND COALESCE(s.invoice_status, 'NONE') != 'CANCELLED'
    `).all(start, end) as any[];
    const allHt = round3(allSalesRows.reduce((sum, row) => sum + (Number(row.subtotal_ht) || 0) - (Number(row.refunded_ht) || 0), 0));
    const allFodec = round3(allSalesRows.reduce((sum, row) => sum + (Number(row.fodec_amount) || 0) - (Number(row.refunded_fodec) || 0), 0));
    const allVat = round3(allSalesRows.reduce((sum, row) => sum + (Number(row.tva_amount) || 0) - (Number(row.refunded_tva) || 0), 0));
    const allTtc = round3(allSalesRows.reduce((sum, row) => sum + (Number(row.total_ttc) || 0) - (Number(row.refunded_ttc) || 0), 0));

    const fiscalRefundItems = db.prepare(`
      SELECT ri.invoiced_qty, si.quantity, si.net_total, si.tva_amount, si.fodec_amount,
        si.tax_breakdown_json
      FROM refund_items ri
      JOIN refunds r ON r.id = ri.refund_id
      JOIN sale_items si ON si.id = ri.sale_item_id
      JOIN sales s ON s.id = r.sale_id
      WHERE r.date >= ? AND r.date < ?
        AND (s.document_type = 'FACTURE' OR r.fiscal_invoice_id IS NOT NULL)
        AND ri.invoiced_qty > 0
    `).all(start, end) as any[];

    const salesHt = round3(sales.reduce((sum, row) => sum + (Number(row.subtotal_ht) || 0), 0));
    const salesFodec = round3(sales.reduce((sum, row) => sum + (Number(row.fodec_amount) || 0), 0));
    const salesVat = round3(sales.reduce((sum, row) => sum + (Number(row.tva_amount) || 0), 0));
    const salesTtc = round3(sales.reduce((sum, row) => sum + (Number(row.total_ttc) || 0), 0));
    const salesRetention = round3(sales.reduce((sum, row) => sum + (Number(row.vat_retention_paid) || 0), 0));
    const fiscalHt = round3(fiscalInvoices.reduce((sum, row) => sum + (Number(row.subtotal_ht) || 0), 0));
    const fiscalFodec = round3(fiscalInvoices.reduce((sum, row) => sum + (Number(row.fodec_amount) || 0), 0));
    const fiscalVat = round3(fiscalInvoices.reduce((sum, row) => sum + (Number(row.tva_amount) || 0), 0));
    const fiscalTtc = round3(fiscalInvoices.reduce((sum, row) => sum + (Number(row.total_ttc) || 0), 0));
    const fiscalRetention = round3(fiscalInvoices.reduce((sum, row) => sum + (Number(row.vat_retention_paid) || 0), 0));
    const fiscalTimbre = round3(fiscalInvoices.reduce((sum, row) => sum + (Number(row.timbre_amount) || 0), 0));
    const refundedHt = round3(refunds.reduce((sum, row) => sum + (Number(row.refunded_ht) || 0), 0));
    const refundedFodec = round3(refunds.reduce((sum, row) => sum + (Number(row.refunded_fodec) || 0), 0));
    const refundedVat = round3(refunds.reduce((sum, row) => sum + (Number(row.refunded_tva) || 0), 0));
    const refundedTtc = round3(refunds.reduce((sum, row) => sum + (Number(row.total_refunded) || 0), 0));
    const refundedRetention = round3(refunds.reduce((sum, row) => sum + (Number(row.vat_retention_reversed) || 0), 0));
    const purchasesHt = round3(purchases.reduce((sum, row) => sum + (Number(row.subtotal_ht) || 0), 0));
    const purchaseTax = round3(purchases.reduce((sum, row) => sum + (Number(row.tax_amount) || 0), 0));
    const returnedHt = round3(purchaseReturns.reduce((sum, row) => sum + (Number(row.subtotal_ht) || 0), 0));
    const returnedTax = round3(purchaseReturns.reduce((sum, row) => sum + (Number(row.tax_amount) || 0), 0));
    const returnedTtc = round3(purchaseReturns.reduce((sum, row) => sum + (Number(row.total_ttc) || 0), 0));
    const returnedRecoverableVat = round3(
      purchaseReturns.reduce((sum, row) => sum + (Number(row.recoverable_tax_amount) || 0), 0)
    );
    const returnedNonRecoverableTax = round3(
      purchaseReturns.reduce((sum, row) => sum + (Number(row.non_recoverable_tax_amount) || 0), 0)
    );

    const rates = new Map<number, VatRateRow>();
    addVatRates(rates, sales, 'output');
    addVatRates(rates, purchases, 'input');
    addVatRates(rates, purchaseReturns, 'input_reverse');

    // Deferred invoices: output VAT at the invoice date, from the frozen items.
    for (const item of fiscalInvoiceItems) {
      const rate = Number(item.tax_rate);
      if (!Number.isFinite(rate)) continue;
      const entry = rates.get(rate) || { rate, output_base: 0, output_vat: 0, input_base: 0, input_vat: 0 };
      entry.output_base = round3(entry.output_base + (Number(item.line_ht) || 0) + (Number(item.fodec_amount) || 0));
      entry.output_vat = round3(entry.output_vat + (Number(item.tva_amount) || 0));
      rates.set(rate, entry);
    }
    // Refunds reverse only the invoiced quantity, never the stock-libre part.
    for (const item of fiscalRefundItems) {
      const totalQty = Number(item.quantity) || 0;
      if (!(totalQty > 0)) continue;
      const ratio = (Number(item.invoiced_qty) || 0) / totalQty;
      const vat = round3((Number(item.tva_amount) || 0) * ratio);
      if (vat === 0) continue;
      const vatBase = round3(((Number(item.net_total) || 0) - (Number(item.tva_amount) || 0)) * ratio);
      let rate: number | null = null;
      try {
        const parsed = JSON.parse(String(item.tax_breakdown_json || '[]'));
        const vatComponents = Array.isArray(parsed) ? parsed.filter((c: any) => c?.kind === 'VAT') : [];
        if (vatComponents.length === 1) rate = Number(vatComponents[0].rate);
      } catch {
        rate = null;
      }
      if (rate === null || !Number.isFinite(rate)) continue;
      const entry = rates.get(rate) || { rate, output_base: 0, output_vat: 0, input_base: 0, input_vat: 0 };
      entry.output_base = round3(entry.output_base - vatBase);
      entry.output_vat = round3(entry.output_vat - vat);
      rates.set(rate, entry);
    }

    const rateRows = [...rates.values()].map(row => ({
      ...row,
      net_output_vat: round3(row.output_vat - (row.input_vat || 0))
    }));
    const inputVat = round3(rateRows.reduce((sum, row) => sum + row.input_vat, 0));
    const outputVat = round3(salesVat + fiscalVat - refundedVat);
    const outputHt = round3(salesHt + fiscalHt);
    const outputFodec = round3(salesFodec + fiscalFodec);
    const outputTtc = round3(salesTtc + fiscalTtc);
    const outputRetention = round3(salesRetention + fiscalRetention);

    res.json({
      kind: 'VAT_RETURN',
      status: 'DRAFT',
      period: { from, to },
      fiscal_scope: {
        mode: 'A',
        sales: 'Ventes facturées (immédiates) + factures différées émises',
        tickets: 'Hors facturation jusqu’à la facture différée ; stock libre toujours exclu',
        purchases: 'Achats avec facture uniquement'
      },
      sales: { ht: outputHt, fodec: outputFodec, vat: round3(salesVat + fiscalVat), ttc: outputTtc },
      fiscal_invoices: {
        count: fiscalInvoices.length,
        ht: fiscalHt,
        fodec: fiscalFodec,
        vat: fiscalVat,
        ttc: fiscalTtc,
        timbre: fiscalTimbre,
        vat_retention: fiscalRetention
      },
      refunds: { ht: refundedHt, fodec: refundedFodec, vat: refundedVat, ttc: refundedTtc },
      net_sales: {
        ht: round3(outputHt - refundedHt),
        fodec: round3(outputFodec - refundedFodec),
        vat: outputVat,
        ttc: round3(outputTtc - refundedTtc)
      },
      vat_retention: {
        collected: outputRetention,
        reversed: refundedRetention,
        net: round3(outputRetention - refundedRetention),
        note: 'Retenue de 25 % de la TVA par les entités publiques (Code TVA art. 19 bis). Ce n’est pas une déduction de TVA : la TVA collectée reste due, la retenue est un mode de paiement.'
      },
      purchases: {
        ht: purchasesHt,
        tax: purchaseTax,
        recoverable_vat: inputVat,
        non_recoverable_tax: round3(
          purchases.reduce((sum, row) => sum + (Number(row.non_recoverable_tax_amount) || 0), 0) -
          returnedNonRecoverableTax
        ),
        returns: {
          ht: returnedHt,
          tax: returnedTax,
          ttc: returnedTtc,
          recoverable_vat: returnedRecoverableVat,
          non_recoverable_tax: returnedNonRecoverableTax
        }
      },
      all_sales: {
        label: 'Ventes taxables totales (toutes origines)',
        note: 'à valider par le comptable',
        ht: allHt,
        fodec: allFodec,
        vat: allVat,
        ttc: allTtc
      },
      vat_due: round3(outputVat - inputVat),
      rates: rateRows,
      legal_note:
        'Brouillon de travail. Le taux, la base, la déductibilité et la période doivent être validés par l’expert-comptable avant dépôt.'
    });
  } catch (err: any) {
    console.error('Error generating VAT return:', err);
    res.status(500).json({ error: 'Erreur lors du calcul de la déclaration TVA.' });
  }
});

// ==========================================
// 9. Withholding return (draft) — issued certificates by TEJ operation code
// ==========================================
reportsRouter.get('/withholding-return', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const year = Number(req.query.year);
    const month = Number(req.query.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      res.status(400).json({ error: 'Paramètres year et month requis (month: 1-12).' });
      return;
    }

    const startDay = `${year}-${String(month).padStart(2, '0')}-01`;
    const nextMonth = new Date(Date.UTC(year, month, 1));
    const nextDay = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}-01`;
    const start = tunisDayRangeUTC(startDay).start;
    const end = tunisDayRangeUTC(nextDay).start;

    const certificates = db.prepare(`
      SELECT certificate_number, tej_operation_code, gross_amount, ht_amount, vat_amount,
        withheld_amount, net_amount, status, tej_status
      FROM withholding_certificates
      WHERE direction = 'ISSUED' AND operation_date >= ? AND operation_date < ?
      ORDER BY certificate_number ASC
    `).all(start, end) as any[];

    const groups = new Map<string, {
      operation_code: string;
      certificate_count: number;
      gross_amount: number;
      withheld_amount: number;
      net_amount: number;
    }>();

    for (const cert of certificates) {
      const code = cert.tej_operation_code || 'UNMAPPED';
      const group = groups.get(code) || {
        operation_code: code,
        certificate_count: 0,
        gross_amount: 0,
        withheld_amount: 0,
        net_amount: 0
      };
      group.certificate_count += 1;
      group.gross_amount = round3(group.gross_amount + (Number(cert.gross_amount) || 0));
      group.withheld_amount = round3(group.withheld_amount + (Number(cert.withheld_amount) || 0));
      group.net_amount = round3(group.net_amount + (Number(cert.net_amount) || 0));
      groups.set(code, group);
    }

    const rows = [...groups.values()];
    res.json({
      kind: 'WITHHOLDING_RETURN',
      status: 'DRAFT',
      period: { year, month },
      certificate_count: certificates.length,
      totals: {
        gross_amount: round3(rows.reduce((sum, row) => sum + row.gross_amount, 0)),
        withheld_amount: round3(rows.reduce((sum, row) => sum + row.withheld_amount, 0)),
        net_amount: round3(rows.reduce((sum, row) => sum + row.net_amount, 0))
      },
      rows,
      unmapped_count: certificates.filter(cert => !cert.tej_operation_code).length,
      legal_note:
        'Brouillon de travail. Les codes d’opération, taux, bases et seuils doivent être validés avant dépôt TEJ.'
    });
  } catch (err: any) {
    console.error('Error generating withholding return:', err);
    res.status(500).json({ error: 'Erreur lors du calcul de la déclaration de retenue.' });
  }
});

// ==========================================
// 10. Customer / supplier aging
// ==========================================
interface AgingRow {
  party_id: string;
  party_name: string;
  phone: string | null;
  total: number;
  current: number;
  days_31_60: number;
  days_61_90: number;
  days_over_90: number;
  oldest_days: number;
  ticket_count: number;
}

function agingBucket(ageDays: number): keyof Pick<AgingRow, 'current' | 'days_31_60' | 'days_61_90' | 'days_over_90'> {
  if (ageDays <= 30) return 'current';
  if (ageDays <= 60) return 'days_31_60';
  if (ageDays <= 90) return 'days_61_90';
  return 'days_over_90';
}

function buildAgingReport(
  rows: Array<{ party_id: string; party_name: string; phone: string | null; date: string; remaining_amount: number }>,
  asOf: string
): { buckets: Record<string, number>; total: number; parties: AgingRow[] } {
  const asOfEnd = new Date(tunisDayRangeUTC(asOf).end).getTime();
  const byParty = new Map<string, AgingRow>();
  for (const row of rows) {
    const remaining = round3(Number(row.remaining_amount) || 0);
    if (remaining <= 0) continue;
    const ticketMs = new Date(row.date).getTime();
    const ageDays = Number.isFinite(ticketMs)
      ? Math.max(0, Math.floor((asOfEnd - 1 - ticketMs) / 86_400_000))
      : 0;
    const entry = byParty.get(row.party_id) || {
      party_id: row.party_id,
      party_name: row.party_name,
      phone: row.phone,
      total: 0,
      current: 0,
      days_31_60: 0,
      days_61_90: 0,
      days_over_90: 0,
      oldest_days: 0,
      ticket_count: 0
    };
    entry.total = round3(entry.total + remaining);
    const bucketKey = agingBucket(ageDays);
    (entry as any)[bucketKey] = round3((Number((entry as any)[bucketKey]) || 0) + remaining);
    entry.oldest_days = Math.max(entry.oldest_days, ageDays);
    entry.ticket_count += 1;
    byParty.set(row.party_id, entry);
  }
  const parties = [...byParty.values()].sort((a, b) => b.total - a.total);
  const buckets = {
    current: round3(parties.reduce((sum, row) => sum + row.current, 0)),
    days_31_60: round3(parties.reduce((sum, row) => sum + row.days_31_60, 0)),
    days_61_90: round3(parties.reduce((sum, row) => sum + row.days_61_90, 0)),
    days_over_90: round3(parties.reduce((sum, row) => sum + row.days_over_90, 0))
  };
  return {
    buckets,
    total: round3(parties.reduce((sum, row) => sum + row.total, 0)),
    parties
  };
}

reportsRouter.get('/customer-aging', requireAdmin, (req: Request, res: Response) => {
  try {
    const asOf = req.query.as_of ? normalizeFilterDay(req.query.as_of) : businessDateISO();
    if (!asOf) {
      res.status(400).json({ error: 'Date d’arrêté invalide (AAAA-MM-JJ).' });
      return;
    }
    const db = getDb();
    const rows = db.prepare(`
      SELECT cdt.customer_id as party_id, c.name as party_name, c.phone,
        cdt.date, cdt.remaining_amount
      FROM customer_debt_tickets cdt
      JOIN customers c ON c.id = cdt.customer_id
      WHERE cdt.status IN ('UNPAID', 'PARTIALLY_PAID')
    `).all() as any[];
    const report = buildAgingReport(rows, asOf);
    res.json({
      kind: 'CUSTOMER_AGING',
      as_of: asOf,
      buckets: report.buckets,
      total: report.total,
      customers: report.parties.map(row => ({
        customer_id: row.party_id,
        customer_name: row.party_name,
        phone: row.phone,
        total: row.total,
        current: row.current,
        days_31_60: row.days_31_60,
        days_61_90: row.days_61_90,
        days_over_90: row.days_over_90,
        oldest_days: row.oldest_days,
        ticket_count: row.ticket_count
      }))
    });
  } catch (err: any) {
    console.error('Error generating customer aging:', err);
    res.status(500).json({ error: 'Erreur lors du calcul de l’aging client.' });
  }
});

reportsRouter.get('/supplier-aging', requireAdmin, (req: Request, res: Response) => {
  try {
    const asOf = req.query.as_of ? normalizeFilterDay(req.query.as_of) : businessDateISO();
    if (!asOf) {
      res.status(400).json({ error: 'Date d’arrêté invalide (AAAA-MM-JJ).' });
      return;
    }
    const db = getDb();
    const rows = db.prepare(`
      SELECT sdt.supplier_id as party_id, s.name as party_name, s.phone,
        sdt.date, sdt.remaining_amount
      FROM supplier_debt_tickets sdt
      JOIN suppliers s ON s.id = sdt.supplier_id
      WHERE sdt.status IN ('UNPAID', 'PARTIALLY_PAID')
    `).all() as any[];
    const report = buildAgingReport(rows, asOf);
    res.json({
      kind: 'SUPPLIER_AGING',
      as_of: asOf,
      buckets: report.buckets,
      total: report.total,
      suppliers: report.parties.map(row => ({
        supplier_id: row.party_id,
        supplier_name: row.party_name,
        phone: row.phone,
        total: row.total,
        current: row.current,
        days_31_60: row.days_31_60,
        days_61_90: row.days_61_90,
        days_over_90: row.days_over_90,
        oldest_days: row.oldest_days,
        ticket_count: row.ticket_count
      }))
    });
  } catch (err: any) {
    console.error('Error generating supplier aging:', err);
    res.status(500).json({ error: 'Erreur lors du calcul de l’aging fournisseur.' });
  }
});

// ==========================================
// 11. Purchase returns report
// ==========================================
reportsRouter.get('/purchase-returns', requireAdmin, (req: Request, res: Response) => {
  try {
    const from = req.query.from ? normalizeFilterDay(req.query.from) : null;
    const to = req.query.to ? normalizeFilterDay(req.query.to) : null;
    if (!from || !to) {
      res.status(400).json({ error: 'Paramètres from et to requis (AAAA-MM-JJ).' });
      return;
    }
    if (from > to) {
      res.status(400).json({ error: 'La date de début doit précéder la date de fin.' });
      return;
    }
    const db = getDb();
    const start = tunisDayRangeUTC(from).start;
    const end = tunisDayRangeUTC(to).end;
    const rows = db.prepare(`
      SELECT id, return_number, date, supplier_id, supplier_name, purchase_number,
        subtotal_ht, tva_amount, tax_amount, total_ttc, debt_reduced, credit_added, reason
      FROM purchase_returns
      WHERE date >= ? AND date < ?
      ORDER BY date ASC, created_at ASC
    `).all(start, end) as any[];

    const bySupplier = new Map<string, any>();
    for (const row of rows) {
      const entry = bySupplier.get(row.supplier_id) || {
        supplier_id: row.supplier_id,
        supplier_name: row.supplier_name,
        count: 0,
        ht: 0,
        tax: 0,
        ttc: 0,
        debt_reduced: 0,
        credit_added: 0
      };
      entry.count += 1;
      entry.ht = round3(entry.ht + (Number(row.subtotal_ht) || 0));
      entry.tax = round3(entry.tax + (Number(row.tax_amount) || 0));
      entry.ttc = round3(entry.ttc + (Number(row.total_ttc) || 0));
      entry.debt_reduced = round3(entry.debt_reduced + (Number(row.debt_reduced) || 0));
      entry.credit_added = round3(entry.credit_added + (Number(row.credit_added) || 0));
      bySupplier.set(row.supplier_id, entry);
    }

    res.json({
      kind: 'PURCHASE_RETURNS',
      status: 'FINAL',
      period: { from, to },
      totals: {
        count: rows.length,
        ht: round3(rows.reduce((sum, row) => sum + (Number(row.subtotal_ht) || 0), 0)),
        tax: round3(rows.reduce((sum, row) => sum + (Number(row.tax_amount) || 0), 0)),
        ttc: round3(rows.reduce((sum, row) => sum + (Number(row.total_ttc) || 0), 0)),
        debt_reduced: round3(rows.reduce((sum, row) => sum + (Number(row.debt_reduced) || 0), 0)),
        credit_added: round3(rows.reduce((sum, row) => sum + (Number(row.credit_added) || 0), 0))
      },
      by_supplier: [...bySupplier.values()].sort((a, b) => b.ttc - a.ttc),
      returns: rows.map(row => ({
        id: row.id,
        return_number: row.return_number,
        date: row.date,
        supplier_name: row.supplier_name,
        purchase_number: row.purchase_number,
        total_ttc: round3(Number(row.total_ttc) || 0),
        debt_reduced: round3(Number(row.debt_reduced) || 0),
        credit_added: round3(Number(row.credit_added) || 0),
        reason: row.reason
      }))
    });
  } catch (err: any) {
    console.error('Error generating purchase returns report:', err);
    res.status(500).json({ error: 'Erreur lors du calcul du rapport des retours fournisseur.' });
  }
});

// ==========================================
// Lots: expiry watch and recall trace
// ==========================================

function addDaysISO(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetweenISO(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00Z`).getTime();
  const b = new Date(`${to}T12:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

// Real lots with remaining stock, their expiry horizon and value. Default lot
// rows are synthetic and never appear. `days=0` shows everything not expired.
reportsRouter.get('/lot-expiry', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const requestedDays = Number(req.query.days);
    const days = Number.isFinite(requestedDays) ? Math.max(0, Math.min(3650, Math.round(requestedDays))) : 30;
    const includeExpired = String(req.query.include_expired ?? '') === '1'
      || String(req.query.include_expired ?? '').toLowerCase() === 'true';
    const today = businessDateISO();
    const horizon = addDaysISO(today, days);

    const rows = db.prepare(`
      SELECT
        l.id AS lot_id, l.lot_code, l.expiry_date, l.status,
        s.id AS sku_id, s.code AS sku_code, s.name AS sku_name,
        s.variant_label, p.name AS product_name,
        ROUND(COALESCE(SUM(sl.qty), 0), 3) AS qty,
        ROUND(COALESCE(SUM(sl.value), 0), 3) AS value
      FROM lots l
      JOIN skus s ON s.id = l.sku_id
      JOIN products p ON p.id = s.product_id
      LEFT JOIN stock_levels sl ON sl.lot_id = l.id
      WHERE l.is_default_lot = 0 AND s.track_lots = 1
      GROUP BY l.id
      HAVING qty > 0
      ORDER BY CASE WHEN l.expiry_date IS NULL THEN 1 ELSE 0 END, l.expiry_date ASC, p.name ASC
    `).all() as any[];

    const allLots = rows
      .filter(row => row.expiry_date)
      .map(row => {
        const daysToExpiry = daysBetweenISO(today, String(row.expiry_date).slice(0, 10));
        return {
          ...row,
          qty: round3(Number(row.qty) || 0),
          value: round3(Number(row.value) || 0),
          days_to_expiry: daysToExpiry
        };
      });
    const lots = allLots.filter(
      row => row.days_to_expiry <= days && (includeExpired || row.days_to_expiry >= 0)
    );

    const bucket = (min: number, max: number) => lots.filter(
      row => row.days_to_expiry >= min && row.days_to_expiry <= max
    );
    const expired = allLots.filter(row => row.days_to_expiry < 0);
    const within7 = bucket(0, 7);
    const within30 = bucket(0, 30);
    const valueOf = (rowsToSum: any[]) => round3(rowsToSum.reduce((sum, row) => sum + row.value, 0));

    res.json({
      generated_at: new Date().toISOString(),
      today,
      horizon,
      days,
      include_expired: includeExpired,
      summary: {
        lots: lots.length,
        expired_lots: expired.length,
        expired_value: valueOf(expired),
        within_7_days: within7.length,
        within_30_days: within30.length,
        total_value: valueOf(lots)
      },
      lots
    });
  } catch (err: any) {
    console.error('Error generating lot expiry report:', err);
    res.status(500).json({ error: 'Erreur lors du calcul des lots à péremption.' });
  }
});

// Traceability for one lot: receipts, sales and the customers to contact.
reportsRouter.get('/lot-recall', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const lotId = String(req.query.lot_id || '').trim();
    if (!lotId) {
      res.status(400).json({ error: 'lot_id est obligatoire.' });
      return;
    }
    const lot: any = db.prepare(`
      SELECT l.*, s.code AS sku_code, s.name AS sku_name, s.variant_label,
             p.name AS product_name
      FROM lots l
      JOIN skus s ON s.id = l.sku_id
      JOIN products p ON p.id = s.product_id
      WHERE l.id = ?
    `).get(lotId);
    if (!lot) {
      res.status(404).json({ error: 'Lot introuvable.' });
      return;
    }

    const stock: any = db.prepare(`
      SELECT ROUND(COALESCE(SUM(qty), 0), 3) AS qty,
             ROUND(COALESCE(SUM(value), 0), 3) AS value
      FROM stock_levels WHERE lot_id = ?
    `).get(lotId);

    const purchases = db.prepare(`
      SELECT p.id AS purchase_id, p.purchase_number, p.date, p.has_invoice,
             sup.name AS supplier_name,
             ROUND(COALESCE(pi.qty_base, pi.quantity), 3) AS qty_base,
             pi.unit_cost
      FROM purchase_items pi
      JOIN purchases p ON p.id = pi.purchase_id
      JOIN suppliers sup ON sup.id = p.supplier_id
      WHERE pi.lot_id = ?
      ORDER BY p.date ASC
    `).all(lotId) as any[];

    const sales = db.prepare(`
      SELECT s.id AS sale_id, s.receipt_number, s.date, s.document_type,
             s.customer_id,
             COALESCE(c.name, s.customer_name_snapshot) AS customer_name,
             c.phone AS customer_phone,
             ROUND(COALESCE(si.qty_base, si.quantity), 3) AS qty_base,
             ROUND(COALESCE(si.quantity_refunded, 0), 3) AS quantity_refunded,
             si.unit_price
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      LEFT JOIN customers c ON c.id = s.customer_id
      WHERE si.lot_id = ?
      ORDER BY s.date DESC
    `).all(lotId) as any[];

    const purchasedQty = round3(purchases.reduce((sum, row) => sum + (Number(row.qty_base) || 0), 0));
    const soldQty = round3(sales.reduce((sum, row) => sum + (Number(row.qty_base) || 0), 0));
    const refundedQty = round3(sales.reduce((sum, row) => sum + (Number(row.quantity_refunded) || 0), 0));

    res.json({
      generated_at: new Date().toISOString(),
      lot: {
        ...lot,
        remaining_qty: round3(Number(stock?.qty) || 0),
        remaining_value: round3(Number(stock?.value) || 0)
      },
      summary: {
        purchased_qty: purchasedQty,
        sold_qty: soldQty,
        refunded_qty: refundedQty,
        remaining_qty: round3(Number(stock?.qty) || 0),
        customers: new Set(sales.map(row => row.customer_id || '__COUNTER__')).size
      },
      purchases,
      sales
    });
  } catch (err: any) {
    console.error('Error generating lot recall report:', err);
    res.status(500).json({ error: 'Erreur lors de la traçabilité du lot.' });
  }
});

// ==========================================
// Shrinkage / losses by structured reason
// ==========================================

const SHRINKAGE_LABELS: Record<string, string> = {
  DAMAGED: 'Casse / endommagé',
  EXPIRED: 'Périmé',
  THEFT: 'Vol / démarque inconnue',
  COUNT_ERROR: 'Erreur de comptage',
  SAMPLE: 'Échantillon / dégustation',
  SUPPLIER_ERROR: 'Erreur fournisseur',
  OTHER: 'Autre'
};

function monthStartISO(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

reportsRouter.get('/shrinkage', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const today = businessDateISO();
    const from = normalizeFilterDay(req.query.from) || monthStartISO(today);
    const to = normalizeFilterDay(req.query.to) || today;
    if (from > to) {
      res.status(400).json({ error: 'La date de début doit précéder la date de fin.' });
      return;
    }

    const rows = db.prepare(`
      SELECT
        ia.id, ia.date, ia.sku_id, ia.quantity_delta, ia.reason_code, ia.reason,
        sk.code AS sku_code, sk.name AS sku_name,
        p.name AS product_name,
        sm.unit_cost, sm.total_cost
      FROM inventory_adjustments ia
      JOIN skus sk ON sk.id = ia.sku_id
      JOIN products p ON p.id = sk.product_id
      LEFT JOIN stock_moves sm
        ON sm.source_type = 'INVENTORY_ADJUSTMENT' AND sm.source_id = ia.id
      WHERE ia.quantity_delta < 0
        AND ia.reversed_at IS NULL
        AND date(ia.date) >= date(?)
        AND date(ia.date) <= date(?)
      ORDER BY ia.date DESC, ia.created_at DESC
    `).all(from, to) as any[];

    const details = rows.map(row => {
      const quantity = round3(Math.abs(Number(row.quantity_delta) || 0));
      const value = round3(Math.abs(Number(row.total_cost) || 0));
      return {
        id: row.id,
        date: row.date,
        sku_id: row.sku_id,
        sku_code: row.sku_code,
        sku_name: row.sku_name,
        product_name: row.product_name,
        quantity,
        value,
        reason_code: row.reason_code || 'OTHER',
        reason_label: SHRINKAGE_LABELS[row.reason_code] || SHRINKAGE_LABELS.OTHER,
        reason: row.reason
      };
    });

    const byCode = new Map<string, { reason_code: string; label: string; quantity: number; value: number; count: number }>();
    for (const row of details) {
      const current = byCode.get(row.reason_code) || {
        reason_code: row.reason_code,
        label: row.reason_label,
        quantity: 0,
        value: 0,
        count: 0
      };
      current.quantity = round3(current.quantity + row.quantity);
      current.value = round3(current.value + row.value);
      current.count += 1;
      byCode.set(row.reason_code, current);
    }

    res.json({
      generated_at: new Date().toISOString(),
      from,
      to,
      summary: {
        count: details.length,
        quantity: round3(details.reduce((sum, row) => sum + row.quantity, 0)),
        value: round3(details.reduce((sum, row) => sum + row.value, 0)),
        by_code: [...byCode.values()].sort((a, b) => b.value - a.value)
      },
      rows: details
    });
  } catch (err: any) {
    console.error('Error generating shrinkage report:', err);
    res.status(500).json({ error: 'Erreur lors du calcul des pertes et démarques.' });
  }
});


// ==========================================
// Replenishment: low stock + sales velocity
// ==========================================

reportsRouter.get('/replenishment', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const requestedDays = Number(req.query.days);
    const lookbackDays = Number.isFinite(requestedDays)
      ? Math.max(1, Math.min(365, Math.round(requestedDays)))
      : 30;
    const requestedCoverage = Number(req.query.coverage_days);
    const coverageDays = Number.isFinite(requestedCoverage)
      ? Math.max(1, Math.min(90, Math.round(requestedCoverage)))
      : 15;
    const today = businessDateISO();
    const from = addDaysISO(today, -lookbackDays);

    const rows = db.prepare(`
      SELECT
        s.id AS sku_id, s.code AS sku_code, s.name AS sku_name, s.variant_label,
        p.name AS product_name,
        COALESCE(st.qty, 0) AS stock_qty,
        COALESCE(inv.qty, 0) AS invoice_qty,
        COALESCE(lib.qty, 0) AS libre_qty,
        s.min_stock,
        s.cost_reference,
        COALESCE(velocity.qty, 0) AS sold_qty,
        lp.last_purchase_date,
        lp.supplier_name
      FROM skus s
      JOIN products p ON p.id = s.product_id
      LEFT JOIN (
        SELECT sku_id, ROUND(SUM(qty), 3) AS qty FROM stock_levels GROUP BY sku_id
      ) st ON st.sku_id = s.id
      LEFT JOIN (
        SELECT sku_id, ROUND(SUM(qty), 3) AS qty FROM stock_origin_levels
        WHERE origin = 'INVOICE' GROUP BY sku_id
      ) inv ON inv.sku_id = s.id
      LEFT JOIN (
        SELECT sku_id, ROUND(SUM(qty), 3) AS qty FROM stock_origin_levels
        WHERE origin = 'NO_INVOICE' GROUP BY sku_id
      ) lib ON lib.sku_id = s.id
      LEFT JOIN (
        SELECT
          si.sku_id,
          ROUND(SUM(
            CASE WHEN si.quantity > 0
              THEN COALESCE(si.qty_base, si.quantity) *
                   (si.quantity - COALESCE(si.quantity_refunded, 0)) / si.quantity
              ELSE 0 END
          ), 3) AS qty
        FROM sale_items si
        JOIN sales sa ON sa.id = si.sale_id
        WHERE sa.status != 'FULLY_REFUNDED'
          AND date(sa.date) >= date(?)
          AND date(sa.date) <= date(?)
          AND COALESCE(si.is_quick_add, 0) = 0
        GROUP BY si.sku_id
      ) velocity ON velocity.sku_id = s.id
      LEFT JOIN (
        SELECT pi.sku_id, pu.date AS last_purchase_date, sup.name AS supplier_name,
               ROW_NUMBER() OVER (PARTITION BY pi.sku_id ORDER BY pu.date DESC, pu.created_at DESC) AS rn
        FROM purchase_items pi
        JOIN purchases pu ON pu.id = pi.purchase_id
        JOIN suppliers sup ON sup.id = pu.supplier_id
        WHERE pu.voided_at IS NULL
      ) lp ON lp.sku_id = s.id AND lp.rn = 1
      WHERE s.track_stock = 1 AND s.active = 1
      ORDER BY p.name ASC, s.variant_label ASC, s.code ASC
    `).all(from, today) as any[];

    const lowStock = rows
      .map(row => {
        const stock = round3(Number(row.stock_qty) || 0);
        const minStock = round3(Number(row.min_stock) || 0);
        const soldQty = round3(Number(row.sold_qty) || 0);
        const dailyVelocity = round3(soldQty / lookbackDays);
        const daysOfCover = dailyVelocity > 0 ? round3(stock / dailyVelocity) : null;
        const suggested = Math.max(0, Math.ceil(round3(dailyVelocity * coverageDays - stock)));
        return {
          sku_id: row.sku_id,
          sku_code: row.sku_code,
          sku_name: row.sku_name,
          variant_label: row.variant_label ?? null,
          product_name: row.product_name,
          stock_qty: stock,
          invoice_qty: round3(Number(row.invoice_qty) || 0),
          libre_qty: round3(Number(row.libre_qty) || 0),
          min_stock: minStock,
          sold_qty: soldQty,
          daily_velocity: dailyVelocity,
          days_of_cover: daysOfCover,
          suggested_qty: suggested,
          cost_reference: round3(Number(row.cost_reference) || 0),
          suggested_value: round3(suggested * (Number(row.cost_reference) || 0)),
          last_purchase_date: row.last_purchase_date ?? null,
          supplier_name: row.supplier_name ?? null
        };
      })
      .filter(row => row.stock_qty <= row.min_stock)
      .sort((a, b) => {
        const coverA = a.days_of_cover === null ? Number.POSITIVE_INFINITY : a.days_of_cover;
        const coverB = b.days_of_cover === null ? Number.POSITIVE_INFINITY : b.days_of_cover;
        if (coverA !== coverB) return coverA - coverB;
        return a.product_name.localeCompare(b.product_name);
      });

    const supplierMap = new Map<string, {
      supplier_name: string;
      sku_count: number;
      suggested_qty: number;
      suggested_value: number;
      skus: any[];
    }>();
    for (const row of lowStock) {
      const key = row.supplier_name || 'Sans fournisseur';
      const group = supplierMap.get(key) || {
        supplier_name: key,
        sku_count: 0,
        suggested_qty: 0,
        suggested_value: 0,
        skus: [] as any[]
      };
      group.sku_count += 1;
      group.suggested_qty += row.suggested_qty;
      group.suggested_value = round3(group.suggested_value + row.suggested_value);
      group.skus.push({
        sku_id: row.sku_id,
        sku_code: row.sku_code,
        product_name: row.product_name,
        variant_label: row.variant_label,
        stock_qty: row.stock_qty,
        suggested_qty: row.suggested_qty,
        suggested_value: row.suggested_value,
        last_purchase_date: row.last_purchase_date
      });
      supplierMap.set(key, group);
    }
    const suppliers = [...supplierMap.values()].sort(
      (a, b) => b.suggested_value - a.suggested_value || a.supplier_name.localeCompare(b.supplier_name)
    );

    res.json({
      generated_at: new Date().toISOString(),
      today,
      from,
      to: today,
      days: lookbackDays,
      coverage_days: coverageDays,
      summary: {
        count: lowStock.length,
        stockouts: lowStock.filter(row => row.stock_qty <= 0).length,
        suggested_qty: lowStock.reduce((sum, row) => sum + row.suggested_qty, 0),
        suggested_value: round3(lowStock.reduce((sum, row) => sum + row.suggested_value, 0))
      },
      suppliers,
      rows: lowStock
    });
  } catch (err: any) {
    console.error('Error generating replenishment report:', err);
    res.status(500).json({ error: 'Erreur lors du calcul du réapprovisionnement.' });
  }
});
