import crypto from 'crypto';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { round3, addMoney, subtractMoney } from '../utils/money.js';
import { completeRequest } from './idempotencyService.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';

export interface CustomerPaymentInput {
  customerId: string;
  amount: number;
  paymentMethod: string;
  channel?: 'POS' | 'BACKOFFICE' | 'INSTRUMENT';
  preferredTicketId?: string | null;
  registerSessionId?: string | null;
  notes?: string;
  /** Bank verification reference for this payment (T16, optional). */
  verificationReference?: string | null;
  date?: string;
  requestId?: string | null;
}

export interface AllocationResult {
  payment_id: string;
  customer_id: string;
  amount_paid: number;
  amount_allocated: number;
  overpayment_wallet_credit: number;
  channel: 'POS' | 'BACKOFFICE' | 'INSTRUMENT';
  register_session_id: string | null;
  cash_movement_id: string | null;
  tickets_affected: {
    ticket_id: string;
    ticket_number: string;
    amount_allocated: number;
    previous_remaining: number;
    new_remaining: number;
    new_status: string;
  }[];
}

/**
 * Applies a customer payment against open debt tickets in FIFO order (oldest first).
 * If the payment exceeds total outstanding debt, the surplus is automatically deposited into the customer's wallet.
 */
export function allocateCustomerPayment(
  db: any,
  input: CustomerPaymentInput
): AllocationResult {
  const amount = round3(input.amount);
  if (amount <= 0) {
    throw new Error('Le montant du paiement doit être supérieur à zéro');
  }

  const customer: any = db.prepare('SELECT * FROM customers WHERE id = ?').get(input.customerId);
  if (!customer) {
    throw new Error(`Client introuvable: ${input.customerId}`);
  }

  const channel: 'POS' | 'BACKOFFICE' | 'INSTRUMENT' =
    input.channel === 'POS' ? 'POS' : input.channel === 'INSTRUMENT' ? 'INSTRUMENT' : 'BACKOFFICE';
  const paymentMethod = String(input.paymentMethod || 'Cash').trim() || 'Cash';
  const isPosCash = channel === 'POS' && paymentMethod.toUpperCase() === 'CASH';
  let registerSessionId: string | null = null;
  if (isPosCash) {
    if (!input.registerSessionId) {
      throw new Error('Une session de caisse ouverte est requise pour un paiement en espèces au POS.');
    }
    const session: any = db.prepare('SELECT id, status FROM register_sessions WHERE id = ?').get(input.registerSessionId);
    if (!session) {
      throw new Error(`Session de caisse introuvable: ${input.registerSessionId}`);
    }
    if (session.status !== 'OPEN') {
      throw new Error('La session de caisse est fermée : le paiement en espèces ne peut pas être ajouté au tiroir.');
    }
    registerSessionId = session.id;
  }

  const paymentId = crypto.randomUUID();
  const date = input.date || new Date().toISOString();
  const now = new Date().toISOString();

  // Fetch open tickets oldest first
  const openTickets: any[] = db.prepare(`
    SELECT * FROM customer_debt_tickets
    WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    ORDER BY date ASC, created_at ASC
  `).all(input.customerId);
  if (input.preferredTicketId) {
    const preferredIndex = openTickets.findIndex(t => t.id === input.preferredTicketId);
    if (preferredIndex > 0) {
      const [preferred] = openTickets.splice(preferredIndex, 1);
      openTickets.unshift(preferred);
    }
  }

  let unallocated = amount;
  let cashMovementId: string | null = null;
  const ticketsAffected: AllocationResult['tickets_affected'] = [];

  const buildAllocationResult = (): AllocationResult => ({
    payment_id: paymentId,
    customer_id: input.customerId,
    amount_paid: amount,
    amount_allocated: round3(amount - unallocated),
    overpayment_wallet_credit: unallocated,
    channel,
    register_session_id: registerSessionId,
    cash_movement_id: cashMovementId,
    tickets_affected: ticketsAffected
  });

  const paymentTx = db.transaction(() => {
    // 1. Record customer payment
    db.prepare(`
      INSERT INTO customer_payments (
        id, customer_id, date, amount, payment_method,
        channel, register_session_id, cash_movement_id, verification_reference, notes, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
    `).run(
      paymentId,
      input.customerId,
      date,
      amount,
      paymentMethod,
      channel,
      registerSessionId,
      input.verificationReference ? String(input.verificationReference).trim() || null : null,
      input.notes || '',
      now
    );

    const insertAllocation = db.prepare(`
      INSERT INTO customer_payment_allocations (id, payment_id, ticket_id, amount_allocated)
      VALUES (?, ?, ?, ?)
    `);

    const updateTicket = db.prepare(`
      UPDATE customer_debt_tickets
      SET remaining_amount = ?,
          status = ?,
          updated_at = ?
      WHERE id = ?
    `);

    // 2. Allocate to tickets FIFO
    for (const ticket of openTickets) {
      if (unallocated <= 0) break;

      const remaining = round3(ticket.remaining_amount);
      const toAllocate = Math.min(unallocated, remaining);
      const newRemaining = round3(remaining - toAllocate);
      const newStatus = newRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID';

      insertAllocation.run(
        crypto.randomUUID(),
        paymentId,
        ticket.id,
        toAllocate
      );

      updateTicket.run(
        newRemaining,
        newStatus,
        now,
        ticket.id
      );

      ticketsAffected.push({
        ticket_id: ticket.id,
        ticket_number: ticket.ticket_number,
        amount_allocated: toAllocate,
        previous_remaining: remaining,
        new_remaining: newRemaining,
        new_status: newStatus
      });

      unallocated = round3(unallocated - toAllocate);
    }

    // 3. Overpayment -> Deposit into wallet
    if (unallocated > 0) {
      db.prepare(`
        INSERT INTO customer_wallet_transactions (id, customer_id, date, type, amount, reference_id, notes, created_at)
        VALUES (?, ?, ?, 'OVERPAYMENT_DEPOSIT', ?, ?, 'Overpayment debt surplus credit', ?)
      `).run(
        crypto.randomUUID(),
        input.customerId,
        date,
        unallocated,
        paymentId,
        now
      );

      db.prepare(`
        UPDATE customers
        SET wallet_balance = wallet_balance + ?,
            updated_at = ?
        WHERE id = ?
      `).run(unallocated, now, input.customerId);
    }

    // 4. POS cash is drawer cash; back-office cash is a money record only.
    if (isPosCash && registerSessionId) {
      cashMovementId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO register_cash_movements (
          id, session_id, date, type, amount, reason,
          source_type, source_id, created_at
        ) VALUES (?, ?, ?, 'CASH_IN', ?, ?, 'CUSTOMER_PAYMENT', ?, ?)
      `).run(
        cashMovementId,
        registerSessionId,
        date,
        amount,
        `Règlement dette client ${customer.name}`,
        paymentId,
        now
      );
      db.prepare('UPDATE customer_payments SET cash_movement_id = ? WHERE id = ?')
        .run(cashMovementId, paymentId);
    }

    if (input.requestId) {
      completeRequest(db, input.requestId, {
        statusCode: 200,
        resourceId: paymentId,
        body: buildAllocationResult()
      });
    }
  });

  paymentTx();

  return buildAllocationResult();
}

/**
 * Checks if a ticket is overdue past the configured threshold in days (default: 30 days).
 */
export function isTicketOverdue(ticketDate: string, thresholdDays: number = 30): boolean {
  const diffMs = Date.now() - new Date(ticketDate).getTime();
  const diffDays = diffMs / (1000 * 60 * 60 * 24);
  return diffDays >= thresholdDays;
}

export interface SupplierPaperInput {
  type: 'CHEQUE' | 'TRAITE';
  paperNumber: string;
  bankName: string;
  agency?: string | null;
  dueDate?: string | null;
  notes?: string;
}

export interface SupplierPaymentInput {
  supplierId: string;
  amount: number;
  paymentMethod: string;
  notes?: string;
  date?: string;
  requestId?: string | null;
  /** Instrument issued for this payment; written in the same transaction. */
  paper?: SupplierPaperInput | null;
}

export interface SupplierAllocationResult {
  payment_id: string;
  supplier_id: string;
  amount_paid: number;
  amount_allocated: number;
  tickets_affected: {
    ticket_id: string;
    ticket_number: string;
    amount_allocated: number;
    previous_remaining: number;
    new_remaining: number;
    new_status: string;
  }[];
}

/**
 * Applies a payment to a supplier against their open debt tickets in FIFO order (oldest first).
 */
export function allocateSupplierPayment(
  db: any,
  input: SupplierPaymentInput
): SupplierAllocationResult {
  const amount = round3(input.amount);
  if (amount <= 0) {
    throw new Error('Le montant du paiement doit être supérieur à zéro');
  }

  const supplier: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(input.supplierId);
  if (!supplier) {
    throw new Error(`Fournisseur introuvable: ${input.supplierId}`);
  }

  const paymentId = crypto.randomUUID();
  const date = input.date || new Date().toISOString();
  const now = new Date().toISOString();

  // Fetch open supplier tickets oldest first
  const openTickets: any[] = db.prepare(`
    SELECT * FROM supplier_debt_tickets
    WHERE supplier_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    ORDER BY date ASC, created_at ASC
  `).all(input.supplierId);

  const totalOutstanding = round3(openTickets.reduce((sum: number, t: any) => sum + round3(t.remaining_amount), 0));
  if (amount > totalOutstanding) {
    throw new Error(`Le montant du paiement (${amount.toFixed(3)} DT) dépasse la dette fournisseur totale (${totalOutstanding.toFixed(3)} DT)`);
  }

  let unallocated = amount;
  const ticketsAffected: SupplierAllocationResult['tickets_affected'] = [];

  const buildAllocationResult = (): SupplierAllocationResult => ({
    payment_id: paymentId,
    supplier_id: input.supplierId,
    amount_paid: amount,
    amount_allocated: round3(amount - unallocated),
    tickets_affected: ticketsAffected
  });

  const paymentTx = db.transaction(() => {
    // 1. Record supplier payment
    db.prepare(`
      INSERT INTO supplier_payments (id, supplier_id, date, amount, payment_method, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      paymentId,
      input.supplierId,
      date,
      amount,
      input.paymentMethod || 'Cash',
      input.notes || '',
      now
    );

    const insertAllocation = db.prepare(`
      INSERT INTO supplier_payment_allocations (id, payment_id, ticket_id, amount_allocated)
      VALUES (?, ?, ?, ?)
    `);

    const updateTicket = db.prepare(`
      UPDATE supplier_debt_tickets
      SET remaining_amount = ?,
          status = ?,
          updated_at = ?
      WHERE id = ?
    `);

    // 2. Allocate to tickets FIFO
    for (const ticket of openTickets) {
      if (unallocated <= 0) break;

      const remaining = round3(ticket.remaining_amount);
      const toAllocate = Math.min(unallocated, remaining);
      const newRemaining = round3(remaining - toAllocate);
      const newStatus = newRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID';

      insertAllocation.run(
        crypto.randomUUID(),
        paymentId,
        ticket.id,
        toAllocate
      );

      updateTicket.run(
        newRemaining,
        newStatus,
        now,
        ticket.id
      );

      ticketsAffected.push({
        ticket_id: ticket.id,
        ticket_number: ticket.ticket_number,
        amount_allocated: toAllocate,
        previous_remaining: remaining,
        new_remaining: newRemaining,
        new_status: newStatus
      });

      unallocated = round3(unallocated - toAllocate);
    }

    // 3. Issued instrument (cheque/traite) — same transaction as the payment so
    // a duplicate or write failure cannot leave a payment without its paper.
    if (input.paper) {
      const duplicate: any = db.prepare(
        'SELECT id FROM commercial_paper WHERE paper_number = ? AND type = ?'
      ).get(input.paper.paperNumber, input.paper.type);
      if (duplicate) {
        throw new Error(
          `Numéro ${input.paper.type === 'TRAITE' ? 'de traite' : 'de chèque'} déjà enregistré: ${input.paper.paperNumber}`
        );
      }

      let shopName = DEFAULT_SHOP_NAME;
      try {
        const shopRow: any = db.prepare("SELECT value FROM settings WHERE key = 'shop_name'").get();
        if (shopRow?.value) {
          try {
            shopName = JSON.parse(shopRow.value);
          } catch {
            shopName = String(shopRow.value);
          }
        }
      } catch {
        // keep fallback
      }

      const paperId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO commercial_paper (
          id, paper_number, type, direction, bank_name, agency,
          amount, amount_words, drawer_name, payee_name, issue_date, due_date,
          status, supplier_id, notes, created_at, updated_at
        ) VALUES (?, ?, ?, 'ISSUED', ?, ?, ?, ?, ?, ?, ?, ?, 'EN_PORTEFEUILLE', ?, ?, ?, ?)
      `).run(
        paperId,
        input.paper.paperNumber,
        input.paper.type,
        input.paper.bankName,
        input.paper.agency ?? null,
        amount,
        amountToFrenchWordsTND(amount),
        shopName,
        supplier.name,
        date,
        input.paper.dueDate || date,
        input.supplierId,
        input.paper.notes || `Règlement dette fournisseur (${input.paper.type})`,
        now,
        now
      );
    }

    if (input.requestId) {
      const remainingRow: any = db.prepare(`
        SELECT COALESCE(SUM(remaining_amount), 0) as total
        FROM supplier_debt_tickets
        WHERE supplier_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
      `).get(input.supplierId);
      completeRequest(db, input.requestId, {
        statusCode: 200,
        resourceId: paymentId,
        body: {
          success: true,
          allocated: round3(amount - unallocated),
          remaining_balance: round3(remainingRow?.total || 0),
          ...buildAllocationResult()
        }
      });
    }
  });

  paymentTx();

  return buildAllocationResult();
}

