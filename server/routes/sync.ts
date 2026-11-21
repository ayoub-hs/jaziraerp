import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb, isUniqueViolation } from '../db/index.js';
import { round3, addMoney } from '../utils/money.js';
import { computeSaleTax, TaxCalculationError } from '../services/taxService.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { calculateContainersNeeded } from '../utils/container.js';
import { businessDateKey } from '../utils/businessDate.js';
import { computeExpectedCatalogPrice } from './sales.js';
import { validateSalePayment } from '../utils/payments.js';
import { requirePastTimestamp } from '../utils/validation.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';
import { findCompletedRequest } from '../services/idempotencyService.js';
import { disabledPaymentMethodError } from '../services/paymentSettingsService.js';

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

        if (payload?.date !== undefined && payload?.date !== null && payload?.date !== '') {
          const parsedTime = Date.parse(String(payload.date));
          if (isNaN(parsedTime)) {
            failSale('Date de vente invalide ou illisible');
            return;
          }
          if (parsedTime > Date.now() + 5 * 60 * 1000) {
            failSale('Date de vente dans le futur (> 5 min)');
            return;
          }
        }

        if (!Array.isArray(payload.items) || payload.items.length === 0) {
          failSale('At least one line item is required');
          return;
        }

        const saleId = crypto.randomUUID();
        const receiptNumber = generateReceiptNumber(db);
        const date = payload?.date || op.created_at || now;

        try {
          ensurePeriodOpen(db, date);
        } catch (err) {
          if (err instanceof FiscalPeriodError) {
            failSale(err.message);
            return;
          }
          throw err;
        }

        // Unknown customer must fail loudly (never silently convert to walk-in:
        // that would change wallet/credit semantics). Mirrors online 404.
        let customerRow: any = null;
        if (payload.customer_id) {
          customerRow = db.prepare('SELECT id, name, type, reseller_discount_percent, credit_limit FROM customers WHERE id = ?').get(payload.customer_id) || null;
          if (!customerRow) {
            failSale(`Customer not found: ${payload.customer_id}`);
            return;
          }
        }

        // Session resolution (offline-lenient by design + acceptance tests:
        // offline sales physically happened, so cash must stay recorded even
        // with a stale/missing session id). Prefer the queued session when it
        // is still OPEN, else fall back to the latest OPEN session, else null
        // (legacy session-less insert). Online POST /api/sales stays strict.
        // Never move a queued sale to a different counter: if the session it
        // belongs to exists (even if now CLOSED), attach it there. Late cash is
        // reconciled onto the closed session below.
        let sessionRow: any = null;
        if (payload.session_id) {
          sessionRow = db.prepare('SELECT id, status, expected_cash, counted_cash, difference, notes FROM register_sessions WHERE id = ?').get(payload.session_id);
        }
        const validSessionId: string | null = sessionRow ? sessionRow.id : null;
        const validCustomerId: string | null = customerRow ? payload.customer_id : null;

        // Cashier attribution parity with online sales.
        let resolvedCashierId: string | null = null;
        let resolvedCashierName: string | null = null;
        if (payload.cashier_id) {
          const cashier: any = db.prepare('SELECT id, name, active FROM cashiers WHERE id = ?').get(String(payload.cashier_id).trim());
          if (!cashier) {
            failSale(`Caissier introuvable: ${payload.cashier_id}`);
            return;
          }
          if (cashier.active !== 1) {
            failSale(`Caissier désactivé: ${cashier.name}`);
            return;
          }
          resolvedCashierId = cashier.id;
          resolvedCashierName = cashier.name;
        }

        // Process line items (same rules as online POST /api/sales)
        let computedSubtotal = 0;
        const processedItems: any[] = [];
        let itemsValid = true;

        for (const item of payload.items || []) {
          const qty = Number(item.quantity);
          if (!Number.isFinite(qty) || qty <= 0) {
            failSale('Quantity must be greater than 0');
            itemsValid = false;
            break;
          }
          if (qty > 1_000_000) {
            failSale(`Quantité trop élevée (${qty}) : maximum 1 000 000 par ligne.`);
            itemsValid = false;
            break;
          }
          const unitPriceRaw = Number(item.unit_price);
          if (!Number.isFinite(unitPriceRaw)) {
            failSale('unit_price must be a finite number');
            itemsValid = false;
            break;
          }
          const unitPrice = round3(unitPriceRaw);
          const discountRaw = Number(item.discount_amount) || 0;
          if (!Number.isFinite(discountRaw) || discountRaw < 0) {
            failSale('discount_amount must be a finite non-negative number');
            itemsValid = false;
            break;
          }
          const discountAmount = round3(discountRaw);
          const lineTotal = round3(unitPrice * qty - discountAmount);
          if (lineTotal < 0) {
            failSale('Line total cannot be negative');
            itemsValid = false;
            break;
          }
          if (lineTotal > 1_000_000) {
            failSale(`Montant de ligne trop élevé (${lineTotal.toFixed(3)} DT) : maximum 1 000 000 DT.`);
            itemsValid = false;
            break;
          }

          const isQuickAdd = item.is_quick_add ? 1 : 0;
          let packMultiplier = 1;
          let baseDeducted = 0;
          let catalogUnitPrice: number | null = null;

          if (isQuickAdd) {
            const resolvedQuickName = item.quick_add_name || item.description || item.name;
            if (!resolvedQuickName || String(resolvedQuickName).trim().length === 0) {
              failSale('Quick-add items must have a name');
              itemsValid = false;
              break;
            }
            baseDeducted = 0;
          } else {
            if (!item.product_id) {
              failSale('product_id is required for catalog items');
              itemsValid = false;
              break;
            }
            const prodRow: any = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
            if (!prodRow) {
              failSale(`Product not found: ${item.product_id}`);
              itemsValid = false;
              break;
            }
            if (item.pack_size_id) {
              const packSize: any = db.prepare('SELECT * FROM product_pack_sizes WHERE id = ?').get(item.pack_size_id);
              if (!packSize) {
                failSale(`Pack size not found: ${item.pack_size_id}`);
                itemsValid = false;
                break;
              }
              if (packSize.product_id !== item.product_id) {
                failSale(`Pack size ${item.pack_size_id} does not belong to product ${item.product_id}`);
                itemsValid = false;
                break;
              }
              packMultiplier = packSize.multiplier;
            } else {
              const pm = Number(item.pack_multiplier);
              packMultiplier = item.pack_multiplier === undefined || item.pack_multiplier === null || item.pack_multiplier === '' ? 1 : pm;
              if (!Number.isFinite(packMultiplier) || packMultiplier < 1) {
                failSale('pack_multiplier must be a finite number >= 1');
                itemsValid = false;
                break;
              }
            }
            baseDeducted = qty * packMultiplier;
            catalogUnitPrice = computeExpectedCatalogPrice(db, prodRow, customerRow, item.pack_size_id, packMultiplier);
          }

          if (item.loan_container && !validCustomerId) {
            failSale('Loaning a container requires selecting a customer.');
            itemsValid = false;
            break;
          }

          const resolvedQuickName = item.quick_add_name || item.description || item.name || null;
          computedSubtotal = addMoney(computedSubtotal, lineTotal);
          processedItems.push({
            id: crypto.randomUUID(),
            product_id: item.product_id || null,
            is_quick_add: isQuickAdd,
            quick_add_name: resolvedQuickName,
            pack_size_id: item.pack_size_id || null,
            pack_multiplier: packMultiplier,
            quantity: qty,
            base_stock_deducted: baseDeducted,
            unit_price: unitPrice,
            catalog_unit_price: catalogUnitPrice,
            discount_amount: discountAmount,
            line_total: lineTotal
          });
        }
        if (!itemsValid) return;

        const rawDiscount = round3(Number(payload.total_discount) || 0);
        let taxSummary;
        try {
          taxSummary = computeSaleTax(
            db,
            processedItems,
            rawDiscount,
            String(date).slice(0, 10)
          );
        } catch (err) {
          if (err instanceof TaxCalculationError) {
            failSale(err.message);
            return;
          }
          throw err;
        }
        const totalTTC = taxSummary.total_ttc;
        for (let index = 0; index < processedItems.length; index++) {
          const line = taxSummary.lines[index];
          processedItems[index] = {
            ...processedItems[index],
            tax_profile_id: line.tax_profile_id,
            tax_profile_code: line.tax_profile_code,
            discount_allocated: line.discount_allocated,
            net_total: line.net_total,
            tax_total: line.tax_total,
            tax_breakdown_json: line.tax_breakdown_json
          };
        }

        // Shared payment validation: invalid ops go to failed/needs_review, never silently accepted.
        // change_given is computed server-side; any client-supplied value is ignored.
        const payment = validateSalePayment({
          total_ttc: totalTTC,
          subtotal: computedSubtotal,
          total_discount: rawDiscount,
          cash_paid: payload.cash_paid,
          cash_tendered: payload.cash_tendered,
          check_paid: payload.check_paid,
          card_paid: payload.card_paid,
          wallet_paid: walletAmount,
          credit_amount: payload.credit_amount,
          traite_paid: payload.traite_paid,
          transfer_paid: payload.transfer_paid
        });
        if (!payment.ok) {
          failed.push({
            temp_client_id,
            action_type: 'SALE',
            reason: payment.error
          });
          return;
        }
        const cashAmount = payment.cash_paid;
        const checkAmount = payment.check_paid;
        const cardAmount = payment.card_paid;
        const creditAmount = payment.credit_amount;
        const traiteAmount = payment.traite_paid;
        const transferAmount = payment.transfer_paid;
        const changeGiven = payment.change_given;

        const disabledTender = disabledPaymentMethodError(db, {
          CASH: cashAmount,
          CARD: cardAmount,
          CHECK: checkAmount,
          TRAITE: traiteAmount,
          TRANSFER: transferAmount,
          WALLET: payment.wallet_paid,
          CREDIT: creditAmount
        });
        if (disabledTender) {
          failSale(disabledTender);
          return;
        }

        // Credit parity with online sales: unpaid balance requires a customer.
        // Never silently drop the ticket (that would lose the debt record).
        if (creditAmount > 0 && !validCustomerId) {
          failSale('Credit sale (unpaid balance) requires selecting a customer');
          return;
        }

        if (traiteAmount > 0 && !validCustomerId) {
          failSale("Une traite nécessite obligatoirement la sélection d'un compte client (B2B).");
          return;
        }

        if (creditAmount > 0 && customerRow && customerRow.credit_limit !== null && customerRow.credit_limit !== undefined) {
          const openDebt: any = db.prepare(`
            SELECT COALESCE(SUM(remaining_amount), 0) as debt
            FROM customer_debt_tickets
            WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
          `).get(validCustomerId);
          const exposure = round3((Number(openDebt?.debt) || 0) + creditAmount);
          const limit = Number(customerRow.credit_limit);
          if (Number.isFinite(limit) && exposure > limit) {
            failSale(`Plafond de crédit dépassé pour ${customerRow.name}: encours ${exposure.toFixed(3)} DT, plafond ${limit.toFixed(3)} DT.`);
            return;
          }
        }

        // Deduct stock only for validated sales
        // (DOUBLE-SELLING RISK ACCEPTED: proceed into negative if needed)
        for (const item of processedItems) {
          if (item.base_stock_deducted > 0 && item.product_id) {
            db.prepare(`
              UPDATE products
              SET stock_quantity = stock_quantity - ?,
                  updated_at = ?
              WHERE id = ?
            `).run(item.base_stock_deducted, now, item.product_id);
          }
        }

        // Insert sale
        db.prepare(`
          INSERT INTO sales (
            id, receipt_number, session_id, date, customer_id,
            subtotal_ht, tva_rate, tva_amount, total_ttc, total_discount,
            cash_paid, check_paid, card_paid, wallet_paid, credit_amount,
            traite_paid, transfer_paid, change_given,
            check_number, check_bank, card_reference,
            traite_number, traite_bank, traite_due_date,
            transfer_reference, transfer_bank, transfer_status,
            cashier_id, cashier_name,
            status, synced_from_client_id, tax_breakdown_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?)
        `).run(
          saleId,
          receiptNumber,
          validSessionId,
          date,
          validCustomerId,
          taxSummary.subtotal_ht,
          taxSummary.tva_rate,
          taxSummary.tva_amount,
          taxSummary.total_ttc,
          rawDiscount,
          cashAmount,
          checkAmount,
          cardAmount,
          walletAmount,
          creditAmount,
          traiteAmount,
          transferAmount,
          changeGiven,
          payload.check_number ? String(payload.check_number).trim() : null,
          payload.check_bank ? String(payload.check_bank).trim() : null,
          payload.card_reference ? String(payload.card_reference).trim() : null,
          payload.traite_number ? String(payload.traite_number).trim() : null,
          payload.traite_bank ? String(payload.traite_bank).trim() : null,
          payload.traite_due_date ? String(payload.traite_due_date).trim() : null,
          payload.transfer_reference ? String(payload.transfer_reference).trim() : null,
          payload.transfer_bank ? String(payload.transfer_bank).trim() : null,
          'EN_ATTENTE',
          resolvedCashierId,
          resolvedCashierName,
          temp_client_id,
          taxSummary.tax_breakdown_json,
          now
        );

        // Commercial paper comes after the sale row (sale_id FK), with the same
        // duplicate guard and wording as the online path.
        if (checkAmount > 0) {
          const paperNum = payload.check_number ? String(payload.check_number).trim() : `CHQ-${receiptNumber}`;
          const existingPaper: any = db.prepare("SELECT id FROM commercial_paper WHERE paper_number = ? AND type = 'CHEQUE'").get(paperNum);
          if (existingPaper) {
            failSale(`Numéro de chèque déjà enregistré: ${paperNum}`);
            return;
          }
          const bankName = payload.check_bank ? String(payload.check_bank).trim() : 'Banque';
          db.prepare(`
            INSERT INTO commercial_paper (
              id, paper_number, type, direction, bank_name, agency,
              amount, amount_words, drawer_name, payee_name, issue_date,
              due_date, status, deposit_date, deposit_bank, clearance_date,
              sale_id, purchase_id, customer_id, supplier_id, notes,
              created_at, updated_at
            ) VALUES (?, ?, 'CHEQUE', 'RECEIVED', ?, NULL, ?, ?, ?, ?, ?, NULL, 'EN_PORTEFEUILLE', NULL, NULL, NULL, ?, NULL, ?, NULL, 'Paiement vente comptoir (sync)', ?, ?)
          `).run(
            crypto.randomUUID(),
            paperNum,
            bankName,
            checkAmount,
            amountToFrenchWordsTND(checkAmount, { checkFormatting: true }),
            customerRow?.name || 'Client',
            shopName,
            date.split('T')[0],
            saleId,
            validCustomerId || null,
            now,
            now
          );
        }

        if (traiteAmount > 0) {
          const paperNum = payload.traite_number ? String(payload.traite_number).trim() : `TRT-${receiptNumber}`;
          const existingPaper: any = db.prepare("SELECT id FROM commercial_paper WHERE paper_number = ? AND type = 'TRAITE'").get(paperNum);
          if (existingPaper) {
            failSale(`Numéro de traite déjà enregistré: ${paperNum}`);
            return;
          }
          const bankName = payload.traite_bank ? String(payload.traite_bank).trim() : 'Banque';
          db.prepare(`
            INSERT INTO commercial_paper (
              id, paper_number, type, direction, bank_name, agency,
              amount, amount_words, drawer_name, payee_name, issue_date,
              due_date, status, deposit_date, deposit_bank, clearance_date,
              sale_id, purchase_id, customer_id, supplier_id, notes,
              created_at, updated_at
            ) VALUES (?, ?, 'TRAITE', 'RECEIVED', ?, NULL, ?, ?, ?, ?, ?, ?, 'EN_PORTEFEUILLE', NULL, NULL, NULL, ?, NULL, ?, NULL, 'Paiement traite vente comptoir (sync)', ?, ?)
          `).run(
            crypto.randomUUID(),
            paperNum,
            bankName,
            traiteAmount,
            amountToFrenchWordsTND(traiteAmount, { checkFormatting: true }),
            customerRow?.name || 'Client',
            shopName,
            date.split('T')[0],
            payload.traite_due_date ? String(payload.traite_due_date).trim() : null,
            saleId,
            validCustomerId || null,
            now,
            now
          );
        }

        // A sale that syncs after the register closed still belongs to that
        // session: reconcile its cash onto the stored Z instead of losing it.
        if (sessionRow?.status === 'CLOSED') {
          const newExpected = round3((Number(sessionRow.expected_cash) || 0) + cashAmount);
          const counted = sessionRow.counted_cash;
          const newDifference = counted !== null && counted !== undefined
            ? round3(Number(counted) - newExpected)
            : sessionRow.difference;
          const syncNote = `[Sync ${now}] Vente ${receiptNumber}${cashAmount > 0 ? ` +${cashAmount.toFixed(3)} DT` : ''}`;
          const mergedNotes = sessionRow.notes ? `${sessionRow.notes}\n${syncNote}` : syncNote;
          db.prepare('UPDATE register_sessions SET expected_cash = ?, difference = ?, notes = ? WHERE id = ?')
            .run(newExpected, newDifference, mergedNotes, sessionRow.id);
        }

        // Insert items
        const insertItem = db.prepare(`
          INSERT INTO sale_items (
            id, sale_id, product_id, is_quick_add, quick_add_name,
            pack_size_id, pack_multiplier, quantity, quantity_refunded,
            base_stock_deducted, unit_price, catalog_unit_price, overridden,
            discount_amount, line_total,
            tax_profile_id, discount_allocated, net_total, tax_total, tax_breakdown_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const item of processedItems) {
          const overridden = (item.catalog_unit_price !== null && item.catalog_unit_price !== undefined)
            ? (round3(Number(item.unit_price)) !== round3(Number(item.catalog_unit_price)) ? 1 : 0)
            : 0;
          insertItem.run(
            item.id,
            saleId,
            item.product_id,
            item.is_quick_add,
            item.quick_add_name,
            item.pack_size_id,
            item.pack_multiplier,
            item.quantity,
            item.base_stock_deducted,
            item.unit_price,
            item.catalog_unit_price,
            overridden,
            item.discount_amount,
            item.line_total,
            item.tax_profile_id,
            item.discount_allocated,
            item.net_total,
            item.tax_total,
            item.tax_breakdown_json
          );
        }

        // Wallet deduction
        if (walletAmount > 0 && validCustomerId) {
          const deduct = db.prepare(`
            UPDATE customers
            SET wallet_balance = wallet_balance - ?, updated_at = ?
            WHERE id = ? AND wallet_balance >= ?
          `).run(walletAmount, now, validCustomerId, walletAmount);

          if (deduct.changes === 0) {
            throw new Error(`INSUFFICIENT_WALLET: Solde portefeuille insuffisant (${walletAmount.toFixed(3)} DT requis)`);
          }

          db.prepare(`
            INSERT INTO customer_wallet_transactions (id, customer_id, date, type, amount, reference_id, notes, created_at)
            VALUES (?, ?, ?, 'SALE_PAYMENT', ?, ?, 'Offline sale sync payment', ?)
          `).run(crypto.randomUUID(), validCustomerId, date, walletAmount, saleId, now);
        }

        // Credit debt ticket
        let createdTicketNumber = null;
        if (creditAmount > 0 && validCustomerId) {
          createdTicketNumber = generateTicketNumber(db);
          db.prepare(`
            INSERT INTO customer_debt_tickets (
              id, ticket_number, customer_id, sale_id, date,
              total_amount, remaining_amount, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?)
          `).run(
            crypto.randomUUID(),
            createdTicketNumber,
            validCustomerId,
            saleId,
            date,
            creditAmount,
            creditAmount,
            now,
            now
          );
        }

        // Process container loans for items with loan_container = true
        if (validCustomerId && Array.isArray(payload.items)) {
          for (const item of payload.items) {
            if (item.loan_container && item.product_id) {
              const prod: any = db.prepare(`
                SELECT p.container_type_id, p.size_label, p.name, ct.capacity_liters 
                FROM products p 
                LEFT JOIN container_types ct ON p.container_type_id = ct.id 
                WHERE p.id = ?
              `).get(item.product_id);
              const containerTypeId = item.container_type_id || (prod && prod.container_type_id);
              if (containerTypeId) {
                const ct: any = db.prepare('SELECT capacity_liters FROM container_types WHERE id = ?').get(containerTypeId);
                const capacityLiters = ct?.capacity_liters ?? prod?.capacity_liters ?? null;
                const cQty = calculateContainersNeeded(
                  item.quantity,
                  item.pack_multiplier,
                  prod?.size_label,
                  capacityLiters,
                  prod?.name || item.quick_add_name
                );

                if (cQty > 0) {
                  db.prepare(`
                    INSERT INTO container_transactions (id, date, customer_id, container_type_id, action, quantity, notes, created_at)
                    VALUES (?, ?, ?, ?, 'GIVE', ?, ?, ?)
                  `).run(crypto.randomUUID(), date, validCustomerId, containerTypeId, cQty, `Prêt consigne vente ${receiptNumber}`, now);

                  db.prepare(`
                    UPDATE container_types
                    SET stock_quantity = stock_quantity - ?
                    WHERE id = ?
                  `).run(cQty, containerTypeId);

                  db.prepare(`
                    INSERT INTO customer_container_loans (id, customer_id, container_type_id, quantity_owed)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(customer_id, container_type_id)
                    DO UPDATE SET quantity_owed = quantity_owed + excluded.quantity_owed
                  `).run(crypto.randomUUID(), validCustomerId, containerTypeId, cQty);
                }
              }
            }
          }
        }

        if (clientId) {
          db.prepare('INSERT OR IGNORE INTO sync_processed (client_id, action_type, processed_at) VALUES (?, ?, ?)').run(clientId, 'SALE', now);
        }

        reconciled.push({
          temp_client_id,
          action_type: 'SALE',
          server_id: saleId,
          receipt_number: receiptNumber,
          ticket_number: createdTicketNumber,
          status: 'SYNCED'
        });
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
