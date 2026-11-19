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
  application: any;
  allocations: any[];
  supplier_credit_balance: number;
}

/**
 * Applies available supplier credit to open debt tickets, oldest first.
 * No cash moves: the credit balance is reduced and the tickets are settled.
 */
export function applySupplierCredit(
  db: DatabaseType,
  input: ApplySupplierCreditInput
): ApplySupplierCreditResult {
  const amount = round3(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new SupplierCreditError(400, 'Le montant à appliquer doit être supérieur à zéro.');
  }

  const supplier: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(input.supplierId);
  if (!supplier) {
    throw new SupplierCreditError(404, 'Fournisseur introuvable.');
  }
  const available = round3(Number(supplier.credit_balance) || 0);
  if (amount > available + 0.0005) {
    throw new SupplierCreditError(
      409,
      `Crédit disponible insuffisant (${available.toFixed(3)} DT) pour appliquer ${amount.toFixed(3)} DT.`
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
  if (amount > outstanding + 0.0005) {
    throw new SupplierCreditError(
      409,
      `Le crédit (${amount.toFixed(3)} DT) dépasse la dette ouverte (${outstanding.toFixed(3)} DT).`
    );
  }

  const applicationId = crypto.randomUUID();
  const now = new Date().toISOString();
  let remaining = amount;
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
      amount,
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

    for (const ticket of openTickets) {
      if (remaining <= 0) break;
      const ticketRemaining = round3(Number(ticket.remaining_amount) || 0);
      if (ticketRemaining <= 0) continue;
      const allocated = round3(Math.min(remaining, ticketRemaining));
      const newRemaining = round3(ticketRemaining - allocated);
      const status = newRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID';
      updateTicket.run(newRemaining, status, now, ticket.id);
      insertAllocation.run(crypto.randomUUID(), applicationId, ticket.id, allocated);
      allocations.push({
        ticket_id: ticket.id,
        ticket_number: ticket.ticket_number,
        amount_allocated: allocated,
        remaining_amount: newRemaining,
        status
      });
      remaining = round3(remaining - allocated);
    }

    if (remaining > 0.0005) {
      throw new SupplierCreditError(
        409,
        `Crédit non appliqué : ${remaining.toFixed(3)} DT restants sans dette ouverte.`
      );
    }

    db.prepare(`
      UPDATE suppliers
      SET credit_balance = credit_balance - ?, updated_at = ?
      WHERE id = ?
    `).run(amount, now, input.supplierId);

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
      supplier_credit_balance: round3(Number(updatedSupplier?.credit_balance) || 0)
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
