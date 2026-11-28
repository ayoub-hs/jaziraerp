import type { Database as DatabaseType } from 'better-sqlite3';
import { parseTunisianMf } from '../../shared/tunisianMf.js';

export type FiscalIdentityStatus = 'VALID' | 'DRAFT' | 'INVALID';

export interface FiscalIdentity {
  tax_id: string;
  normalized: string;
  status: FiscalIdentityStatus;
  isValid: boolean;
  issues: string[];
}

/**
 * The shop fiscal identity is derived from the current `tax_id` setting.
 * DRAFT means no MF is configured; INVALID means one is present but malformed.
 * Only VALID may issue a new FAC/legal invoice number.
 */
export function getFiscalIdentity(db: DatabaseType): FiscalIdentity {
  const row: any = db.prepare("SELECT value FROM settings WHERE key = 'tax_id'").get();
  const parsed = parseTunisianMf(row?.value || '');
  const status: FiscalIdentityStatus = !parsed.normalized
    ? 'DRAFT'
    : parsed.isValid
      ? 'VALID'
      : 'INVALID';
  return {
    tax_id: parsed.raw,
    normalized: parsed.normalized,
    status,
    isValid: status === 'VALID',
    issues: parsed.issues
  };
}

export function fiscalIdentityErrorMessage(identity: FiscalIdentity): string {
  if (identity.status === 'DRAFT') {
    return 'Matricule fiscal de l’entreprise manquant : renseignez Paramètres → Entreprise avant d’émettre une facture.';
  }
  return `Matricule fiscal de l’entreprise invalide : ${identity.issues.join(' ')} Corrigez Paramètres → Entreprise avant d’émettre une facture.`;
}
