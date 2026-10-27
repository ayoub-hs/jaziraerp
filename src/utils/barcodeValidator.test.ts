import { describe, it, expect } from 'vitest';
import {
  calculateGs1CheckDigit,
  isValidGs1Checksum,
  validateBarcode
} from './barcodeValidator.js';

describe('Barcode Validator Utility', () => {
  it('correctly calculates GS1 check digits', () => {
    // EAN-13: 400638133393 -> 1
    expect(calculateGs1CheckDigit('400638133393')).toBe(1);
    // EAN-8: 7351353 -> 7
    expect(calculateGs1CheckDigit('7351353')).toBe(7);
    // UPC-A: 01234567890 -> 5
    expect(calculateGs1CheckDigit('01234567890')).toBe(5);
  });

  it('validates GS1 checksum correctly', () => {
    expect(isValidGs1Checksum('4006381333931')).toBe(true);
    expect(isValidGs1Checksum('4006381333930')).toBe(false); // wrong check digit

    expect(isValidGs1Checksum('73513537')).toBe(true);
    expect(isValidGs1Checksum('73513538')).toBe(false); // wrong check digit

    expect(isValidGs1Checksum('012345678905')).toBe(true);
    expect(isValidGs1Checksum('012345678904')).toBe(false); // wrong check digit
  });

  it('rejects empty or whitespace-only barcodes', () => {
    expect(validateBarcode('').isValid).toBe(false);
    expect(validateBarcode('   ').isValid).toBe(false);
    expect(validateBarcode(null).isValid).toBe(false);
    expect(validateBarcode(undefined).isValid).toBe(false);
  });

  it('rejects barcodes shorter than 3 characters (truncated scans)', () => {
    const res1 = validateBarcode('1');
    expect(res1.isValid).toBe(false);
    expect(res1.error).toContain('trop court');

    const res2 = validateBarcode('AB');
    expect(res2.isValid).toBe(false);
    expect(res2.error).toContain('trop court');
  });

  it('rejects barcodes with non-printable ASCII or control characters', () => {
    const res = validateBarcode('619\x00123456789');
    expect(res.isValid).toBe(false);
    expect(res.error).toContain('caractères non valides');
  });

  it('rejects barcodes containing only punctuation/symbols', () => {
    const res = validateBarcode(';;;;;;');
    expect(res.isValid).toBe(false);
    expect(res.error).toContain('aucun caractère alphanumérique');
  });

  it('identifies and validates standard EAN-13, EAN-8, and UPC-A barcodes', () => {
    const ean13 = validateBarcode('4006381333931');
    expect(ean13.isValid).toBe(true);
    expect(ean13.format).toBe('EAN-13');
    expect(ean13.isGs1).toBe(true);
    expect(ean13.checksumValid).toBe(true);

    const ean8 = validateBarcode('73513537');
    expect(ean8.isValid).toBe(true);
    expect(ean8.format).toBe('EAN-8');
    expect(ean8.isGs1).toBe(true);
    expect(ean8.checksumValid).toBe(true);
  });

  it('accepts alphanumeric Code-128 and custom store barcodes', () => {
    const code128 = validateBarcode('SHSP-48291042');
    expect(code128.isValid).toBe(true);
    expect(code128.format).toBe('CODE-128');

    const custom = validateBarcode('SRV-PHOTOCOPY-A4');
    expect(custom.isValid).toBe(true);
    expect(custom.format).toBe('CODE-128');

    const internalNumeric = validateBarcode('619000333001');
    expect(internalNumeric.isValid).toBe(true);
  });
});
