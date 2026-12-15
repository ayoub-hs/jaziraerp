import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb, isUniqueViolation } from '../db/index.js';
import { round3, addMoney } from '../utils/money.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { getSkuStock, recordStockMove } from '../services/stockLedgerService.js';
import { createSale, SaleError } from '../services/saleService.js';
import { closeRegisterSession, RegisterCloseError } from '../services/registerCloseService.js';
import { requirePastTimestamp } from '../utils/validation.js';
import { findCompletedRequest } from '../services/idempotencyService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { calculateSessionExpectedCash, cashOutNeedsApproval } from '../services/registerService.js';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import { consumeApprovalGrant, offlineCorrectionEntityHash, ApprovalError } from '../services/approvalService.js';
import { readGeneralSettings } from './settings.js';
import {
  listOpenSessionSummaries,
  listPosContainerTypes,
  listPosCustomers
} from '../services/posBootstrapService.js';
import { listPosCatalogueProducts, listPosCatalogueSnapshot } from '../services/posCatalogueService.js';
import { resolveActiveLocationId } from '../services/stockLedgerService.js';

export const syncRouter = Router();

// GET /api/sync/pull - pull the sellable catalogue for local replication.
// Anonymous callers receive catalogue-only data (T38/D11: names and prices,
// but no stock quantities). Customers, container types and the open-session
// summary require a valid cashier/device session, and the session summary
// never carries opening float, expected cash or variance.
syncRouter.get('/pull', (req: Request, res: Response) => {
  const db = getDb();

  const locationId = resolveActiveLocationId(db, req.query.location_id);
  let products = listPosCatalogueSnapshot(db, locationId);
  if (!req.auth) {
    products = products.map((product: any) => ({
      ...product,
      skus: (product.skus || []).map((sku: any) => {
        const { stock_quantity, stock_invoice_quantity, stock_libre_quantity, min_stock, ...rest } = sku;
        return rest;
      })
    }));
  }
  const payload: Record<string, unknown> = {
    location_id: locationId,
    products,
    server_time: new Date().toISOString()
  };

  if (req.auth) {
    payload.customers = listPosCustomers(db);
    payload.container_types = listPosContainerTypes(db);
    payload.open_sessions = listOpenSessionSummaries(db);
  }

  res.json(payload);
});

// GET /api/sync/delta?since=ISO - changed catalogue/customers/settings since
// the last pull. It is authenticated because it includes customer balances.
syncRouter.get('/delta', requireSession, (req: Request, res: Response) => {
  const db = getDb();
  const rawSince = String(req.query.since || '').trim();
  let since: string | null = null;
  if (rawSince) {
    const parsed = Date.parse(rawSince);
    if (Number.isNaN(parsed)) {
      res.status(400).json({ error: 'since doit être une date ISO valide.', code: 'INVALID_SINCE' });
      return;
    }
    since = new Date(parsed).toISOString();
  }

  const locationId = resolveActiveLocationId(db, req.query.location_id);
  const products = since
    ? listPosCatalogueProducts(db, (db.prepare(`
        SELECT DISTINCT pm.id
        FROM products pm
        LEFT JOIN skus s ON s.product_id = pm.id
        WHERE pm.updated_at > ? OR s.updated_at > ?
      `).all(since, since) as Array<{ id: string }>).map(row => row.id), locationId)
    : listPosCatalogueSnapshot(db, locationId);

  const customerIds = since
    ? new Set((db.prepare('SELECT id FROM customers WHERE updated_at > ?').all(since) as Array<{ id: string }>).map(row => row.id))
    : null;
  const customers = listPosCustomers(db).filter(customer => !customerIds || customerIds.has(customer.id));

  res.json({
    since,
    server_time: new Date().toISOString(),
    products,
    customers,
    container_types: listPosContainerTypes(db),
    open_sessions: listOpenSessionSummaries(db),
    settings: readGeneralSettings(db)
  });
});

// POST /api/sync/flush - execute queued offline operations in SQLite
// A failed queue item lives in the device's IndexedDB, not in SQLite. Voiding
// it is an audited admin decision so a completed sale cannot silently vanish
// from the review queue without a reason.
syncRouter.post('/review/void', requireAdmin, (req: Request, res: Response) => {
  const tempClientId = String(req.body?.temp_client_id || '').trim();
  const actionType = String(req.body?.action_type || '').trim();
  const reason = String(req.body?.reason || '').trim();
  if (!tempClientId || reason.length < 3) {
    res.status(400).json({ error: 'temp_client_id et un motif de 3 caractères minimum sont requis.' });
    return;
  }
  writeAudit(getDb(), actorFromContext(req.auth), {
    action: 'SYNC_REVIEW_VOIDED',
    entity_type: 'SYNC_QUEUE',
    entity_id: tempClientId,
    metadata: { action_type: actionType || null, reason }
  });
  res.json({ success: true, temp_client_id: tempClientId });
});

// POST /api/sync/review/correct - a rejected offline operation is corrected
// and resubmitted as a NEW linked record (the original stays in the device
// queue, superseded). The correction itself is audited here, before the
// client restores the original optimistic effects and re-queues the corrected
// sale. A cashier needs a single-use OFFLINE_SALE_CORRECTION manager grant
// bound to both ids; ADMIN/MANAGER sessions correct directly.
syncRouter.post('/review/correct', requireSession, (req: Request, res: Response) => {
  const tempClientId = String(req.body?.temp_client_id || '').trim();
  const newClientRequestId = String(req.body?.new_client_request_id || '').trim();
  if (!tempClientId || !newClientRequestId) {
    res.status(400).json({ error: 'temp_client_id et new_client_request_id sont requis.' });
    return;
  }
  const role = String((req as any).auth?.role || '').toUpperCase();
  const isSupervisor = role === 'ADMIN' || role === 'MANAGER';
  const entityHash = offlineCorrectionEntityHash(tempClientId, newClientRequestId);
  const db = getDb();
  try {
    db.transaction(() => {
      let approver: { id: string; name: string; role: string } | null = null;
      if (!isSupervisor) {
        const token = String(req.body?.approval_token || '').trim();
        if (!token) {
          const denied: any = new ApprovalError(
            403,
            'Cette correction requiert l’approbation d’un responsable ou d’un administrateur.',
            'APPROVAL_REQUIRED'
          );
          denied.entity_hash = entityHash;
          throw denied;
        }
        const grant = consumeApprovalGrant(db, {
          token,
          scopes: ['OFFLINE_SALE_CORRECTION'],
          entityHash,
          cashierId: (req as any).auth?.cashier_id ?? null
        });
        approver = { id: grant.approver_id, name: grant.approver_name, role: grant.approver_role };
      }
      writeAudit(db, actorFromContext((req as any).auth), {
        action: 'SYNC_REVIEW_CORRECTED',
        entity_type: 'SYNC_QUEUE',
        entity_id: tempClientId,
        metadata: {
          corrected_new_request_id: newClientRequestId,
          original_error: String(req.body?.original_error || '').slice(0, 300) || null,
          approver
        }
      });
    })();
  } catch (err: any) {
    res.status(err.status || 403).json({
      error: err.message || 'Correction refusée.',
      code: err.code || 'APPROVAL_REQUIRED',
      ...(err.entity_hash ? { entity_hash: err.entity_hash } : {})
    });
    return;
  }
  res.json({ success: true, temp_client_id: tempClientId, new_client_request_id: newClientRequestId });
});

syncRouter.post('/flush', (req: Request, res: Response) => {
  const { operations = [] } = req.body;

  if (!Array.isArray(operations) || operations.length === 0) {
    res.json({ success: true, processed_count: 0, reconciled: [] });
    return;
  }

  const db = getDb();
  const shopNameRow: any = db.prepare("SELECT value FROM settings WHERE key = 'shop_name'").get();
  const shopName = shopNameRow?.value || DEFAULT_SHOP_NAME;
  const now = new Date().toISOString();
  const reconciled: any[] = [];
  const failed: any[] = [];

  for (const op of operations) {
    const { temp_client_id, action_type, payload } = op;

    {
      const opTx = db.transaction(() => {
        if (action_type === 'SALE') {
          const clientId = temp_client_id || payload?.temp_client_id;
          // Cross-path replay: the client may have queued after an online
          // request committed but the HTTP response was lost. The online key is
          // carried in payload.client_request_id.
          const crossPathId = payload?.client_request_id;
          if (crossPathId) {
            const byIntent: any = db.prepare(
              'SELECT id, receipt_number FROM sales WHERE client_request_id = ?'
            ).get(crossPathId);
            if (byIntent) {
              reconciled.push({
                temp_client_id: clientId,
                action_type: 'SALE',
                server_id: byIntent.id,
                receipt_number: byIntent.receipt_number,
                status: 'SYNCED'
              });
              return;
            }
            // The same request id can already be a sale written by the online
            // catalogue-v2 path when its HTTP response was lost after commit.
            const onlineSale: any = db.prepare(
              'SELECT id, receipt_number FROM sales WHERE synced_from_client_id = ?'
            ).get(crossPathId);
            if (onlineSale) {
              reconciled.push({
                temp_client_id: clientId,
                action_type: 'SALE',
                server_id: onlineSale.id,
                receipt_number: onlineSale.receipt_number,
                status: 'SYNCED'
              });
              return;
            }
            const completed = findCompletedRequest(db, crossPathId, 'SALE');
            if (completed) {
              const completedSaleId = completed.body?.sale_id || completed.body?.id || completed.resourceId;
              reconciled.push({
                temp_client_id: clientId,
                action_type: 'SALE',
                server_id: completedSaleId,
                receipt_number: completed.body?.receipt_number,
                status: 'SYNCED'
              });
              return;
            }
          }
          if (clientId) {
            const existingSale: any = db.prepare('SELECT id, receipt_number FROM sales WHERE synced_from_client_id = ?').get(clientId);
            if (existingSale) {
              reconciled.push({
                temp_client_id: clientId,
                action_type: 'SALE',
                server_id: existingSale.id,
                receipt_number: existingSale.receipt_number,
                status: 'SYNCED'
              });
              return;
            }
          }

          const walletAmount = round3(Number(payload.wallet_paid) || 0);
          if (walletAmount > 0) {
            if (!payload.customer_id) {
              failed.push({
                temp_client_id,
                action_type: 'SALE',
                reason: 'INSUFFICIENT_WALLET'
              });
              return;
            }
            const customer: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(payload.customer_id);
            const currentBalance = round3(customer?.wallet_balance || 0);
            if (!customer || currentBalance < walletAmount) {
              failed.push({
                temp_client_id,
                action_type: 'SALE',
                reason: 'INSUFFICIENT_WALLET'
              });
              return;
            }
          }

        const failSale = (reason: string, code?: string) => {
          failed.push({ temp_client_id, action_type: 'SALE', reason, ...(code ? { code } : {}) });
          return;
        };

        const date = payload?.date || op.created_at || now;
        if (String(payload?.document_type || 'TICKET').toUpperCase() === 'FACTURE') {
          failed.push({
            temp_client_id,
            action_type: 'SALE',
            reason: 'FACTURE_ONLINE_ONLY',
            code: 'FACTURE_ONLINE_ONLY'
          });
          return;
        }
        if (payload?.date !== undefined && payload?.date !== null && payload?.date !== '') {
          const parsedTime = Date.parse(String(payload.date));
          if (Number.isNaN(parsedTime)) {
            failSale('Date de vente invalide ou illisible');
            return;
          }
          // T2: a future-dated completed sale is preserved and flagged by
          // createSale (SYNC_FUTURE_DATED beyond a 5-minute clock skew); only
          // an unreadable date is rejected here as malformed.
        }
        try {
          const sale = createSale(
            db,
            {
              session_id: payload.session_id || null,
              customer_id: payload.customer_id || null,
              date,
              items: (payload.items || []).map((item: any) => ({
                sku_id: item.sku_id,
                uom_id: item.uom_id,
                is_quick_add: item.is_quick_add,
                quick_add_name: item.quick_add_name,
                name: item.name,
                description: item.description,
                pack_multiplier: item.pack_multiplier,
                quantity: item.quantity,
                unit_price: item.unit_price,
                discount_amount: item.discount_amount,
                loan_container: item.loan_container,
                container_type_id: item.container_type_id,
                stock_origin: item.stock_origin,
                stock_invoice_qty_base: item.stock_invoice_qty_base,
                stock_libre_qty_base: item.stock_libre_qty_base,
                product_name_snapshot: item.product_name_snapshot,
                size_label_snapshot: item.size_label_snapshot,
                pack_label_snapshot: item.pack_label_snapshot,
                barcode_snapshot: item.barcode_snapshot
              })),
              customer_snapshot: payload.customer_snapshot || null,
              shop_snapshot: payload.shop_snapshot || null,
              location_id: payload.location_id || null,
              total_discount: payload.total_discount,
              cash_paid: payload.cash_paid,
              cash_tendered: payload.cash_tendered,
              check_paid: payload.check_paid,
              card_paid: payload.card_paid,
              wallet_paid: payload.wallet_paid,
              credit_amount: payload.credit_amount,
              traite_paid: payload.traite_paid,
              transfer_paid: payload.transfer_paid,
              check_number: payload.check_number,
              check_bank: payload.check_bank,
              cheque_reference: payload.cheque_reference || null,
              card_reference: payload.card_reference,
              traite_number: payload.traite_number,
              traite_bank: payload.traite_bank,
              traite_due_date: payload.traite_due_date,
              transfer_reference: payload.transfer_reference,
              transfer_bank: payload.transfer_bank,
              cashier_id: payload.cashier_id || null,
              synced_from_client_id: temp_client_id || null,
              client_request_id: payload.client_request_id || null,
              tax_snapshot: payload.tax_snapshot || null,
              device_id: payload.device_id || null,
              receipt_number: payload.receipt_number || null,
              document_type: payload.document_type || 'TICKET',
              is_export: payload.is_export ? 1 : 0,
              export_reference: payload.export_reference || null,
              vat_retention_override: payload.vat_retention_override || 'AUTO',
              cash_rounding_mode: payload.cash_rounding_mode || null
            },
            {
              mode: 'SYNC',
              allowMissingSession: true,
              allowClosedSession: true,
              allowLateOffline: true,
              allowOfflinePolicy: true,
              allowDeliveryFee: true,
              shopName,
              actorRole: req.auth?.role ?? 'CASHIER',
              actorName: req.auth?.cashier_name,
              actorSessionId: req.auth?.session_id,
              actorCashierId: req.auth?.cashier_id
            }
          );

          if (clientId) {
            db.prepare('INSERT OR IGNORE INTO sync_processed (client_id, action_type, processed_at) VALUES (?, ?, ?)')
              .run(clientId, 'SALE', now);
          }

          reconciled.push({
            temp_client_id,
            action_type: 'SALE',
            server_id: sale.sale_id,
            receipt_number: sale.receipt_number,
            ticket_number: sale.debt_ticket?.ticket_number,
            negative_stock_items: sale.negative_stock_items,
            status: 'SYNCED'
          });
        } catch (err) {
          if (err instanceof SaleError) {
            failSale(err.body?.error || err.message, err.body?.code);
            return;
          }
          throw err;
        }
      } else if (action_type === 'REGISTER_CLOSE') {
        const clientId = temp_client_id || payload?.temp_client_id;
        if (clientId) {
          const already: any = db.prepare('SELECT client_id FROM sync_processed WHERE client_id = ?').get(clientId);
          if (already) {
            reconciled.push({
              temp_client_id: clientId,
              action_type: 'REGISTER_CLOSE',
              status: 'SYNCED',
              already_closed: true
            });
            return;
          }
        }

        let closeDate: string | undefined;
        if (payload?.date !== undefined && payload?.date !== null && payload?.date !== '') {
          try {
            closeDate = requirePastTimestamp(payload.date, 'date de clôture') ?? undefined;
          } catch (err: any) {
            failed.push({
              temp_client_id,
              action_type: 'REGISTER_CLOSE',
              reason: err.message
            });
            return;
          }
        }

        try {
          const result = closeRegisterSession(db, {
            sessionId: String(payload?.session_id || ''),
            countedCash: payload?.counted_cash,
            notes: payload?.notes,
            date: closeDate,
            allowLateClose: true,
            actor: actorFromContext(req.auth)
          });
          if (clientId) {
            db.prepare('INSERT OR IGNORE INTO sync_processed (client_id, action_type, processed_at) VALUES (?, ?, ?)')
              .run(clientId, 'REGISTER_CLOSE', now);
          }
          reconciled.push({
            temp_client_id,
            action_type: 'REGISTER_CLOSE',
            server_id: result.session.id,
            session_number: result.session.session_number,
            expected_cash: result.session.expected_cash,
            difference: result.session.difference,
            status: 'SYNCED'
          });
        } catch (err) {
          if (err instanceof RegisterCloseError) {
            if (err.code === 'ALREADY_CLOSED') {
              if (clientId) {
                db.prepare('INSERT OR IGNORE INTO sync_processed (client_id, action_type, processed_at) VALUES (?, ?, ?)')
                  .run(clientId, 'REGISTER_CLOSE', now);
              }
              reconciled.push({
                temp_client_id,
                action_type: 'REGISTER_CLOSE',
                status: 'SYNCED',
                already_closed: true
              });
              return;
            }
            failed.push({
              temp_client_id,
              action_type: 'REGISTER_CLOSE',
              reason: err.message
            });
            return;
          }
          throw err;
        }
      } else if (action_type === 'CASH_MOVEMENT') {
        const clientId = temp_client_id || payload?.temp_client_id;
        // Cross-path replay after a lost online response.
        const crossPathId = payload?.client_request_id;
        if (crossPathId) {
          const completed = findCompletedRequest(db, crossPathId, 'CASH_MOVEMENT');
          if (completed) {
            reconciled.push({
              temp_client_id: clientId,
              action_type: 'CASH_MOVEMENT',
              server_id: completed.resourceId,
              status: 'SYNCED'
            });
            return;
          }
        }
        if (clientId) {
          const already: any = db.prepare('SELECT client_id FROM sync_processed WHERE client_id = ?').get(clientId);
          if (already) {
            reconciled.push({
              temp_client_id: clientId,
              action_type: 'CASH_MOVEMENT',
              status: 'SYNCED'
            });
            return;
          }
        }

        const failMovement = (reason: string) => {
          failed.push({ temp_client_id, action_type: 'CASH_MOVEMENT', reason });
          return;
        };
        // Same rules as online POST /api/register/movement: never trust type,
        // amount, or session from the queued payload.
        if (payload.type !== 'CASH_IN' && payload.type !== 'CASH_OUT') {
          failMovement('type doit être CASH_IN ou CASH_OUT');
          return;
        }
        const movAmountRaw = Number(payload.amount);
        if (!Number.isFinite(movAmountRaw)) {
          failMovement('amount doit être un nombre fini');
          return;
        }
        const movAmount = round3(movAmountRaw);
        if (movAmount <= 0) {
          failMovement('amount doit être supérieur à zéro');
          return;
        }
        if (!payload.reason || String(payload.reason).trim().length === 0) {
          failMovement('reason est requis');
          return;
        }
        let movDate: string;
        try {
          movDate = requirePastTimestamp(payload.date, 'date du mouvement') ?? now;
        } catch (err: any) {
          failMovement(err.message);
          return;
        }

        try {
          ensurePeriodOpen(db, movDate);
        } catch (err) {
          if (err instanceof FiscalPeriodError) {
            failMovement(err.message);
            return;
          }
          throw err;
        }
        const movSession: any = payload.session_id
          ? db.prepare('SELECT id, status FROM register_sessions WHERE id = ?').get(payload.session_id)
          : null;
        if (!movSession) {
          failMovement(`Session introuvable : ${payload.session_id}`);
          return;
        }
        if (movSession.status !== 'OPEN') {
          failMovement('Impossible d’enregistrer un mouvement de caisse sur une session clôturée');
          return;
        }
        // T4: offline movements are attributed and flagged, never gated —
        // the sale already happened on the device. The cumulative check runs
        // before the insert (inside this op transaction) to price the flag.
        const movCashierId = payload.cashier_id ? String(payload.cashier_id) : (req.auth?.cashier_id ?? null);
        const movEvaluation = payload.type === 'CASH_OUT' && movCashierId
          ? cashOutNeedsApproval(db, { sessionId: payload.session_id, cashierId: movCashierId, amount: movAmount })
          : null;
        const movId = crypto.randomUUID();
        db.prepare(`
          INSERT INTO register_cash_movements (id, session_id, date, type, amount, reason, cashier_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          movId,
          payload.session_id,
          movDate,
          payload.type,
          movAmount,
          String(payload.reason).trim(),
          movCashierId,
          now
        );
        if (payload.type === 'CASH_OUT') {
          const flagActor = {
            session_id: req.auth?.session_id ?? null,
            cashier_id: req.auth?.cashier_id ?? null,
            cashier_name: req.auth?.cashier_name || 'Système',
            role: req.auth?.role || 'CASHIER',
            device_id: payload.device_id ? String(payload.device_id) : null,
            register_session_id: payload.session_id
          } as any;
          if (movEvaluation?.needed) {
            writeAudit(db, flagActor, {
              action: 'SYNC_CASH_OUT_OVER_THRESHOLD',
              entity_type: 'REGISTER_CASH_MOVEMENT',
              entity_id: movId,
              severity: 'WARNING',
              exception_type: 'SYNC_CASH_OUT_OVER_THRESHOLD',
              metadata: {
                amount: movAmount,
                cumulative_unapproved_before: movEvaluation.cumulativeUnapproved,
                threshold: movEvaluation.threshold,
                claimed_cashier_id: payload.cashier_id ? String(payload.cashier_id) : null,
                authenticated_cashier_id: req.auth?.cashier_id ?? null
              }
            });
          }
          const expectedAfter = calculateSessionExpectedCash(db, payload.session_id).expected_cash;
          if (expectedAfter < 0) {
            writeAudit(db, flagActor, {
              action: 'CASH_OUT_EXCEEDS_EXPECTED',
              entity_type: 'REGISTER_CASH_MOVEMENT',
              entity_id: movId,
              severity: 'CRITICAL',
              exception_type: 'CASH_OUT_EXCEEDS_EXPECTED',
              metadata: {
                amount: movAmount,
                expected_before: round3(expectedAfter + movAmount),
                expected_after: expectedAfter,
                cashier_id: movCashierId,
                approved: false,
                offline: true
              }
            });
          }
        }

        if (clientId) {
          db.prepare('INSERT OR IGNORE INTO sync_processed (client_id, action_type, processed_at) VALUES (?, ?, ?)').run(clientId, 'CASH_MOVEMENT', now);
        }

        reconciled.push({
          temp_client_id,
          action_type: 'CASH_MOVEMENT',
          server_id: movId,
          status: 'SYNCED'
        });
      } else if (action_type === 'CONTAINER_TRANSACTION') {
        const clientId = temp_client_id || payload?.temp_client_id;
        const containerCrossPathId = payload?.client_request_id;
        if (containerCrossPathId) {
          const completed = findCompletedRequest(db, containerCrossPathId, 'CONTAINER_TRANSACTION');
          if (completed) {
            reconciled.push({
              temp_client_id: clientId,
              action_type: 'CONTAINER_TRANSACTION',
              server_id: completed.resourceId,
              status: 'SYNCED'
            });
            return;
          }
        }
        if (clientId) {
          const already: any = db.prepare('SELECT client_id FROM sync_processed WHERE client_id = ?').get(clientId);
          if (already) {
            reconciled.push({
              temp_client_id: clientId,
              action_type: 'CONTAINER_TRANSACTION',
              status: 'SYNCED'
            });
            return;
          }
        }

        const failContainer = (reason: string) => {
          failed.push({
            temp_client_id,
            action_type: 'CONTAINER_TRANSACTION',
            reason
          });
        };

        const { customer_id, container_type_id, action, quantity, notes, correction } = payload || {};

        if (!customer_id || !container_type_id || !action || !quantity) {
          failContainer('customer_id, container_type_id, action et quantity sont requis.');
          return;
        }

        if (action !== 'GIVE' && action !== 'RETURN') {
          failContainer('action doit être GIVE ou RETURN');
          return;
        }

        const numQty = Number(quantity);
        const qty = parseInt(quantity, 10);
        if (isNaN(qty) || qty <= 0 || !Number.isInteger(numQty)) {
          failContainer('quantity doit être un entier positif');
          return;
        }

        const notesText = notes ? String(notes).trim() : '';
        if (correction && notesText.length === 0) {
          failContainer('Une correction de contenant exige un motif (notes).');
          return;
        }
        const finalNotes = correction ? `[CORRECTION] ${notesText}` : notesText;

        let containerDate: string;
        try {
          containerDate = requirePastTimestamp(payload.date || op.created_at, 'date de la transaction') ?? now;
        } catch (err: any) {
          failContainer(err.message);
          return;
        }

        try {
          ensurePeriodOpen(db, containerDate);
        } catch (err) {
          if (err instanceof FiscalPeriodError) {
            failContainer(err.message);
            return;
          }
          throw err;
        }

        const customer: any = db.prepare('SELECT id FROM customers WHERE id = ?').get(customer_id);
        if (!customer) {
          failContainer('Client introuvable');
          return;
        }

        const containerType: any = db.prepare('SELECT id FROM container_types WHERE id = ?').get(container_type_id);
        if (!containerType) {
          failContainer('Type de contenant introuvable');
          return;
        }

        const txId = crypto.randomUUID();

        // RETURN above the customer's owed count is rejected unless correction=true.
        if (action === 'RETURN' && !correction) {
          const loanRow: any = db.prepare(
            'SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ? AND container_type_id = ?'
          ).get(customer_id, container_type_id);
          const owed = loanRow ? Number(loanRow.quantity_owed) || 0 : 0;
          if (qty > owed) {
            failContainer(`La quantité retournée (${qty}) dépasse le nombre dû par le client (${owed})`);
            return;
          }
        }

        db.prepare(`
          INSERT INTO container_transactions (id, date, customer_id, container_type_id, action, quantity, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(txId, containerDate, customer_id, container_type_id, action, qty, finalNotes, now);

        if (action === 'GIVE') {
          db.prepare('UPDATE container_types SET stock_quantity = stock_quantity - ? WHERE id = ?').run(qty, container_type_id);
          db.prepare(`
            INSERT INTO customer_container_loans (id, customer_id, container_type_id, quantity_owed)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(customer_id, container_type_id)
            DO UPDATE SET quantity_owed = quantity_owed + excluded.quantity_owed
          `).run(crypto.randomUUID(), customer_id, container_type_id, qty);
        } else if (action === 'RETURN') {
          db.prepare('UPDATE container_types SET stock_quantity = stock_quantity + ? WHERE id = ?').run(qty, container_type_id);
          db.prepare(`
            INSERT INTO customer_container_loans (id, customer_id, container_type_id, quantity_owed)
            VALUES (?, ?, ?, 0)
            ON CONFLICT(customer_id, container_type_id)
            DO UPDATE SET quantity_owed = MAX(0, quantity_owed - ?)
          `).run(crypto.randomUUID(), customer_id, container_type_id, qty);
        }

        if (clientId) {
          db.prepare('INSERT OR IGNORE INTO sync_processed (client_id, action_type, processed_at) VALUES (?, ?, ?)').run(clientId, 'CONTAINER_TRANSACTION', now);
        }

        reconciled.push({
          temp_client_id,
          action_type: 'CONTAINER_TRANSACTION',
          server_id: txId,
          status: 'SYNCED'
        });
      } else if (action_type === 'PRICE_STOCK_EDIT') {
        if (req.auth?.role !== 'ADMIN') {
          failed.push({
            temp_client_id,
            action_type: 'PRICE_STOCK_EDIT',
            reason: 'La modification des prix et du stock hors ligne est réservée à l’administrateur.'
          });
          return;
        }
        const clientId = temp_client_id || payload?.temp_client_id;
        if (clientId) {
          const already: any = db.prepare('SELECT client_id FROM sync_processed WHERE client_id = ?').get(clientId);
          if (already) {
            reconciled.push({
              temp_client_id: clientId,
              action_type: 'PRICE_STOCK_EDIT',
              sku_id: payload?.sku_id,
              status: 'SYNCED'
            });
            return;
          }
        }

        const { sku_id, retail_price, wholesale_price, stock_quantity, stock_delta } = payload || {};
        if (!sku_id) {
          failed.push({ temp_client_id, action_type, reason: 'sku_id est requis' });
          return;
        }

        const currentSku: any = db.prepare('SELECT retail_price, wholesale_price FROM skus WHERE id = ?').get(sku_id);
        if (!currentSku) {
          failed.push({ temp_client_id, action_type, reason: `SKU introuvable : ${sku_id}` });
          return;
        }
        const currentQty = getSkuStock(db, sku_id);
        const currentProd = { ...currentSku, stock_quantity: currentQty };

        // Optimistic price check: the queued edit carries the price the operator
        // saw. If the server has moved on, reject so nobody silently undoes a
        // newer price.
        const priceConflicts: string[] = [];
        const baseChecks: Array<[string, string]> = [
          ['base_retail_price', 'retail_price'],
          ['base_wholesale_price', 'wholesale_price']
        ];
        for (const [baseField, currentField] of baseChecks) {
          const base = payload?.[baseField];
          if (base === undefined || base === null || base === '') continue;
          const baseNum = Number(base);
          if (!Number.isFinite(baseNum)) continue;
          if (round3(baseNum) !== round3(Number(currentProd[currentField]))) {
            priceConflicts.push(
              `${currentField} a changé (vu ${round3(baseNum).toFixed(3)} DT, actuel ${round3(Number(currentProd[currentField])).toFixed(3)} DT)`
            );
          }
        }
        if (priceConflicts.length > 0) {
          failed.push({
            temp_client_id,
            action_type,
            reason: `Édition obsolète : ${priceConflicts.join('; ')}`
          });
          return;
        }

        const MAX_STOCK_DELTA = 1_000_000;
        let movementDate = now;
        if (payload?.date !== undefined && payload?.date !== null && payload?.date !== '') {
          try {
            movementDate = requirePastTimestamp(payload.date, 'date de la modification') ?? now;
          } catch (err: any) {
            failed.push({ temp_client_id, action_type, reason: err.message });
            return;
          }
        }

        if (stock_delta !== undefined || stock_quantity !== undefined) {
          try {
            ensurePeriodOpen(db, movementDate);
          } catch (err) {
            if (err instanceof FiscalPeriodError) {
              failed.push({ temp_client_id, action_type, reason: err.message });
              return;
            }
            throw err;
          }
        }

        let parsedRetail: number | null = null;
        if (retail_price !== undefined) {
          const num = Number(retail_price);
          if (!Number.isFinite(num) || num < 0) {
            failed.push({ temp_client_id, action_type, reason: 'retail_price doit être un nombre fini positif ou nul' });
            return;
          }
          parsedRetail = round3(num);
        }

        let parsedWholesale: number | null = null;
        if (wholesale_price !== undefined) {
          const num = Number(wholesale_price);
          if (!Number.isFinite(num) || num < 0) {
            failed.push({ temp_client_id, action_type, reason: 'wholesale_price doit être un nombre fini positif ou nul' });
            return;
          }
          parsedWholesale = round3(num);
        }

        if (stock_delta !== undefined) {
          const num = Number(stock_delta);
          if (!Number.isFinite(num)) {
            failed.push({ temp_client_id, action_type, reason: 'stock_delta doit être un nombre fini' });
            return;
          }
          const delta = round3(num);
          if (Math.abs(delta) > MAX_STOCK_DELTA) {
            failed.push({
              temp_client_id,
              action_type,
              reason: `stock_delta ${delta} dépasse la limite de ±${MAX_STOCK_DELTA}`
            });
            return;
          }

          db.prepare(`
            UPDATE skus
            SET retail_price = COALESCE(?, retail_price),
                wholesale_price = COALESCE(?, wholesale_price),
                updated_at = ?
            WHERE id = ?
          `).run(parsedRetail, parsedWholesale, now, sku_id);

          if (delta !== 0) {
            recordStockMove(db, {
              skuId: sku_id,
              qtyBase: delta,
              moveType: 'SYNC_EDIT',
              sourceType: 'SYNC',
              sourceId: clientId || null,
              idempotencyKey: clientId ? `sync-price-stock:${clientId}` : null
            });
          }
        } else if (stock_quantity !== undefined) {
          // Legacy absolute payload for items already queued
          const num = Number(stock_quantity);
          if (!Number.isFinite(num)) {
            failed.push({ temp_client_id, action_type, reason: 'stock_quantity doit être un nombre fini' });
            return;
          }
          const parsedStock = num;
          const oldQty = Number(currentProd.stock_quantity) || 0;
          const delta = round3(parsedStock - oldQty);
          if (Math.abs(delta) > MAX_STOCK_DELTA) {
            failed.push({
              temp_client_id,
              action_type,
              reason: `Variation de stock ${delta} dépasse la limite de ±${MAX_STOCK_DELTA}`
            });
            return;
          }

          db.prepare(`
            UPDATE skus
            SET retail_price = COALESCE(?, retail_price),
                wholesale_price = COALESCE(?, wholesale_price),
                updated_at = ?
            WHERE id = ?
          `).run(parsedRetail, parsedWholesale, now, sku_id);

          if (delta !== 0) {
            recordStockMove(db, {
              skuId: sku_id,
              qtyBase: delta,
              moveType: 'SYNC_EDIT',
              sourceType: 'SYNC',
              sourceId: clientId || null,
              idempotencyKey: clientId ? `sync-price-stock:${clientId}` : null
            });
          }
        } else {
          // Price-only edit: no stock change and no inventory adjustments row
          db.prepare(`
            UPDATE skus
            SET retail_price = COALESCE(?, retail_price),
                wholesale_price = COALESCE(?, wholesale_price),
                updated_at = ?
            WHERE id = ?
          `).run(parsedRetail, parsedWholesale, now, sku_id);
        }

        if (clientId) {
          db.prepare('INSERT OR IGNORE INTO sync_processed (client_id, action_type, processed_at) VALUES (?, ?, ?)').run(clientId, 'PRICE_STOCK_EDIT', now);
        }

        reconciled.push({
          temp_client_id,
          action_type: 'PRICE_STOCK_EDIT',
          sku_id,
          status: 'SYNCED'
        });
      }
    });

    // Sequential numbers (receipt/ticket) are COUNT(*)+1: on a concurrent
    // clash, the tx aborts before any push, so re-running regenerates numbers.
    let flushed = false;
    for (let attempt = 0; attempt < 3 && !flushed; attempt++) {
      try {
        opTx();
        flushed = true;
      } catch (err: any) {
        if (isUniqueViolation(err) && attempt < 2) continue;
        failed.push({
          temp_client_id,
          action_type,
          reason: err.message || 'OP_FAILED'
        });
        break;
      }
    }
  }
}

// T37: a rejected operation must leave a server-side trace (the device queue
// is not the only copy). One audit per rejected temp id, deduped across
// retries of the same flush.
for (const failure of failed) {
  try {
    const already = db.prepare("SELECT 1 AS found FROM audit_log WHERE action = 'SYNC_REVIEW_REJECTED' AND entity_id = ?").get(failure.temp_client_id);
    if (!already) {
      writeAudit(db, actorFromContext((req as any).auth), {
        action: 'SYNC_REVIEW_REJECTED',
        entity_type: 'SYNC_QUEUE',
        entity_id: failure.temp_client_id,
        metadata: {
          action_type: failure.action_type || null,
          reason: String(failure.reason || '').slice(0, 300) || null,
          code: failure.code || null
        }
      });
    }
  } catch {
    // Audit is best-effort here: the flush response already carries the failure.
  }
}

res.json({
  success: true,
  processed_count: reconciled.length,
  reconciled,
  failed
});
});
