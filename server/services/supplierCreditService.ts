import type { Database as DatabaseType } from 'better-sqlite3';
import { round3 } from '../utils/money.js';
import { completeRequest } from './idempotencyService.js';

export class SupplierCreditError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'SupplierCreditError';
    this.status = status;
  }
}

export interface ApplySupplierCreditInput {
  supplierId: string;
  amount: number;
  date: string;
  notes?: string | null;
  requestId?: string | null;
}

export interface ApplySupplierCreditResult {
  application: any | null;
  allocations: any[];
  supplier_credit_balance: number;
  requested_amount: number;
  applied_amount: number;
  carried_forward: number;
}

/**
 * Applies available supplier credit to open debt tickets, oldest first.
 * No cash moves: the credit balance is reduced and the tickets are settled.
 *
 * Credit that cannot be applied to the current open debt is deliberately kept
 * on the supplier balance and carried forward to future purchases.
 */
export function applySupplierCredit(
  db: DatabaseType,
  input: ApplySupplierCreditInput
): ApplySupplierCreditResult {
  const requested = round3(Number(input.amount));
  if (!Number.isFinite(requested) || requested <= 0) {
    throw new SupplierCreditError(400, 'Le montant à appliquer doit être supérieur à zéro.');
  }

  const supplier: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(input.supplierId);
  if (!supplier) {
    throw new SupplierCreditError(404, 'Fournisseur introuvable.');
  }
  const available = round3(Number(supplier.credit_balance) || 0);
  if (requested > available + 0.0005) {
    throw new SupplierCreditError(
      409,
      `Crédit disponible insuffisant (${available.toFixed(3)} DT) pour appliquer ${requested.toFixed(3)} DT.`
    );
  }

  const openTickets = db.prepare(`
    SELECT * FROM supplier_debt_tickets
    WHERE supplier_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    ORDER BY date ASC, created_at ASC
  `).all(input.supplierId) as any[];
  const outstanding = round3(
    openTickets.reduce((sum, ticket) => sum + (Number(ticket.remaining_amount) || 0), 0)
  );
  const applicable = round3(Math.min(requested, outstanding));

  if (applicable <= 0.0005) {
    const noOp: ApplySupplierCreditResult = {
      application: null,
      allocations: [],
      supplier_credit_balance: available,
      requested_amount: requested,
      applied_amount: 0,
      carried_forward: available
    };
    if (input.requestId) {
      completeRequest(db, input.requestId, {
        statusCode: 200,
        resourceId: null,
        body: noOp
      });
    }
    return noOp;
  }

  const plannedAllocations: Array<{
    ticket: any;
    amount: number;
    newRemaining: number;
    status: string;
  }> = [];
  let remaining = applicable;
  for (const ticket of openTickets) {
    if (remaining <= 0) break;
    const ticketRemaining = round3(Number(ticket.remaining_amount) || 0);
    if (ticketRemaining <= 0) continue;
    const allocated = round3(Math.min(remaining, ticketRemaining));
    const newRemaining = round3(ticketRemaining - allocated);
    plannedAllocations.push({
      ticket,
      amount: allocated,
      newRemaining,
      status: newRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID'
    });
    remaining = round3(remaining - allocated);
  }
  const appliedAmount = round3(applicable - remaining);
  if (appliedAmount <= 0.0005) {
    const noOp: ApplySupplierCreditResult = {
      application: null,
      allocations: [],
      supplier_credit_balance: available,
      requested_amount: requested,
      applied_amount: 0,
      carried_forward: available
    };
    if (input.requestId) {
      completeRequest(db, input.requestId, {
        statusCode: 200,
        resourceId: null,
        body: noOp
      });
    }
    return noOp;
  }

  const applicationId = crypto.randomUUID();
  const now = new Date().toISOString();
  const allocations: any[] = [];
  let result: ApplySupplierCreditResult | null = null;

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO supplier_credit_applications (id, supplier_id, date, amount, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      applicationId,
      input.supplierId,
      input.date,
      appliedAmount,
      input.notes ? String(input.notes).trim() : null,
      now
    );

    const insertAllocation = db.prepare(`
      INSERT INTO supplier_credit_allocations (id, application_id, ticket_id, amount_allocated)
      VALUES (?, ?, ?, ?)
    `);
    const updateTicket = db.prepare(`
      UPDATE supplier_debt_tickets
      SET remaining_amount = ?, status = ?, updated_at = ?
      WHERE id = ?
    `);

    for (const planned of plannedAllocations) {
      updateTicket.run(
        planned.newRemaining,
        planned.status,
        now,
        planned.ticket.id
      );
      insertAllocation.run(
        crypto.randomUUID(),
        applicationId,
        planned.ticket.id,
        planned.amount
      );
      allocations.push({
        ticket_id: planned.ticket.id,
        ticket_number: planned.ticket.ticket_number,
        amount_allocated: planned.amount,
        remaining_amount: planned.newRemaining,
        status: planned.status
      });
    }

    db.prepare(`
      UPDATE suppliers
      SET credit_balance = MAX(0, ROUND(credit_balance - ?, 3)), updated_at = ?
      WHERE id = ?
    `).run(appliedAmount, now, input.supplierId);

    const application: any = db.prepare('SELECT * FROM supplier_credit_applications WHERE id = ?')
      .get(applicationId);
    const storedAllocations = db.prepare(`
      SELECT * FROM supplier_credit_allocations WHERE application_id = ? ORDER BY rowid ASC
    `).all(applicationId) as any[];
    const updatedSupplier: any = db.prepare('SELECT credit_balance FROM suppliers WHERE id = ?')
      .get(input.supplierId);
    result = {
      application,
      allocations: storedAllocations,
      supplier_credit_balance: round3(Number(updatedSupplier?.credit_balance) || 0),
      requested_amount: requested,
      applied_amount: appliedAmount,
      carried_forward: round3(available - appliedAmount)
    };

    if (input.requestId) {
      completeRequest(db, input.requestId, {
        statusCode: 200,
        resourceId: applicationId,
        body: result
      });
    }
  });

  tx();
  if (!result) {
    throw new SupplierCreditError(500, 'Échec de l’application du crédit fournisseur.');
  }
  return result;
}
