import { getDb } from '../db/index.js';
import { getEnabledModulesFromDb } from '../middleware/moduleGuard.js';
import { readGeneralSettings } from '../routes/settings.js';
import { backupService } from './backupService.js';
import {
  CAPABILITY_DEFINITIONS,
  capabilityLabel,
  resolveCapabilities,
  type CapabilityKey,
  type CapabilitySnapshot
} from '../../shared/capabilities.js';
import { normalizeStoredPaymentMethods } from '../../shared/paymentMethods.js';
import {
  POS_FLAG_DEFINITIONS,
  resolvePosProfile,
  type ResolvedPosProfile
} from '../../shared/posProfile.js';

export interface CapabilitySnapshotResponse {
  version: 1;
  capabilities: CapabilitySnapshot;
  profile: ResolvedPosProfile;
  definitions: Array<{
    key: CapabilityKey;
    label: string;
    description: string;
    kind: 'feature' | 'config';
  }>;
}

export function getCapabilitySnapshot(db = getDb()): CapabilitySnapshotResponse {
  const modules = getEnabledModulesFromDb(db);
  const settings = readGeneralSettings(db);
  return {
    version: 1,
    capabilities: resolveCapabilities(modules, settings),
    profile: resolvePosProfile(settings),
    definitions: CAPABILITY_DEFINITIONS.map(definition => ({
      key: definition.key,
      label: definition.label,
      description: definition.description,
      kind: definition.kind
    }))
  };
}

export function getPosProfileManifest(): Array<{
  key: string;
  label: string;
  settingKey: string;
  phase: string;
  owner: string;
  dependsOn: readonly string[];
  conflictsWith: readonly string[];
}> {
  return POS_FLAG_DEFINITIONS.map(definition => ({
    key: definition.key,
    label: definition.label,
    settingKey: definition.settingKey,
    phase: definition.phase,
    owner: definition.owner,
    dependsOn: definition.dependsOn,
    conflictsWith: definition.conflictsWith
  }));
}

export interface CapabilityUsageRow {
  key: CapabilityKey;
  label: string;
  count: number;
}

export function getCapabilityUsage(db = getDb()): CapabilityUsageRow[] {
  const count = (sql: string, params: unknown[] = []): number => {
    try {
      const row: any = db.prepare(sql).get(...params);
      return Number(row?.count) || 0;
    } catch {
      return 0;
    }
  };

  return [
    {
      key: 'manufacturing',
      label: capabilityLabel('manufacturing'),
      count:
        count("SELECT COUNT(*) AS count FROM products WHERE stock_role = 'RAW_MATERIAL'") +
        count('SELECT COUNT(*) AS count FROM production_orders')
    },
    {
      key: 'containers',
      label: capabilityLabel('containers'),
      count:
        count('SELECT COUNT(*) AS count FROM container_types') +
        count('SELECT COUNT(*) AS count FROM customer_container_loans') +
        count('SELECT COUNT(*) AS count FROM container_transactions')
    },
    {
      key: 'reseller',
      label: capabilityLabel('reseller'),
      count: count("SELECT COUNT(*) AS count FROM customers WHERE type = 'RESELLER'")
    },
    {
      key: 'instruments',
      label: capabilityLabel('instruments'),
      count: count('SELECT COUNT(*) AS count FROM commercial_paper')
    },
    {
      key: 'finance',
      label: capabilityLabel('finance'),
      count: count('SELECT COUNT(*) AS count FROM general_expenses')
    },
    {
      key: 'tej_withholding',
      label: capabilityLabel('tej_withholding'),
      count: count('SELECT COUNT(*) AS count FROM withholding_certificates')
    },
    {
      key: 'online_ordering',
      label: capabilityLabel('online_ordering'),
      count: count(
        "SELECT COUNT(*) AS count FROM client_orders WHERE status NOT IN ('DELIVERED', 'CANCELLED')"
      )
    },
    {
      key: 'services.copy_tiers',
      label: capabilityLabel('services.copy_tiers'),
      count: count("SELECT COUNT(*) AS count FROM products WHERE item_type = 'SERVICE'")
    },
    {
      key: 'pos.delivery',
      label: capabilityLabel('pos.delivery'),
      count: 0
    },
    {
      key: 'pos.price_approval',
      label: capabilityLabel('pos.price_approval'),
      count: 0
    }
  ];
}

export type CapabilityHealthStatus = 'ok' | 'warn' | 'blocking';

export interface CapabilityHealthCheck {
  id: string;
  label: string;
  status: CapabilityHealthStatus;
  message: string;
}

export interface CapabilityHealthResponse {
  status: 'ok' | 'degraded' | 'blocking';
  checks: CapabilityHealthCheck[];
}

export function getCapabilityHealth(db = getDb()): CapabilityHealthResponse {
  const settings = readGeneralSettings(db);
  const snapshot = getCapabilitySnapshot(db).capabilities;
  const checks: CapabilityHealthCheck[] = [];

  const shopName = String(settings.shop_name || '').trim();
  const taxId = String(settings.tax_id || '').trim();
  checks.push({
    id: 'identity',
    label: 'Identité de l’entreprise',
    status: shopName && taxId ? 'ok' : 'warn',
    message: shopName && taxId
      ? 'Nom et matricule fiscal renseignés.'
      : 'Complétez le nom de l’entreprise et le matricule fiscal.'
  });

  let saleTaxProfiles = 0;
  try {
    const row: any = db.prepare(
      "SELECT COUNT(*) AS count FROM tax_profiles WHERE applies_to = 'SALE' AND active = 1"
    ).get();
    saleTaxProfiles = Number(row?.count) || 0;
  } catch {
    saleTaxProfiles = 0;
  }
  checks.push({
    id: 'sale_tax',
    label: 'Profil de TVA de vente',
    status: saleTaxProfiles > 0 ? 'ok' : 'blocking',
    message: saleTaxProfiles > 0
      ? `${saleTaxProfiles} profil(s) de vente actif(s).`
      : 'Aucun profil de TVA de vente actif.'
  });

  let sellableSkus = 0;
  try {
    const row: any = db.prepare(
      'SELECT COUNT(*) AS count FROM skus WHERE active = 1 AND is_sellable = 1'
    ).get();
    sellableSkus = Number(row?.count) || 0;
  } catch {
    sellableSkus = 0;
  }
  checks.push({
    id: 'catalog',
    label: 'Catalogue de vente',
    status: sellableSkus > 0 ? 'ok' : 'blocking',
    message: sellableSkus > 0
      ? `${sellableSkus} article(s) vendable(s).`
      : 'Aucun article vendable : importez le catalogue ou créez un article.'
  });

  const paymentMethods = normalizeStoredPaymentMethods(settings.enabled_payment_methods);
  checks.push({
    id: 'payments',
    label: 'Moyens de paiement',
    status: paymentMethods.length > 0 ? 'ok' : 'blocking',
    message: paymentMethods.length > 0
      ? paymentMethods.join(', ')
      : 'Aucun moyen de paiement actif.'
  });

  const printerWidth = String(settings.printer_width || '58');
  checks.push({
    id: 'printer',
    label: 'Imprimante',
    status: printerWidth === '58' || printerWidth === '80' ? 'ok' : 'warn',
    message: `Largeur ticket ${printerWidth} mm.`
  });

  let cashiers = 0;
  try {
    const row: any = db.prepare('SELECT COUNT(*) AS count FROM cashiers WHERE active = 1').get();
    cashiers = Number(row?.count) || 0;
  } catch {
    cashiers = 0;
  }
  checks.push({
    id: 'cashier',
    label: 'Caissier',
    status: cashiers > 0 ? 'ok' : 'warn',
    message: cashiers > 0 ? `${cashiers} caissier(s) actif(s).` : 'Aucun caissier actif.'
  });

  let backups = 0;
  try {
    backups = backupService.listBackups().length;
  } catch {
    backups = 0;
  }
  checks.push({
    id: 'backup',
    label: 'Sauvegarde',
    status: backups > 0 ? 'ok' : 'warn',
    message: backups > 0 ? `${backups} sauvegarde(s) disponible(s).` : 'Aucune sauvegarde locale.'
  });

  if (settings.withholding_agent === '1' && !snapshot.tej_withholding) {
    checks.push({
      id: 'tej_lock',
      label: 'TEJ obligatoire',
      status: 'blocking',
      message: 'Agent de retenue actif : le module TEJ doit rester actif.'
    });
  }

  const status = checks.some(check => check.status === 'blocking')
    ? 'blocking'
    : checks.some(check => check.status === 'warn')
      ? 'degraded'
      : 'ok';

  return { status, checks };
}
