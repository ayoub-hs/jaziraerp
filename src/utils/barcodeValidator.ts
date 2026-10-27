/**
 * Professional barcode validation utilities for POS and inventory scanning.
 * Supports GS1 standard barcodes (EAN-13, EAN-8, UPC-A, ITF-14), Code-128, and custom shop codes.
 */

export interface BarcodeValidationResult {
  isValid: boolean;
  format?: 'EAN-13' | 'EAN-8' | 'UPC-A' | 'ITF-14' | 'CODE-128' | 'CUSTOM';
  error?: string;
  isGs1?: boolean;
  checksumValid?: boolean;
}

/**
 * Computes standard GS1 modulo-10 check digit.
 * Works for EAN-13, EAN-8, UPC-A, and ITF-14.
 * Working from right to left (excluding check digit):
 * odd positions from right * 3, even positions from right * 1.
 */
export function calculateGs1CheckDigit(digitsWithoutCheck: string): number {
  let sum = 0;
  const len = digitsWithoutCheck.length;
  for (let i = 0; i < len; i++) {
    const digit = parseInt(digitsWithoutCheck[len - 1 - i], 10);
    if (isNaN(digit)) return -1;
    const weight = i % 2 === 0 ? 3 : 1;
    sum += digit * weight;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Validates GS1 modulo-10 checksum on 8, 12, 13, or 14 digit numeric barcodes.
 */
export function isValidGs1Checksum(barcode: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(barcode)) return false;
  const body = barcode.slice(0, -1);
  const checkDigit = parseInt(barcode.slice(-1), 10);
  return calculateGs1CheckDigit(body) === checkDigit;
}

/**
 * Thoroughly validates scanned barcode structure.
 * Rejects:
 * - Empty / whitespace-only codes
 * - Under-minimum length scans (< 3 characters)
 * - Excessively long scans (> 48 characters)
 * - Non-printable ASCII or control characters
 * - Pure punctuation/symbols without alphanumeric characters
 * Detects format and checks GS1 checksum if applicable.
 */
export function validateBarcode(rawCode: string | null | undefined): BarcodeValidationResult {
  if (!rawCode || typeof rawCode !== 'string') {
    return {
      isValid: false,
      error: 'Code-barres vide ou manquant'
    };
  }

  const clean = rawCode.trim();

  // Minimum length check (prevent truncated scanner bursts or accidental keys)
  if (clean.length < 3) {
    return {
      isValid: false,
      error: `Code-barres trop court ou tronqué (${clean.length} car., min 3)`
    };
  }

  // Maximum length check (prevent buffer overflows / pasted text)
  if (clean.length > 48) {
    return {
      isValid: false,
      error: 'Code-barres trop long (max 48 caractères)'
    };
  }

  // Printable ASCII check (32 - 126). Rejects control chars, NULL, ESC, etc.
  if (!/^[\x20-\x7E]+$/.test(clean)) {
    return {
      isValid: false,
      error: 'Code-barres illisible ou corrompu (caractères non valides)'
    };
  }

  // Must contain at least one alphanumeric character (not just symbols like ';;;;;' or '***')
  if (!/[a-zA-Z0-9]/.test(clean)) {
    return {
      isValid: false,
      error: 'Code-barres invalide (aucun caractère alphanumérique)'
    };
  }

  // Pure numeric detection & GS1 format identification
  const isAllDigits = /^\d+$/.test(clean);
  if (isAllDigits) {
    if (clean.length === 13) {
      const checksumValid = isValidGs1Checksum(clean);
      return {
        isValid: true,
        format: 'EAN-13',
        isGs1: true,
        checksumValid
      };
    }
    if (clean.length === 8) {
      const checksumValid = isValidGs1Checksum(clean);
      return {
        isValid: true,
        format: 'EAN-8',
        isGs1: true,
        checksumValid
      };
    }
    if (clean.length === 12) {
      const checksumValid = isValidGs1Checksum(clean);
      return {
        isValid: true,
        format: 'UPC-A',
        isGs1: true,
        checksumValid
      };
    }
    if (clean.length === 14) {
      const checksumValid = isValidGs1Checksum(clean);
      return {
        isValid: true,
        format: 'ITF-14',
        isGs1: true,
        checksumValid
      };
    }
    return {
      isValid: true,
      format: 'CUSTOM',
      isGs1: false
    };
  }

  // Standard alphanumeric (Code 128 / Code 39 / internal SKU)
  return {
    isValid: true,
    format: 'CODE-128',
    isGs1: false
  };
}
