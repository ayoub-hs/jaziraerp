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
const TVA_CODES = new Set(['A', 'P', 'B', 'D', 'N']);
const CATEGORY_CODES = new Set(['M', 'C', 'P', 'N', 'E']);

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
  }

  if (normalized.length === 8) {
    return {
      ...base,
      fiscalNumber,
      controlKey,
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
