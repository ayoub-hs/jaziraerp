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

  // T25: external (off-machine) backup gate. Blocking on first run until a
  // configured path passes an access test (or a copy exists) or the owner
  // explicitly skips it; warn when the newest external copy is over 48 h old.
  const readSetting = (key: string): string => {
    try {
      const row: any = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
      return String(row?.value || '');
    } catch {
      return '';
    }
  };
  const externalPath = readSetting('external_backup_path').trim();
  const externalSkipped = readSetting('external_backup_skipped') === '1';
  const testedPath = readSetting('external_backup_tested_path').trim();
  if (!externalPath) {
    checks.push({
      id: 'external_backup',
      label: 'Copie externe',
      status: externalSkipped ? 'ok' : 'blocking',
      message: externalSkipped
        ? 'Copie externe ignorée explicitement par l’administrateur.'
        : 'Aucun emplacement de copie externe : configurez un chemin ou ignorez explicitement ce point (Paramètres → Sauvegardes).'
    });
  } else {
    const external = backupService.getExternalBackupStatus(externalPath);
    if (!external.accessible) {
      checks.push({
        id: 'external_backup',
        label: 'Copie externe',
        status: 'blocking',
        message: 'Emplacement de copie externe inaccessible : vérifiez le volume et les permissions.'
      });
    } else if (external.newest_age_hours === null) {
      const wasTested = testedPath === externalPath;
      checks.push({
        id: 'external_backup',
        label: 'Copie externe',
        status: wasTested ? 'warn' : 'blocking',
        message: wasTested
          ? 'Accès externe validé, aucune copie créée pour le moment.'
          : 'Chemin de copie externe configuré mais jamais testé : lancez « Tester accès » ou une première copie.'
      });
    } else if (external.integrity_ok === false) {
      checks.push({
        id: 'external_backup',
        label: 'Copie externe',
        status: 'blocking',
        message: 'Dernière copie externe illisible ou corrompue (intégrité SQLite en échec) : refaites une copie externe.'
      });
    } else if (external.newest_age_hours > 48) {
      checks.push({
        id: 'external_backup',
        label: 'Copie externe',
        status: 'warn',
        message: `Dernière copie externe il y a ${Math.round(external.newest_age_hours)} h (seuil : 48 h).${external.same_filesystem ? ' Attention : même système de fichiers que la base.' : ''}`
      });
    } else if (external.same_filesystem) {
      checks.push({
        id: 'external_backup',
        label: 'Copie externe',
        status: 'warn',
        message: `${external.count} copie(s) externe(s), dernière il y a ${Math.round(external.newest_age_hours ?? 0)} h — mais même système de fichiers que la base : ce n’est pas une vraie copie hors machine.`
      });
    } else {
      checks.push({
        id: 'external_backup',
        label: 'Copie externe',
        status: 'ok',
        message: `${external.count} copie(s) externe(s), dernière il y a ${Math.round(external.newest_age_hours ?? 0)} h.`
      });
    }
  }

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
