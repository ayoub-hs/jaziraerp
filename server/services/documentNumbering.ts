import type { Database as DatabaseType } from 'better-sqlite3';
import { assertDocumentNumber } from '../../shared/documentNumber.js';

export interface DocumentNumberOptions {
  documentType: string;
  prefix: string;
  periodKey: string;
  padding?: number;
}

/**
 * Allocates the next sequence number for a document type/period.
 *
 * The UPSERT ... RETURNING is atomic in SQLite, so two concurrent requests
 * cannot receive the same invoice number. Existing rows are never renumbered.
 */
export function nextDocumentNumber(
  db: DatabaseType,
  options: DocumentNumberOptions
): string {
  const padding = options.padding ?? 4;
  const now = new Date().toISOString();
  const row = db.prepare(`
    INSERT INTO document_sequences (document_type, period_key, last_number, updated_at)
    VALUES (?, ?, 1, ?)
    ON CONFLICT(document_type, period_key)
    DO UPDATE SET last_number = last_number + 1, updated_at = excluded.updated_at
    RETURNING last_number
  `).get(options.documentType, options.periodKey, now) as { last_number: number };

  return assertDocumentNumber(
    `${options.prefix}-${options.periodKey}-${String(row.last_number).padStart(padding, '0')}`,
    `${options.documentType} number`
  );
}

/** Annual invoice sequence: FAC-YYYY-0001. Provisional pending legal sign-off. */
export function nextInvoiceNumber(db: DatabaseType, year: number): string {
  return nextDocumentNumber(db, {
    documentType: 'INVOICE',
    prefix: 'FAC',
    periodKey: String(year),
    padding: 4
  });
}
