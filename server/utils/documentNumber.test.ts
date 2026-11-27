import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_NUMBER_MAX_LENGTH,
  assertDocumentNumber,
  isValidDocumentNumber
} from '../../shared/documentNumber.js';

describe('TTN document number format', () => {
  it('accepts the ERP number families', () => {
    expect(isValidDocumentNumber('FAC-2026-0001')).toBe(true);
    expect(isValidDocumentNumber('BL-20261126-0001')).toBe(true);
    expect(isValidDocumentNumber('AV-20261126-0001')).toBe(true);
    expect(isValidDocumentNumber('AVF-20261126-0001')).toBe(true);
    expect(isValidDocumentNumber('REC-DEV1-20261126-0001')).toBe(true);
    expect(isValidDocumentNumber('REC-ABCDEFGHIJ-20261126-999999')).toBe(true);
  });

  it('rejects separators and over-long values TTN refuses', () => {
    expect(isValidDocumentNumber('FAC/2026/001')).toBe(false);
    expect(isValidDocumentNumber('FACT.2026.12')).toBe(false);
    expect(isValidDocumentNumber('-FAC-2026-0001')).toBe(false);
    expect(isValidDocumentNumber('A'.repeat(DOCUMENT_NUMBER_MAX_LENGTH + 1))).toBe(false);
    expect(isValidDocumentNumber('')).toBe(false);
  });

  it('throws a useful message from the assert helper', () => {
    expect(assertDocumentNumber('FAC-2026-0001')).toBe('FAC-2026-0001');
    expect(() => assertDocumentNumber('FAC/2026/001', 'numéro de facture')).toThrow(/numéro de facture invalide/);
  });
});
