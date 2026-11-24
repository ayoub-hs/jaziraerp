import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb, isUniqueViolation } from '../db/index.js';
import { round3, addMoney } from '../utils/money.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { createSale, SaleError } from '../services/saleService.js';
import { closeRegisterSession, RegisterCloseError } from '../services/registerCloseService.js';
import { businessDateKey } from '../utils/businessDate.js';
import { requirePastTimestamp } from '../utils/validation.js';
import { findCompletedRequest } from '../services/idempotencyService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { requireAdmin } from '../middleware/adminGuard.js';

export const syncRouter = Router();

function generateReceiptNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `REC-${dateStr}-`;
  const countRow: any = db.prepare(`
    SELECT COUNT(*) as cnt FROM sales WHERE receipt_number LIKE ?
  `).get(`${prefix}%`);
  const seq = ((countRow?.cnt || 0) + 1).toString().padStart(4, '0');
  return `${prefix}${seq}`;
}

function generateTicketNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `TKT-${dateStr}-`;
  const countRow: any = db.prepare(`
    SELECT COUNT(*) as cnt FROM customer_debt_tickets WHERE ticket_number LIKE ?
  `).get(`${prefix}%`);
  const seq = ((countRow?.cnt || 0) + 1).toString().padStart(4, '0');
  return `${prefix}${seq}`;
}

// GET /api/sync/pull - pull master catalog and active state for local client replication
syncRouter.get('/pull', (req: Request, res: Response) => {
  const db = getDb();

  const products: any[] = db.prepare(`
    SELECT p.*,
      COALESCE(pf.name, p.name) as family_name,
      COALESCE(pf.category, p.category, 'General') as category,
      COALESCE(pf.type, p.type, 'RESALE') as product_type,
      CASE WHEN p.stock_quantity <= p.low_stock_threshold THEN 1 ELSE 0 END as is_low_stock
    FROM products p
    LEFT JOIN product_families pf ON p.family_id = pf.id
    WHERE p.active = 1 AND (p.family_id IS NULL OR pf.active = 1)
    ORDER BY COALESCE(pf.name, p.name) ASC, p.name ASC
  `).all();

  const allPackSizes: any[] = db.prepare(`
    SELECT * FROM product_pack_sizes ORDER BY multiplier ASC
  `).all();

  const packSizesByProduct = new Map<string, any[]>();
  for (const ps of allPackSizes) {
    let list = packSizesByProduct.get(ps.product_id);
    if (!list) {
      list = [];
      packSizesByProduct.set(ps.product_id, list);
    }
    list.push(ps);
  }

  const enrichedProducts = products.map((prod) => ({
    ...prod,
    pack_sizes: packSizesByProduct.get(prod.id) || []
  }));

  const customers: any[] = db.prepare('SELECT * FROM customers ORDER BY name ASC').all();
  const enrichedCustomers = customers.map((c) => {
    const debtSummary: any = db.prepare(`
      SELECT COALESCE(SUM(remaining_amount), 0) as total_debt, COUNT(*) as open_ticket_count
      FROM customer_debt_tickets
      WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    `).get(c.id);

    return {
      ...c,
      total_debt: round3(debtSummary?.total_debt || 0),
      open_ticket_count: debtSummary?.open_ticket_count || 0
    };
  });

  const containerTypes = db.prepare(`
    SELECT ct.*,
      COALESCE((SELECT SUM(ccl.quantity_owed) FROM customer_container_loans ccl WHERE ccl.container_type_id = ct.id), 0) as total_loaned_out
    FROM container_types ct
    ORDER BY ct.name ASC
  `).all();

  const openSessions = db.prepare("SELECT * FROM register_sessions WHERE status = 'OPEN'").all();
  const families = db.prepare("SELECT * FROM product_families WHERE active = 1 ORDER BY name ASC").all();

  res.json({
    products: enrichedProducts,
    customers: enrichedCustomers,
    container_types: containerTypes,
    open_sessions: openSessions,
    families: families,
    server_time: new Date().toISOString()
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

        const failSale = (reason: string) => {
          failed.push({ temp_client_id, action_type: 'SALE', reason });
          return;
        };

        const date = payload?.date || op.created_at || now;
        if (payload?.date !== undefined && payload?.date !== null && payload?.date !== '') {
          const parsedTime = Date.parse(String(payload.date));
          if (Number.isNaN(parsedTime)) {
            failSale('Date de vente invalide ou illisible');
            return;
          }
          if (parsedTime > Date.now() + 5 * 60 * 1000) {
            failSale('Date de vente dans le futur (> 5 min)');
            return;
          }
        }
        try {
          const sale = createSale(
            db,
            {
              session_id: payload.session_id || null,
              customer_id: payload.customer_id || null,
              date,
              items: (payload.items || []).map((item: any) => ({
                product_id: item.product_id,
                is_quick_add: item.is_quick_add,
                quick_add_name: item.quick_add_name,
                name: item.name,
                description: item.description,
                pack_size_id: item.pack_size_id,
                pack_multiplier: item.pack_multiplier,
                quantity: item.quantity,
                unit_price: item.unit_price,
                discount_amount: item.discount_amount,
                loan_container: item.loan_container,
                container_type_id: item.container_type_id,
                product_name_snapshot: item.product_name_snapshot,
                size_label_snapshot: item.size_label_snapshot,
                pack_label_snapshot: item.pack_label_snapshot,
                barcode_snapshot: item.barcode_snapshot
              })),
              customer_snapshot: payload.customer_snapshot || null,
              shop_snapshot: payload.shop_snapshot || null,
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
              card_reference: payload.card_reference,
              traite_number: payload.traite_number,
              traite_bank: payload.traite_bank,
              traite_due_date: payload.traite_due_date,
              transfer_reference: payload.transfer_reference,
              transfer_bank: payload.transfer_bank,
              cashier_id: payload.cashier_id || null,
              synced_from_client_id: temp_client_id || null,
              tax_snapshot: payload.tax_snapshot || null,
              device_id: payload.device_id || null,
              receipt_number: payload.receipt_number || null
            },
            {
              mode: 'SYNC',
              allowMissingSession: true,
              allowClosedSession: true,
              allowLateOffline: true,
              allowOfflinePolicy: true,
              shopName,
              actorRole: req.auth?.role === 'ADMIN' ? 'ADMIN' : 'CASHIER',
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
            failSale(err.body?.error || err.message);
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
          failMovement('type must be CASH_IN or CASH_OUT');
          return;
        }
        const movAmountRaw = Number(payload.amount);
        if (!Number.isFinite(movAmountRaw)) {
          failMovement('amount must be a finite number');
          return;
        }
        const movAmount = round3(movAmountRaw);
        if (movAmount <= 0) {
          failMovement('amount must be greater than zero');
          return;
        }
        if (!payload.reason || String(payload.reason).trim().length === 0) {
          failMovement('reason is required');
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
          failMovement(`Session not found: ${payload.session_id}`);
          return;
        }
        if (movSession.status !== 'OPEN') {
          failMovement('Cannot log cash movements on a closed session');
          return;
        }
        const movId = crypto.randomUUID();
        db.prepare(`
          INSERT INTO register_cash_movements (id, session_id, date, type, amount, reason, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          movId,
          payload.session_id,
          movDate,
          payload.type,
          movAmount,
          String(payload.reason).trim(),
          now
        );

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
          failContainer('customer_id, container_type_id, action, and quantity are required.');
          return;
        }

        if (action !== 'GIVE' && action !== 'RETURN') {
          failContainer('action must be GIVE or RETURN');
          return;
        }

        const numQty = Number(quantity);
        const qty = parseInt(quantity, 10);
        if (isNaN(qty) || qty <= 0 || !Number.isInteger(numQty)) {
          failContainer('quantity must be a positive integer');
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
          failContainer('Customer not found');
          return;
        }

        const containerType: any = db.prepare('SELECT id FROM container_types WHERE id = ?').get(container_type_id);
        if (!containerType) {
          failContainer('Container type not found');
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
            failContainer(`Return quantity (${qty}) exceeds customer's owed count (${owed})`);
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
              product_id: payload?.product_id,
              status: 'SYNCED'
            });
            return;
          }
        }

        const { product_id, retail_price, wholesale_price, stock_quantity, stock_delta } = payload || {};
        if (!product_id) {
          failed.push({ temp_client_id, action_type, reason: 'product_id is required' });
          return;
        }

        const currentProd: any = db.prepare('SELECT stock_quantity, retail_price, wholesale_price FROM products WHERE id = ?').get(product_id);
        if (!currentProd) {
          failed.push({ temp_client_id, action_type, reason: `Product not found: ${product_id}` });
          return;
        }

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
            failed.push({ temp_client_id, action_type, reason: 'retail_price must be a finite non-negative number' });
            return;
          }
          parsedRetail = round3(num);
        }

        let parsedWholesale: number | null = null;
        if (wholesale_price !== undefined) {
          const num = Number(wholesale_price);
          if (!Number.isFinite(num) || num < 0) {
            failed.push({ temp_client_id, action_type, reason: 'wholesale_price must be a finite non-negative number' });
            return;
          }
          parsedWholesale = round3(num);
        }

        if (stock_delta !== undefined) {
          const num = Number(stock_delta);
          if (!Number.isFinite(num)) {
            failed.push({ temp_client_id, action_type, reason: 'stock_delta must be a finite number' });
            return;
          }
          const delta = round3(num);
          if (Math.abs(delta) > MAX_STOCK_DELTA) {
            failed.push({
              temp_client_id,
              action_type,
              reason: `stock_delta ${delta} exceeds the ±${MAX_STOCK_DELTA} limit`
            });
            return;
          }

          db.prepare(`
            UPDATE products
            SET retail_price = COALESCE(?, retail_price),
                wholesale_price = COALESCE(?, wholesale_price),
                stock_quantity = stock_quantity + ?,
                updated_at = ?
            WHERE id = ?
          `).run(
            parsedRetail,
            parsedWholesale,
            delta,
            now,
            product_id
          );

          if (delta !== 0) {
            db.prepare(`
              INSERT INTO inventory_adjustments (id, date, item_type, material_id, product_id, quantity_delta, reason, created_at)
              VALUES (?, ?, 'PRODUCT', NULL, ?, ?, 'SYNC_PRICE_STOCK_EDIT', ?)
            `).run(crypto.randomUUID(), movementDate, product_id, delta, now);
          }
        } else if (stock_quantity !== undefined) {
          // Legacy absolute payload for items already queued
          const num = Number(stock_quantity);
          if (!Number.isFinite(num)) {
            failed.push({ temp_client_id, action_type, reason: 'stock_quantity must be a finite number' });
            return;
          }
          const parsedStock = num;
          const oldQty = Number(currentProd.stock_quantity) || 0;
          const delta = round3(parsedStock - oldQty);
          if (Math.abs(delta) > MAX_STOCK_DELTA) {
            failed.push({
              temp_client_id,
              action_type,
              reason: `stock change ${delta} exceeds the ±${MAX_STOCK_DELTA} limit`
            });
            return;
          }

          db.prepare(`
            UPDATE products
            SET retail_price = COALESCE(?, retail_price),
                wholesale_price = COALESCE(?, wholesale_price),
                stock_quantity = ?,
                updated_at = ?
            WHERE id = ?
          `).run(
            parsedRetail,
            parsedWholesale,
            parsedStock,
            now,
            product_id
          );

          if (delta !== 0) {
            db.prepare(`
              INSERT INTO inventory_adjustments (id, date, item_type, material_id, product_id, quantity_delta, reason, created_at)
              VALUES (?, ?, 'PRODUCT', NULL, ?, ?, 'SYNC_PRICE_STOCK_EDIT', ?)
            `).run(crypto.randomUUID(), movementDate, product_id, delta, now);
          }
        } else {
          // Price-only edit: no stock change and no inventory adjustments row
          db.prepare(`
            UPDATE products
            SET retail_price = COALESCE(?, retail_price),
                wholesale_price = COALESCE(?, wholesale_price),
                updated_at = ?
            WHERE id = ?
          `).run(
            parsedRetail,
            parsedWholesale,
            now,
            product_id
          );
        }

        if (clientId) {
          db.prepare('INSERT OR IGNORE INTO sync_processed (client_id, action_type, processed_at) VALUES (?, ?, ?)').run(clientId, 'PRICE_STOCK_EDIT', now);
        }

        reconciled.push({
          temp_client_id,
          action_type: 'PRICE_STOCK_EDIT',
          product_id,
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

res.json({
  success: true,
  processed_count: reconciled.length,
  reconciled,
  failed
});
});
