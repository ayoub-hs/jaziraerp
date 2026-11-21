import { Router, Request, Response } from 'express';
import { getDb, isUniqueViolation } from '../db/index.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { ValidationError } from '../utils/validation.js';
import { createClientOrder, OrderError } from '../services/clientOrderService.js';
import { verifyPortalToken } from '../services/portalTokenService.js';

export const portalIngestRouter = Router();

function extractPortalToken(req: Request): string | null {
  const header = req.get('x-portal-token');
  if (header) return header;
  const authorization = req.get('authorization');
  if (authorization?.toLowerCase().startsWith('bearer ')) {
    return authorization.slice(7);
  }
  return null;
}

function loadOrderWithItems(db: any, id: string): any {
  const order: any = db.prepare('SELECT * FROM client_orders WHERE id = ?').get(id);
  if (!order) return null;
  const items = db.prepare('SELECT * FROM client_order_items WHERE order_id = ? ORDER BY rowid ASC').all(id);
  return { ...order, items };
}

/**
 * Machine-to-machine ingest for a separate customer portal node.
 *
 * The portal owns its public UI and customer authentication; this endpoint only
 * accepts an authenticated, idempotent order. It never shares the SQLite file
 * and never touches stock or money: the order lands as NEW and the owner
 * confirms/converts it in the back-office.
 */
portalIngestRouter.post('/orders', (req: Request, res: Response) => {
  const db = getDb();

  if (!verifyPortalToken(extractPortalToken(req), db)) {
    res.status(401).json({
      error: 'Jeton portail invalide ou désactivé.',
      code: 'PORTAL_UNAUTHORIZED'
    });
    return;
  }

  const rawClientRequestId = req.body?.client_request_id;
  if (typeof rawClientRequestId !== 'string' || !rawClientRequestId.trim()) {
    res.status(400).json({ error: 'client_request_id est obligatoire pour une ingestion idempotente.' });
    return;
  }
  // Namespace the claim so a portal id can never collide with an admin/sale
  // request id in processed_requests.
  const requestId = `portal:${rawClientRequestId.trim()}`;
  req.body.client_request_id = requestId;

  const idem = beginIdempotentRequest(db, req, res, 'PORTAL_ORDER', 'portal-ingest');
  if (idem.kind === 'REPLAYED') return;
  const claimId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  try {
    const items = req.body?.items;
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
      res.status(400).json({ error: 'La commande doit contenir entre 1 et 100 articles.' });
      return;
    }

    const source = req.body?.source === 'RESELLER_PORTAL' ? 'RESELLER_PORTAL' : 'PUBLIC_WEB';
    const notes = req.body?.notes === undefined || req.body?.notes === null
      ? null
      : String(req.body.notes);
    if (notes && notes.length > 2000) {
      res.status(400).json({ error: 'Les notes de commande sont limitées à 2000 caractères.' });
      return;
    }
    const deliveryAddress = String(req.body?.delivery_address || '');
    if (deliveryAddress.length > 500) {
      res.status(400).json({ error: "L'adresse de livraison est limitée à 500 caractères." });
      return;
    }

    let customer: any = null;
    if (req.body?.customer_id) {
      customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(String(req.body.customer_id));
      if (!customer) {
        res.status(400).json({ error: 'Client introuvable.' });
        return;
      }
      if (customer.active === 0) {
        res.status(400).json({ error: 'Ce compte client est désactivé.' });
        return;
      }
    }

    const created = createClientOrder(db, {
      source,
      customer,
      customerName: req.body?.customer_name,
      customerPhone: req.body?.customer_phone,
      deliveryAddress,
      deliveryZoneId: req.body?.delivery_zone_id,
      items,
      paymentPreference: req.body?.payment_preference,
      loanContainersRequested: req.body?.loan_containers_requested,
      expectedDeliveryDate: req.body?.expected_delivery_date,
      notes,
      idempotencyKey: requestId,
      requestId: claimId
    });

    res.status(201).json(created);
  } catch (err: any) {
    if (err instanceof OrderError || err instanceof ValidationError) {
      res.status(err.status || 400).json({ error: err.message });
      return;
    }
    // A completed claim pruned from processed_requests must still not create a
    // duplicate order for the same portal request id.
    if (isUniqueViolation(err)) {
      const existing: any = db.prepare('SELECT id FROM client_orders WHERE idempotency_key = ?').get(requestId);
      if (existing) {
        res.status(200).json(loadOrderWithItems(db, existing.id));
        return;
      }
      res.status(409).json({ error: 'Commande déjà enregistrée pour cette clé idempotente.' });
      return;
    }
    console.error('[portalIngest:create error]', err);
    res.status(500).json({ error: 'Une erreur interne est survenue lors de la réception de la commande.' });
  }
});
