export type PackagingRole = 'BOTTLE' | 'CAP' | 'LABEL' | 'PACKAGING';

export const PACKAGING_ROLES: readonly PackagingRole[] = ['BOTTLE', 'CAP', 'LABEL', 'PACKAGING'];

const ROLE_SYNONYMS: Record<PackagingRole, string[]> = {
  BOTTLE: ['bottle', 'flacon', 'bouteille', 'bidon', 'pot', 'tube'],
  CAP: ['cap', 'bouchon', 'capsule', 'couvercle'],
  LABEL: ['label', 'etiquette', 'étiquette'],
  PACKAGING: ['packaging', 'emballage', 'carton', 'box', 'caisse', 'coffret']
};

/** Normalizes an accent/case-insensitive category or free-text name. */
function normalize(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Infers a packaging role from a material category. The explicit
 * `raw_materials.packaging_role` column is authoritative; this helper is used
 * to backfill legacy rows and to prefill the material form.
 */
export function inferPackagingRole(category: string | null | undefined): PackagingRole | null {
  if (!category) return null;
  const normalized = normalize(String(category));
  for (const role of PACKAGING_ROLES) {
    if (ROLE_SYNONYMS[role].some(synonym => normalize(synonym) === normalized)) {
      return role;
    }
  }
  return null;
}

export function isPackagingRole(value: unknown): value is PackagingRole {
  return typeof value === 'string' && PACKAGING_ROLES.includes(value as PackagingRole);
}

export function normalizePackagingRole(value: unknown): PackagingRole | null {
  if (value === undefined || value === null || value === '') return null;
  if (!isPackagingRole(value)) {
    throw new Error('Rôle d’emballage invalide: BOTTLE, CAP, LABEL ou PACKAGING attendu.');
  }
  return value;
}
