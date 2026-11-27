/**
 * Tunisian matricule fiscal (MF) structure.
 *
 * Full form: 7 digits + control key + TVA code + category code + 3-digit
 * establishment (13 characters once separators are removed).
 * Core form: 7 digits + control key (8 characters).
 *
 * The category code is only present in the full form:
 *   M = personne morale -> PM
 *   C = commerçant / industriel -> PP
 *   P = profession libérale -> PP
 *   N = employeur non soumis -> category must be confirmed
 *   E = établissement secondaire -> parent category must be confirmed
 */

const CONTROL_KEYS = new Set('ABCDEFGHJKLMNPQRSTVWXYZ'.split(''));
export const MF_CONTROL_LETTERS = 'ABCDEFGHJKLMNPQRSTVWXYZ';
const TVA_CODES = new Set(['A', 'P', 'B', 'D', 'N']);
const CATEGORY_CODES = new Set(['M', 'C', 'P', 'N', 'E']);

/**
 * Computes the control letter of the 8-character core MF: each of the seven
 * digits is multiplied by weights 7..1, the sum is taken modulo 23, and the
 * remainder indexes MF_CONTROL_LETTERS (no I, O or U).
 */
export function computeMfControlKey(fiscalNumber: string): string | null {
  const digits = String(fiscalNumber ?? '').replace(/\D/g, '');
  if (digits.length !== 7) return null;
  let sum = 0;
  for (let index = 0; index < 7; index += 1) {
    sum += Number(digits[index]) * (7 - index);
  }
  return MF_CONTROL_LETTERS[sum % 23];
}


export interface TunisianMfInfo {
  raw: string;
  normalized: string;
  core: string | null;
  fiscalNumber: string | null;
  controlKey: string | null;
  tvaCode: string | null;
  categoryCode: string | null;
  establishment: string | null;
  category: 'PP' | 'PM' | null;
  categoryLabel: string | null;
  /** The control letter computed from the seven digits, when parseable. */
  expectedControlKey: string | null;
  isFull: boolean;
  isValid: boolean;
  issues: string[];
}

export function parseTunisianMf(value: unknown): TunisianMfInfo {
  const raw = String(value ?? '').trim();
  const normalized = raw.replace(/[\s/.\-]/g, '').toUpperCase();
  const issues: string[] = [];
  const base: TunisianMfInfo = {
    raw,
    normalized,
    core: null,
    fiscalNumber: null,
    controlKey: null,
    tvaCode: null,
    categoryCode: null,
    establishment: null,
    category: null,
    categoryLabel: null,
    expectedControlKey: null,
    isFull: false,
    isValid: false,
    issues
  };

  if (!normalized) {
    issues.push('Matricule fiscal vide.');
    return base;
  }
  if (!/^\d{7}/.test(normalized)) {
    issues.push('Les 7 premiers caractères doivent être des chiffres.');
    return base;
  }

  const fiscalNumber = normalized.slice(0, 7);
  const controlKey = normalized[7] || null;
  if (!controlKey || !CONTROL_KEYS.has(controlKey)) {
    issues.push('Clé de contrôle invalide (lettre attendue, hors I/O/U).');
  } else {
    const expected = computeMfControlKey(fiscalNumber);
    if (expected && controlKey !== expected) {
      issues.push(`Clé de contrôle incorrecte (attendu: ${expected}).`);
    }
  }

  if (normalized.length === 8) {
    return {
      ...base,
      fiscalNumber,
      controlKey,
      expectedControlKey: computeMfControlKey(fiscalNumber),
      core: controlKey ? fiscalNumber + controlKey : null,
      isValid: issues.length === 0
    };
  }

  if (normalized.length !== 13) {
    issues.push('Un MF complet doit comporter 13 caractères (7 chiffres + clé + code TVA + catégorie + établissement).');
    return {
      ...base,
      fiscalNumber,
      controlKey,
      expectedControlKey: computeMfControlKey(fiscalNumber),
      core: controlKey ? fiscalNumber + controlKey : null
    };
  }

  const tvaCode = normalized[8];
  const categoryCode = normalized[9];
  const establishment = normalized.slice(10);

  if (!TVA_CODES.has(tvaCode)) {
    issues.push('Code TVA invalide (A, P, B, D ou N attendu).');
  }
  if (!CATEGORY_CODES.has(categoryCode)) {
    issues.push('Code catégorie invalide (M, C, P, N ou E attendu).');
  }
  if (!/^\d{3}$/.test(establishment)) {
    issues.push('Le numéro d’établissement doit comporter 3 chiffres.');
  }

  let category: 'PP' | 'PM' | null = null;
  let categoryLabel: string | null = null;
  if (categoryCode === 'M') {
    category = 'PM';
    categoryLabel = 'Personne morale';
  } else if (categoryCode === 'C') {
    category = 'PP';
    categoryLabel = 'Personne physique commerçante ou industrielle';
  } else if (categoryCode === 'P') {
    category = 'PP';
    categoryLabel = 'Personne physique profession libérale';
  } else if (categoryCode === 'N') {
    categoryLabel = 'Employeur non soumis — catégorie PP/PM à confirmer';
  } else if (categoryCode === 'E') {
    categoryLabel = 'Établissement secondaire — catégorie du siège à confirmer';
  }

  return {
    ...base,
    fiscalNumber,
    controlKey,
    tvaCode,
    categoryCode,
    establishment,
    category,
    categoryLabel,
    expectedControlKey: computeMfControlKey(fiscalNumber),
    isFull: true,
    isValid: issues.length === 0,
    core: controlKey ? fiscalNumber + controlKey : null
  };
}

/** Returns the 8-character identifier accepted by the TEJ `MatriculeFiscal`. */
export function normalizeMfForTej(value: unknown): string | null {
  const parsed = parseTunisianMf(value);
  return parsed.core;
}

/**
 * Write-time guard used by customer/supplier forms. A value that looks like a
 * structured MF (8 or 13 normalized characters starting with 7 digits) must
 * carry the correct control letter. Free-text legacy values are left alone;
 * the future TTN adapter will apply the strict e-invoice rule.
 */
export function validateMfForWrite(value: unknown): { ok: boolean; error?: string } {
  const parsed = parseTunisianMf(value);
  if (!parsed.normalized) return { ok: true };
  const looksStructured = /^\d{7}/.test(parsed.normalized) &&
    (parsed.normalized.length === 8 || parsed.normalized.length === 13);
  if (!looksStructured) return { ok: true };
  if (parsed.isValid) return { ok: true };
  return { ok: false, error: parsed.issues.join(' ') };
}
