import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { paymentMethodDisplayLabel } from '../shared/paymentMethods.js';

/**
 * T20: user-facing text is French. This scan fails when a known English
 * phrase (server error/success messages, "Walk-in Customer", "Lumina Suite",
 * the old English default counter labels) reappears in non-test sources.
 * Test files are excluded: fixtures may keep historical names as data.
 * `code` values on errors stay stable; only messages are translated.
 */
const BANNED_PHRASES = [
  'Walk-in Customer',
  'Walk-in Retail',
  'Lumina Suite',
  'Mobile Register',
  "'Countertop'",
  '"Countertop"',
  'A new PIN or master password is required',
  'At least one line item is required',
  'At least one line item must be refunded',
  'Authentication is already configured',
  'Authentication not configured',
  'Backup file not found',
  'Cannot lock session',
  'Cannot log cash movements',
  'Cannot pay with wallet',
  'Category name is required',
  'Category type must be',
  'Container type name is required',
  'Container type not found',
  'Counter name is required',
  'Counter not found',
  'Current PIN or Master Password is required',
  'Customer not found',
  'Delivery note not found',
  'Division by zero',
  'Either filename or fileData',
  'Either filename or file_data',
  'Expense not found',
  'must be a string',
  'must be a JSON array',
  'must be an array or JSON string',
  'must be an integer from',
  'must be "58" or "80"',
  'Invalid PIN or Master Password',
  'Invalid customer type',
  'Inventory adjustment not found',
  'Name and type (RETAIL, WHOLESALE, RESSELER) are required',
  'New PIN must be exactly 4 digits',
  'New category name must be different',
  'No active session',
  'PIN must be exactly 4 digits',
  'PIN or password required',
  'Payment amount must be greater than zero',
  'Payment amounts must be finite',
  'Purchase not found',
  'Quantity must be greater than 0',
  'Quick-add items must have a name',
  'Refund not found',
  'Request body must be an object',
  'SQLite quick_check failed',
  'Sale is already fully refunded',
  'Sale not found',
  'Selected customer not found',
  'Session not found',
  'Stock adjustment reversed; the original journal row is preserved',
  'Supplier name is required',
  'Supplier not found',
  'Valid sale_item_id is required',
  'does not declare the VAN',
  'are required',
  'must be a finite',
  'must be a non-zero',
  'is required for catalog items',
  'is required for every purchase line',
  'must be YYYY-MM-DD',
  'type must be CASH_IN or CASH_OUT',
  'payment_source must be',
  'payment_status must be',
  'Expense deleted',
  'Authentication configured successfully',
  'Credentials updated successfully',
  'Unlocked successfully',
  'Database restored successfully',
  'Container type deactivated',
  'Container type deleted permanently',
  'Customer deactivated (preserved',
  'Customer deleted permanently',
  'Supplier deactivated (preserved',
  'Supplier deleted permanently',
  'deleted successfully',
  'permanently deleted',
  'deactivated because it has past sessions',
  'Insufficient wallet balance',
  'does not equal sale total',
  'cannot be less than cash_paid',
  'must be non-negative',
  'already exists.',
  'Too many attempts',
  'Bundle not found',
  'is not supported in this browser',
  'Credit sale (unpaid balance) requires',
  'Loaning a container requires',
  'amount must be greater than zero',
  'quantity must be a positive integer',
  'action must be GIVE or RETURN',
  'Session is already closed',
  'Register session not found',
  'Line total cannot be negative',
  'SKU not found:',
  'Invalid refund quantity',
  'Sale line item not found',
  'exceeds remaining ticket balance',
  'Unknown payment method(s)',
  'Unknown business preset',
  'must be a number between',
  'Failed to write to serial port',
  'Failed to restore backup',
  'Failed to list backups',
  'Failed to create backup',
  'Failed to rename category',
  'Fractional refund quantity',
  'require an open register session',
  'Cannot delete category',
  'Cannot reduce credit',
  'Cannot refund to wallet',
  'Multiple sessions are open'
];

const SCAN_DIRS = ['src', 'server', 'shared', 'scripts'];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('French user-facing text (T20)', () => {
  it('contains none of the known English phrases in non-test sources', () => {
    const offenders: string[] = [];
    for (const root of SCAN_DIRS) {
      for (const file of sourceFiles(path.join(process.cwd(), root))) {
        const lines = fs.readFileSync(file, 'utf8').split('\n');
        lines.forEach((line, index) => {
          for (const phrase of BANNED_PHRASES) {
            if (line.includes(phrase)) offenders.push(`${file}:${index + 1} :: ${phrase}`);
          }
        });
      }
    }
    expect(offenders).toEqual([]);
  });

  it('renders payment codes with French labels', () => {
    expect(paymentMethodDisplayLabel('CASH')).toBe('Espèces');
    expect(paymentMethodDisplayLabel('ESPECES')).toBe('Espèces');
    expect(paymentMethodDisplayLabel('CARD')).toBe('Carte bancaire');
    expect(paymentMethodDisplayLabel('CHECK')).toBe('Chèque');
    expect(paymentMethodDisplayLabel('CHEQUE')).toBe('Chèque');
    expect(paymentMethodDisplayLabel('TRAITE')).toBe('Traite');
    expect(paymentMethodDisplayLabel('TRANSFER')).toBe('Virement');
    expect(paymentMethodDisplayLabel('VIREMENT')).toBe('Virement');
    expect(paymentMethodDisplayLabel('WALLET')).toBe('Portefeuille client');
    expect(paymentMethodDisplayLabel(null)).toBe('Espèces');
    expect(paymentMethodDisplayLabel('UNKNOWN_CODE')).toBe('UNKNOWN_CODE');
  });
});
