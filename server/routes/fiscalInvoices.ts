import { Router, type Request, type Response } from 'express';
import { getDb } from '../db/index.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { actorFromContext } from '../services/auditLog.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import {
  FiscalInvoiceError,
  cancelFiscalInvoice,
  createFiscalInvoice,
  getFiscalInvoice,
  listFiscalInvoices
} from '../services/fiscalInvoiceService.js';

export const fiscalInvoicesRouter = Router();
fiscalInvoicesRouter.use(requireAdmin);

function fail(res: Response, err: any): void {
  if (err instanceof FiscalInvoiceError) {
    res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return;
  }
  console.error('[fiscal-invoices]', err);
  res.status(500).json({ error: 'Erreur lors du traitement de la facture.' });
}

// POST /api/fiscal-invoices - deferred/partial invoice from a ticket
fiscalInvoicesRouter.post('/', (req: Request, res: Response) => {
  const db = getDb();
  const idem = beginIdempotentRequest(db, req, res, 'FISCAL_INVOICE');
  if (idem.kind === 'REPLAYED') return;
  try {
    const invoice = createFiscalInvoice(db, {
      sale_id: String(req.body?.sale_id || ''),
      date: req.body?.date ? String(req.body.date) : null,
      customer_id: req.body?.customer_id ?? null,
      items: Array.isArray(req.body?.items) ? req.body.items : [],
      timbre: req.body?.timbre ?? null,
      requestId: idem.kind === 'CLAIMED' ? idem.requestId : null,
      actor: {
        ...actorFromContext(req.auth),
        role: 'ADMIN'
      }
    });
    res.status(201).json(invoice);
  } catch (err) {
    fail(res, err);
  }
});

// GET /api/fiscal-invoices - legal list (admin)
fiscalInvoicesRouter.get('/', (req: Request, res: Response) => {
  try {
    res.json(listFiscalInvoices(getDb(), {
      from: req.query.from ? String(req.query.from) : null,
      to: req.query.to ? String(req.query.to) : null,
      customer_id: req.query.customer_id ? String(req.query.customer_id) : null,
      status: req.query.status ? String(req.query.status) : null,
      sale_id: req.query.sale_id ? String(req.query.sale_id) : null
    }));
  } catch (err) {
    fail(res, err);
  }
});

// POST /api/fiscal-invoices/global - parked until the owner/accountant confirms
// the daily global invoice policy. Explicit guard, never a silent no-op.
fiscalInvoicesRouter.post('/global', (_req: Request, res: Response) => {
  res.status(501).json({
    error: 'La facture globale journalière n’est pas activée. Elle reste une décision du propriétaire et de l’expert-comptable.',
    code: 'GLOBAL_INVOICE_PARKED'
  });
});

fiscalInvoicesRouter.get('/:id', (req: Request, res: Response) => {
  try {
    res.json(getFiscalInvoice(getDb(), req.params.id));
  } catch (err) {
    fail(res, err);
  }
});

// POST /api/fiscal-invoices/:id/cancel - admin-only, audited, never renumbered
fiscalInvoicesRouter.post('/:id/cancel', (req: Request, res: Response) => {
  try {
    const invoice = cancelFiscalInvoice(
      getDb(),
      req.params.id,
      String(req.body?.reason || ''),
      actorFromContext(req.auth)
    );
    res.json(invoice);
  } catch (err) {
    fail(res, err);
  }
});
