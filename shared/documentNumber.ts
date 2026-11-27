/**
 * TTN invoice-number rule (October 2026 guidance): at most 30 characters,
 * letters/digits/hyphen/underscore only, starting with a letter or digit.
 * The ERP's FAC/BL/AV/REC formats all fit; this guard prevents a future long
 * device id or sequence from silently producing a number TTN would reject.
 */
export const DOCUMENT_NUMBER_MAX_LENGTH = 30;

export function isValidDocumentNumber(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const number = value.trim();
  if (number.length === 0 || number.length > DOCUMENT_NUMBER_MAX_LENGTH) return false;
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(number);
}

export function assertDocumentNumber(value: unknown, label = 'document number'): string {
  const number = String(value ?? '').trim();
  if (!isValidDocumentNumber(number)) {
    throw new Error(
      `${label} invalide: « ${number} ». Maximum ${DOCUMENT_NUMBER_MAX_LENGTH} caractères, ` +
      'lettres/chiffres/tiret/underscore, commençant par une lettre ou un chiffre.'
    );
  }
  return number;
}
