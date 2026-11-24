import { allocateCustomerPayment, type AllocationResult } from './debtService.js';

export interface ClearedPaper {
  id: string;
  paper_number: string;
  type: 'CHEQUE' | 'TRAITE';
  direction: 'RECEIVED' | 'ISSUED';
  amount: number;
  customer_id: string | null;
  sale_id: string | null;
  debt_ticket_id: string | null;
  clearance_date: string | null;
}

/**
 * A customer cheque/traite is a receivable from the sale date until the bank
 * marks it cleared. Clearing it settles the linked debt ticket; bouncing it
 * leaves the ticket open, which is exactly the debt we want to keep.
 */
export function settleClearedCustomerPaper(
  db: any,
  paper: ClearedPaper
): AllocationResult | null {
  if (paper.direction !== 'RECEIVED') return null;

  let ticket: any = paper.debt_ticket_id
    ? db.prepare('SELECT * FROM customer_debt_tickets WHERE id = ?').get(paper.debt_ticket_id)
    : null;
  if (!ticket && paper.sale_id) {
    ticket = db.prepare(`
      SELECT * FROM customer_debt_tickets
      WHERE sale_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
      ORDER BY created_at ASC LIMIT 1
    `).get(paper.sale_id);
  }
  // A ticket already paid in cash still needs the instrument recorded; the
  // allocation then becomes wallet credit (the customer paid twice). A manual
  // customer paper has no sale/ticket link, so it allocates FIFO by customer.
  const customerId = paper.customer_id || ticket?.customer_id;
  if (!customerId) return null;
  if (!customerId) return null;

  const date = paper.clearance_date
    ? `${paper.clearance_date}T12:00:00.000Z`
    : new Date().toISOString();

  return allocateCustomerPayment(db, {
    customerId,
    amount: paper.amount,
    paymentMethod: paper.type === 'CHEQUE' ? 'CHEQUE' : 'TRAITE',
    channel: 'INSTRUMENT',
    preferredTicketId: ticket?.id ?? null,
    notes: `Encaissement ${paper.type} ${paper.paper_number}`,
    date
  });
}
