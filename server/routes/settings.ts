import { Router, Request, Response, NextFunction } from 'express';
import { getDb } from '../db/index.js';
import {
  SHIPPED_MODULES,
  isPreset,
  isShippedModule,
  normalizeModules,
  type ERPModule
} from '../../shared/modules.js';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import {
  DEFAULT_ENABLED_PAYMENT_METHODS,
  normalizeStoredPaymentMethods,
  parsePaymentMethodsInput
} from '../../shared/paymentMethods.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { backupService } from '../services/backupService.js';
import { parseServiceTiers } from '../../shared/servicePricing.js';
import {
  POS_PROFILE_SETTING_DEFAULTS,
  POS_PROFILES,
  CATALOGUE_MODES,
  PRICING_MODES,
  STOCK_MODES,
  RECEIPT_MODES,
  POS_FLAG_DEFINITIONS
} from '../../shared/posProfile.js';
import { CASH_ROUNDING_MODES } from '../../shared/cashRounding.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';

export const settingsRouter = Router();

const MAX_LENGTHS: Record<string, number> = {
  shop_name: 60,
  shop_subtitle: 60,
  shop_address: 120,
  shop_city: 60,
  shop_postal_code: 10,
  shop_country: 3,
  shop_rib: 20,
  shop_phone: 30,
  tax_id: 30,
  business_preset: 30,
  modules_configured: 1,
  withholding_agent: 1,
  legal_form: 40,
  taxpayer_category: 2,
  tax_residence: 1,
  activity: 120,
  email: 120,
  fiscal_year_start_month: 2,
  vat_regime: 40,
  default_sale_tax_profile_id: 64,
  default_purchase_tax_profile_id: 64,
  receipt_legal_mentions: 500,
  invoice_legal_mentions: 1000,
  delivery_note_legal_mentions: 1000,
  gift_receipt_terms: 500,
  gift_receipt_validity_days: 3,
  document_retention_years: 4,
  document_retention_note: 500,
  sale_timbre_mode: 20,
  large_surface_ticket_timbre: 1,
  vat_retention_rate: 3,
  cash_rounding_mode: 20,
  comptoir_stock_priority: 10,
  deferred_invoice_timbre: 1,
  deferred_invoice_require_customer: 1,
  comptoir_vat_treatment: 20,
  fiscal_origin_mode: 10,
  enabled_modules: 1000,
  enabled_payment_methods: 200
};

const WHITELIST_KEYS = [
  'shop_name',
  'shop_subtitle',
  'shop_address',
  'shop_city',
  'shop_postal_code',
  'shop_country',
  'shop_rib',
  'shop_phone',
  'tax_id',
  'default_retail_markup_percent',
  'default_wholesale_markup_percent',
  'business_preset',
  'modules_configured',
  'withholding_agent',
  'legal_form',
  'taxpayer_category',
  'tax_residence',
  'activity',
  'email',
  'fiscal_year_start_month',
  'vat_regime',
  'default_sale_tax_profile_id',
  'default_purchase_tax_profile_id',
  'receipt_legal_mentions',
  'invoice_legal_mentions',
  'delivery_note_legal_mentions',
  'gift_receipt_terms',
  'gift_receipt_validity_days',
  'document_retention_years',
  'document_retention_note',
  'sale_timbre_mode',
  'large_surface_ticket_timbre',
  'vat_retention_rate',
  'comptoir_stock_priority',
  'deferred_invoice_timbre',
  'deferred_invoice_require_customer',
  'comptoir_vat_treatment',
  'fiscal_origin_mode',
  'enabled_modules',
  'enabled_payment_methods',
  'printer_width'
] as const;

export interface ShopSettings {
  shop_name: string;
  shop_subtitle: string;
  shop_address: string;
  shop_city: string;
  shop_postal_code: string;
  shop_country: string;
  shop_rib: string;
  shop_phone: string;
  tax_id: string;
  default_retail_markup_percent: string;
  default_wholesale_markup_percent: string;
  business_preset: string;
  modules_configured: string;
  withholding_agent: string;
  legal_form: string;
  taxpayer_category: string;
  tax_residence: string;
  activity: string;
  email: string;
  fiscal_year_start_month: string;
  vat_regime: string;
  default_sale_tax_profile_id: string;
  default_purchase_tax_profile_id: string;
  receipt_legal_mentions: string;
  invoice_legal_mentions: string;
  delivery_note_legal_mentions: string;
  gift_receipt_terms: string;
  gift_receipt_validity_days: string;
  document_retention_years: string;
  document_retention_note: string;
  sale_timbre_mode: string;
  large_surface_ticket_timbre: string;
  vat_retention_rate: string;
  comptoir_stock_priority: string;
  deferred_invoice_timbre: string;
  deferred_invoice_require_customer: string;
  comptoir_vat_treatment: string;
  fiscal_origin_mode: string;
  enabled_modules: string;
  enabled_payment_methods: string;
  printer_width: string;
}

export function getShopSettingsFromDb(db = getDb()): ShopSettings {
  const rows: any[] = db.prepare(`
    SELECT key, value FROM settings 
    WHERE key IN ('shop_name', 'shop_subtitle', 'shop_address', 'shop_city', 'shop_postal_code', 'shop_country', 'shop_rib', 'shop_phone', 'tax_id', 'default_retail_markup_percent', 'default_wholesale_markup_percent', 'business_preset', 'modules_configured', 'withholding_agent', 'legal_form', 'taxpayer_category', 'tax_residence', 'activity', 'email', 'fiscal_year_start_month', 'vat_regime', 'default_sale_tax_profile_id', 'default_purchase_tax_profile_id', 'receipt_legal_mentions', 'invoice_legal_mentions', 'delivery_note_legal_mentions', 'gift_receipt_terms', 'gift_receipt_validity_days', 'document_retention_years', 'document_retention_note', 'sale_timbre_mode', 'large_surface_ticket_timbre', 'vat_retention_rate', 'comptoir_stock_priority', 'deferred_invoice_timbre', 'deferred_invoice_require_customer', 'comptoir_vat_treatment', 'fiscal_origin_mode', 'enabled_modules', 'enabled_payment_methods', 'printer_width')
  `).all();

  const settings: ShopSettings = {
    shop_name: DEFAULT_SHOP_NAME,
    shop_subtitle: '',
    shop_address: '',
    shop_city: '',
    shop_postal_code: '',
    shop_country: 'TN',
    shop_rib: '',
    shop_phone: '',
    tax_id: '',
    default_retail_markup_percent: '',
    default_wholesale_markup_percent: '',
    business_preset: '',
    modules_configured: '0',
    withholding_agent: '0',
    legal_form: '',
    taxpayer_category: '',
    tax_residence: '1',
    activity: '',
    email: '',
    fiscal_year_start_month: '1',
    vat_regime: '',
    default_sale_tax_profile_id: '',
    default_purchase_tax_profile_id: '',
    receipt_legal_mentions: '',
    invoice_legal_mentions: '',
    delivery_note_legal_mentions: '',
    gift_receipt_terms: '',
    gift_receipt_validity_days: '30',
    document_retention_years: '',
    document_retention_note: '',
    sale_timbre_mode: 'STANDARD',
    large_surface_ticket_timbre: '0',
    vat_retention_rate: '25',
    comptoir_stock_priority: 'LIBRE',
    deferred_invoice_timbre: '1',
    deferred_invoice_require_customer: '0',
    comptoir_vat_treatment: 'DEFERRED',
    fiscal_origin_mode: 'LEGACY',
    enabled_modules: '',
    enabled_payment_methods: JSON.stringify(DEFAULT_ENABLED_PAYMENT_METHODS),
    printer_width: '58'
  };

  for (const row of rows) {
    if (row.key === 'shop_name') {
      settings.shop_name = row.value || DEFAULT_SHOP_NAME;
    } else if (row.key in settings) {
      (settings as any)[row.key] = row.value || '';
    }
  }

  // A missing/empty selection is only "show the shipped set" before the first
  // explicit setup. Once modules_configured=1, a missing or corrupt value must
  // fail closed to core-only, never to all modules.
  const configured = settings.modules_configured === '1';
  const noStoredSelection = settings.enabled_modules.trim() === '';
  let modules: ERPModule[] = !configured && noStoredSelection
    ? [...SHIPPED_MODULES]
    : normalizeModules(settings.enabled_modules);

  // TEJ is compliance-locked: an agent de retenue cannot hide the TEJ surface.
  if (settings.withholding_agent === '1' && !modules.includes('tej_withholding')) {
    modules = normalizeModules([...modules, 'tej_withholding']);
  }

  settings.enabled_modules = JSON.stringify(modules);
  settings.enabled_payment_methods = JSON.stringify(
    normalizeStoredPaymentMethods(settings.enabled_payment_methods)
  );
  return settings;
}

const GENERAL_SETTINGS_DEFAULTS: Record<string, string> = {
  ...POS_PROFILE_SETTING_DEFAULTS,
  cash_rounding_mode: 'NONE',
  pos_delivery_enabled: '0',
  pos_price_approval_enabled: '0',
  offline_late_flag_hours: '48',
  cash_out_approval_threshold: '100.000',
  wallet_topup_card_enabled: '0',
  stock_reservation_policy: 'BLOCK_ONLY',
  loyalty_enabled: '0',
  loyalty_earn_rate: '1',
  loyalty_point_value: '0.010',
  loyalty_min_redeem_points: '100',
  loyalty_max_redeem_percent: '50',
  default_delivery_fee: '5.000',
  printer_width: '58',
  service_price_copy_bw: '0.100',
  service_price_copy_color: '0.500',
  service_price_print_bw: '0.150',
  service_price_print_color: '0.600',
  service_price_plastif: '1.000',
  service_price_reliure: '1.500',
  service_pricing_tiers: '[]'
};

/**
 * Reads the general settings map, filtered to displayable keys only.
 *
 * The settings table also holds credential material (`pin_hash`,
 * `master_password_hash`, `install_salt`), auth state (`is_auth_configured`,
 * `is_locked`, lockout counters) and host paths (`external_backup_path`).
 * None of that may be exposed here: a leaked scrypt hash plus its salt makes
 * a 4-digit PIN recoverable offline.
 */
export function readGeneralSettings(db = getDb()): Record<string, string> {
  const allowed = new Set<string>([
    ...Object.keys(GENERAL_SETTINGS_DEFAULTS),
    ...WHITELIST_KEYS
  ]);
  const rows: any[] = db.prepare('SELECT key, value FROM settings').all();
  const result: Record<string, string> = { ...GENERAL_SETTINGS_DEFAULTS };
  for (const row of rows) {
    if (allowed.has(row.key) || DYNAMIC_SETTING_PATTERN.test(row.key)) {
      result[row.key] = row.value || '';
    }
  }
  return result;
}

// GET /api/settings - general settings key-value map (whitelisted keys only)
settingsRouter.get('/', (req: Request, res: Response) => {
  res.json(readGeneralSettings());
});

/** Service price keys are written on demand by the copy/print pricing UI. */
const DYNAMIC_SETTING_PATTERN = /^service_price_[a-z0-9_]{1,40}$/;

function isWritableGeneralKey(key: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(GENERAL_SETTINGS_DEFAULTS, key) ||
    DYNAMIC_SETTING_PATTERN.test(key)
  );
}

const POS_PROFILE_VALUE_SETS: Record<string, readonly string[]> = {
  pos_profile: POS_PROFILES,
  catalogue_mode: CATALOGUE_MODES,
  pricing_mode: PRICING_MODES,
  stock_mode: STOCK_MODES,
  receipt_mode: RECEIPT_MODES,
  cash_rounding_mode: CASH_ROUNDING_MODES,
  stock_reservation_policy: ['BLOCK_ONLY', 'ALL'] as const
};

/**
 * Profile/mode values are validated at the write boundary so a typo cannot
 * silently become the default later. Flags are strict 0/1.
 */
function validateGeneralSettingValue(key: string, value: unknown): string | null {
  const allowed = POS_PROFILE_VALUE_SETS[key];
  if (allowed) {
    const normalized = String(value ?? '').trim().toUpperCase();
    return allowed.includes(normalized)
      ? null
      : `${key} doit être l'une des valeurs: ${allowed.join(', ')}.`;
  }
  if (POS_FLAG_DEFINITIONS.some(definition => definition.settingKey === key)) {
    const normalized = String(value ?? '').trim();
    return normalized === '0' || normalized === '1'
      ? null
      : `${key} doit être 0 ou 1.`;
  }
  if (key === 'wallet_topup_card_enabled') {
    const normalized = String(value ?? '').trim();
    return normalized === '0' || normalized === '1'
      ? null
      : 'wallet_topup_card_enabled doit être 0 ou 1.';
  }
  if (key === 'cash_out_approval_threshold') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0
      ? null
      : 'cash_out_approval_threshold doit être un montant positif ou nul.';
  }
  if (key === 'offline_late_flag_hours') {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 8760
      ? null
      : 'offline_late_flag_hours doit être un entier entre 1 et 8760.';
  }
  if (key === 'loyalty_enabled') {
    const normalized = String(value ?? '').trim();
    return normalized === '0' || normalized === '1'
      ? null
      : 'loyalty_enabled doit être 0 ou 1.';
  }
  if (key === 'loyalty_earn_rate' || key === 'loyalty_point_value'
      || key === 'loyalty_min_redeem_points' || key === 'loyalty_max_redeem_percent') {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return `${key} doit être un nombre positif.`;
    }
    if (key === 'loyalty_point_value' && parsed <= 0) {
      return 'loyalty_point_value doit être strictement positif.';
    }
    if (key === 'loyalty_max_redeem_percent' && parsed > 100) {
      return 'loyalty_max_redeem_percent doit être entre 0 et 100.';
    }
    if (key === 'loyalty_min_redeem_points' && !Number.isInteger(parsed)) {
      return 'loyalty_min_redeem_points doit être un entier.';
    }
    return null;
  }
  return null;
}

// POST/PUT /api/settings - update general key-value settings (whitelist only)
const handleSettingsUpdate = (req: Request, res: Response) => {
  const db = getDb();
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Le corps de la requête doit être un objet' });
    return;
  }

  const entries = Object.entries(body);
  const rejected = entries
    .map(([k]) => k)
    .filter(k => !isWritableGeneralKey(k));
  if (rejected.length > 0) {
    // Fail closed: a partial write would hide the caller's mistake and an
    // allowlist bypass is exactly how `is_auth_configured` used to be reset.
    res.status(400).json({
      error: `Clé(s) de paramètre non autorisée(s): ${rejected.join(', ')}`
    });
    return;
  }

  const normalizedEntries: [string, any][] = [];
  for (const [key, value] of entries) {
    const validationError = validateGeneralSettingValue(key, value);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }
    if (key === 'service_pricing_tiers') {
      const parsed = parseServiceTiers(value);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      normalizedEntries.push([key, JSON.stringify(parsed.tiers)]);
    } else {
      normalizedEntries.push([key, value]);
    }
  }

  const before = readGeneralSettings(db);
  const stmt = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  const updateTx = db.transaction((items: [string, any][]) => {
    for (const [k, v] of items) {
      if (typeof v === 'string' || typeof v === 'number') {
        stmt.run(k, String(v).trim());
      }
    }
  });
  updateTx(normalizedEntries);

  const after = readGeneralSettings(db);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'SETTINGS_UPDATED',
    entity_type: 'SETTINGS',
    entity_id: 'general',
    before,
    after
  });
  res.json(after);
};

settingsRouter.post('/', requireAdmin, handleSettingsUpdate);
settingsRouter.put('/', requireAdmin, handleSettingsUpdate);

// GET /api/settings/shop - returns the 5 shop settings values
settingsRouter.get('/shop', (req: Request, res: Response) => {
  const db = getDb();
  res.json(getShopSettingsFromDb(db));
});

type EnabledModulesParseResult =
  | { ok: true; modules: ERPModule[] }
  | { ok: false; error: string };

/**
 * Validates an `enabled_modules` payload.
 *
 * Accepted: an array or a JSON array string. An empty array is a valid
 * core-only configuration. Retired, planned and unknown ids are rejected
 * rather than silently dropped, so a bad client cannot hide a mistake.
 */
function parseEnabledModulesInput(value: unknown): EnabledModulesParseResult {
  let raw: unknown[];

  if (Array.isArray(value)) {
    raw = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return { ok: true, modules: [] };
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: '"enabled_modules" doit être un tableau JSON d’identifiants de modules' };
    }
    if (!Array.isArray(parsed)) {
      return { ok: false, error: '"enabled_modules" doit être un tableau JSON d’identifiants de modules' };
    }
    raw = parsed;
  } else {
    return { ok: false, error: '"enabled_modules" doit être un tableau ou une chaîne JSON' };
  }

  const invalid = raw.filter(id => typeof id !== 'string' || !isShippedModule(id));
  if (invalid.length > 0) {
    return {
      ok: false,
      error: `Module(s) inconnu(s), retiré(s) ou indisponible(s) : ${invalid.map(String).join(', ')}. Les capacités principales sont implicites et ne doivent pas être listées.`
    };
  }

  return { ok: true, modules: normalizeModules(raw) };
}

/**
 * Module onboarding writes require an ADMIN session. Fresh installs obtain one
 * from `POST /api/auth/setup`; existing installs log in with the master
 * password. Peer IP is not a trust boundary because a same-host reverse proxy
 * makes every request look like loopback.
 */
function requireAdminOrModuleOnboarding(req: Request, res: Response, next: NextFunction): void {
  requireAdmin(req, res, next);
}

// PUT /api/settings/shop - updates shop settings (whitelist 5 keys, string required, trims, max length check)
const handleShopSettingsUpdate = (req: Request, res: Response) => {
  const db = getDb();
  const body = req.body;

  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: 'Le corps de la requête doit être un objet' });
    return;
  }

  const updates: Record<string, string> = {};

  for (const key of WHITELIST_KEYS) {
    if (key in body) {
      const val = body[key];
      if (key === 'default_retail_markup_percent' || key === 'default_wholesale_markup_percent') {
        if (val === '' || val === null || val === undefined) {
          updates[key] = '';
        } else if (typeof val === 'number') {
          if (isNaN(val) || val < 0 || val > 1000) {
            res.status(400).json({ error: `« ${key} » doit être un nombre entre 0 et 1000` });
            return;
          }
          updates[key] = String(val);
        } else if (typeof val === 'string') {
          const trimmed = val.trim();
          if (trimmed === '') {
            updates[key] = '';
          } else {
            const num = Number(trimmed);
            if (isNaN(num) || num < 0 || num > 1000) {
              res.status(400).json({ error: `« ${key} » doit être un nombre entre 0 et 1000` });
              return;
            }
            updates[key] = trimmed;
          }
        } else {
          res.status(400).json({ error: `« ${key} » doit être un nombre entre 0 et 1000` });
          return;
        }
      } else if (key === 'enabled_modules') {
        const parsed = parseEnabledModulesInput(val);
        if (!parsed.ok) {
          res.status(400).json({ error: parsed.error });
          return;
        }
        updates[key] = JSON.stringify(parsed.modules);
      } else if (key === 'enabled_payment_methods') {
        const parsed = parsePaymentMethodsInput(val);
        if (!parsed.ok) {
          res.status(400).json({ error: parsed.error });
          return;
        }
        updates[key] = JSON.stringify(parsed.methods);
      } else if (key === 'gift_receipt_validity_days') {
        const days = Number(val);
        if (!Number.isInteger(days) || days < 1 || days > 365) {
          res.status(400).json({ error: '"gift_receipt_validity_days" doit être un entier entre 1 et 365' });
          return;
        }
        updates[key] = String(days);
      } else if (key === 'printer_width') {
        if (val !== '58' && val !== '80') {
          res.status(400).json({ error: '"printer_width" doit être "58" ou "80"' });
          return;
        }
        updates[key] = val;
      } else if (key === 'business_preset') {
        if (typeof val !== 'string') {
          res.status(400).json({ error: '"business_preset" doit être une chaîne de caractères' });
          return;
        }
        const trimmed = val.trim();
        if (trimmed !== '' && !isPreset(trimmed)) {
          res.status(400).json({ error: `Preset d’activité inconnu : ${trimmed}` });
          return;
        }
        updates[key] = trimmed;
      } else if (key === 'modules_configured' || key === 'withholding_agent' || key === 'tax_residence') {
        if (val === '1' || val === 1 || val === true) {
          updates[key] = '1';
        } else if (val === '0' || val === 0 || val === false) {
          updates[key] = '0';
        } else {
          res.status(400).json({ error: `« ${key} » doit être "0" ou "1"` });
          return;
        }
      } else if (key === 'shop_rib') {
        const trimmed = String(val ?? '').trim();
        if (trimmed !== '' && !/^\d{20}$/.test(trimmed)) {
          res.status(400).json({ error: 'shop_rib doit comporter exactement 20 chiffres.' });
          return;
        }
        updates[key] = trimmed;
      } else if (key === 'shop_postal_code') {
        const trimmed = String(val ?? '').trim();
        if (trimmed !== '' && !/^\d{4}$/.test(trimmed)) {
          res.status(400).json({ error: 'shop_postal_code doit comporter 4 chiffres.' });
          return;
        }
        updates[key] = trimmed;
      } else if (key === 'shop_country') {
        const normalized = String(val ?? '').trim().toUpperCase();
        if (normalized !== '' && !/^[A-Z]{2,3}$/.test(normalized)) {
          res.status(400).json({ error: 'shop_country doit être un code pays ISO (ex: TN).' });
          return;
        }
        updates[key] = normalized || 'TN';
      } else if (key === 'sale_timbre_mode') {
        const normalized = String(val ?? '').trim().toUpperCase();
        if (normalized !== 'NONE' && normalized !== 'STANDARD' && normalized !== 'LARGE_SURFACE') {
          res.status(400).json({ error: 'sale_timbre_mode doit être NONE, STANDARD ou LARGE_SURFACE.' });
          return;
        }
        updates[key] = normalized;
      } else if (key === 'large_surface_ticket_timbre') {
        const normalized = String(val ?? '').trim();
        if (normalized !== '0' && normalized !== '1') {
          res.status(400).json({ error: 'large_surface_ticket_timbre doit être 0 ou 1.' });
          return;
        }
        updates[key] = normalized;
      } else if (key === 'vat_retention_rate') {
        const rate = Number(val);
        if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
          res.status(400).json({ error: 'vat_retention_rate doit être un pourcentage entre 0 et 100.' });
          return;
        }
        updates[key] = String(rate);
      } else if (key === 'fiscal_origin_mode') {
        const normalized = String(val ?? '').trim().toUpperCase();
        if (normalized !== 'LEGACY' && normalized !== 'ENABLED') {
          res.status(400).json({ error: 'fiscal_origin_mode doit être LEGACY ou ENABLED.' });
          return;
        }
        updates[key] = normalized;
      } else if (key === 'comptoir_stock_priority') {
        // Deprecated: kept for old clients. A vente comptoir always consumes
        // the stock libre pool first, so the value is normalised and unused.
        updates[key] = 'LIBRE';
      } else if (key === 'deferred_invoice_timbre' || key === 'deferred_invoice_require_customer') {
        const normalized = String(val ?? '').trim();
        if (normalized !== '0' && normalized !== '1') {
          res.status(400).json({ error: `${key} doit être 0 ou 1.` });
          return;
        }
        updates[key] = normalized;
      } else if (key === 'comptoir_vat_treatment') {
        const normalized = String(val ?? '').trim().toUpperCase();
        if (normalized !== 'DEFERRED') {
          res.status(400).json({ error: 'comptoir_vat_treatment doit être DEFERRED (modèle A).' });
          return;
        }
        updates[key] = normalized;
      } else if (key === 'taxpayer_category') {        if (typeof val !== 'string') {
          res.status(400).json({ error: '"taxpayer_category" doit être une chaîne de caractères' });
          return;
        }
        const normalized = val.trim().toUpperCase();
        if (normalized !== '' && normalized !== 'PM' && normalized !== 'PP') {
          res.status(400).json({ error: 'taxpayer_category doit être PM, PP ou vide.' });
          return;
        }
        updates[key] = normalized;
      } else if (key === 'fiscal_year_start_month') {
        const month = Number(val);
        if (!Number.isInteger(month) || month < 1 || month > 12) {
          res.status(400).json({ error: 'fiscal_year_start_month doit être un mois entre 1 et 12.' });
          return;
        }
        updates[key] = String(month);
      } else if (key === 'email') {
        if (typeof val !== 'string') {
          res.status(400).json({ error: '"email" doit être une chaîne de caractères' });
          return;
        }
        const trimmed = val.trim();
        if (trimmed.length > MAX_LENGTHS.email) {
          res.status(400).json({ error: `Le champ « email » dépasse ${MAX_LENGTHS.email} caractères.` });
          return;
        }
        if (trimmed !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
          res.status(400).json({ error: 'Adresse email invalide.' });
          return;
        }
        updates[key] = trimmed;
      } else if (
        key === 'default_sale_tax_profile_id' ||
        key === 'default_purchase_tax_profile_id'
      ) {
        if (typeof val !== 'string') {
          res.status(400).json({ error: `« ${key} » doit être une chaîne de caractères` });
          return;
        }
        const profileId = val.trim();
        if (profileId !== '') {
          const expected = key === 'default_sale_tax_profile_id' ? 'SALE' : 'PURCHASE';
          const profile: any = db
            .prepare('SELECT id, applies_to, active FROM tax_profiles WHERE id = ?')
            .get(profileId);
          if (!profile) {
            res.status(400).json({ error: `Profil fiscal introuvable: ${profileId}` });
            return;
          }
          if (profile.active !== 1) {
            res.status(400).json({ error: 'Le profil fiscal sélectionné est inactif.' });
            return;
          }
          if (profile.applies_to !== expected) {
            res.status(400).json({
              error: `Ce profil est de type ${profile.applies_to}; un défaut ${expected} est attendu.`
            });
            return;
          }
        }
        updates[key] = profileId;
      } else {
        if (typeof val !== 'string') {
          res.status(400).json({ error: `« ${key} » doit être une chaîne de caractères` });
          return;
        }
        const trimmed = val.trim();
        const maxLen = MAX_LENGTHS[key];
        if (maxLen && trimmed.length > maxLen) {
          res.status(400).json({ 
            error: `« ${key} » dépasse la longueur maximale de ${maxLen} caractères (reçu : ${trimmed.length})` 
          });
          return;
        }
        updates[key] = trimmed;
      }
    }
  }

  // An explicit module selection is itself a completed configuration. Deriving
  // this flag prevents a direct API write from leaving the wizard armed with a
  // stale/absent enabled_modules value.
  if ('enabled_modules' in updates && !('modules_configured' in updates)) {
    updates.modules_configured = '1';
  }

  // Execute in one transaction
  const updateTx = db.transaction((toUpdate: Record<string, string>) => {
    const stmt = db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    for (const [k, v] of Object.entries(toUpdate)) {
      stmt.run(k, v);
    }
  });

  const before = getShopSettingsFromDb(db);
  updateTx(updates);

  const after = getShopSettingsFromDb(db);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'SETTINGS_SHOP_UPDATED',
    entity_type: 'SETTINGS',
    entity_id: 'shop',
    before,
    after
  });
  res.json(after);
};

settingsRouter.put('/shop', requireAdminOrModuleOnboarding, handleShopSettingsUpdate);
settingsRouter.post('/shop', requireAdminOrModuleOnboarding, handleShopSettingsUpdate);

// GET /api/settings/storage - get external backup storage config
settingsRouter.get('/storage', requireAdmin, (req: Request, res: Response) => {
  const db = getDb();
  const pathRow: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_path'").get();
  const autoBackupRow: any = db.prepare("SELECT value FROM settings WHERE key = 'auto_backup_on_z_report'").get();
  const skippedRow: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_skipped'").get();
  const configuredPath = pathRow?.value || '';
  let sameFilesystem = false;
  if (configuredPath) {
    try {
      sameFilesystem = backupService.getExternalBackupStatus(configuredPath).same_filesystem;
    } catch {
      sameFilesystem = false;
    }
  }
  res.json({
    external_backup_path: configuredPath,
    auto_backup_on_z_report: autoBackupRow?.value === '1' || autoBackupRow?.value === 'true' ? '1' : '0',
    external_backup_skipped: skippedRow?.value === '1' ? '1' : '0',
    external_backup_same_filesystem: sameFilesystem
  });
});

// PUT /api/settings/storage - update external backup storage config
settingsRouter.put('/storage', requireAdmin, (req: Request, res: Response) => {
  const db = getDb();
  const { external_backup_path, auto_backup_on_z_report, external_backup_skipped } = req.body || {};
  const stmt = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  if (typeof external_backup_path === 'string') {
    stmt.run('external_backup_path', external_backup_path.trim());
  }
  if (auto_backup_on_z_report !== undefined) {
    stmt.run('auto_backup_on_z_report', auto_backup_on_z_report === '1' || auto_backup_on_z_report === true ? '1' : '0');
  }
  if (external_backup_skipped !== undefined) {
    stmt.run('external_backup_skipped', external_backup_skipped === '1' || external_backup_skipped === true ? '1' : '0');
  }
  const pathRow: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_path'").get();
  const autoBackupRow: any = db.prepare("SELECT value FROM settings WHERE key = 'auto_backup_on_z_report'").get();
  const skippedRow: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_skipped'").get();
  res.json({
    external_backup_path: pathRow?.value || '',
    auto_backup_on_z_report: autoBackupRow?.value || '0',
    external_backup_skipped: skippedRow?.value === '1' ? '1' : '0'
  });
});

// GET /api/settings/commercial-paper-layout - get calibration offsets
settingsRouter.get('/commercial-paper-layout', (req: Request, res: Response) => {
  const db = getDb();
  const rows: any[] = db.prepare(`
    SELECT key, value FROM settings WHERE key IN (
      'check_print_offset_x_mm', 'check_print_offset_y_mm',
      'traite_print_offset_x_mm', 'traite_print_offset_y_mm',
      'check_default_city'
    )
  `).all();
  const result: Record<string, string> = {
    check_print_offset_x_mm: '0',
    check_print_offset_y_mm: '0',
    traite_print_offset_x_mm: '0',
    traite_print_offset_y_mm: '0',
    check_default_city: ''
  };
  for (const r of rows) {
    result[r.key] = r.value || '';
  }
  res.json(result);
});

// PUT /api/settings/commercial-paper-layout - update calibration offsets
settingsRouter.put('/commercial-paper-layout', requireAdmin, (req: Request, res: Response) => {
  const db = getDb();
  const body = req.body || {};
  const allowed = ['check_print_offset_x_mm', 'check_print_offset_y_mm', 'traite_print_offset_x_mm', 'traite_print_offset_y_mm', 'check_default_city'];
  const stmt = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  for (const k of allowed) {
    if (k in body && typeof body[k] === 'string') {
      stmt.run(k, body[k].trim());
    } else if (k in body && typeof body[k] === 'number') {
      stmt.run(k, String(body[k]));
    }
  }
  const rows: any[] = db.prepare(`
    SELECT key, value FROM settings WHERE key IN (
      'check_print_offset_x_mm', 'check_print_offset_y_mm',
      'traite_print_offset_x_mm', 'traite_print_offset_y_mm',
      'check_default_city'
    )
  `).all();
  const result: Record<string, string> = {
    check_print_offset_x_mm: '0',
    check_print_offset_y_mm: '0',
    traite_print_offset_x_mm: '0',
    traite_print_offset_y_mm: '0',
    check_default_city: ''
  };
  for (const r of rows) {
    result[r.key] = r.value || '';
  }
  res.json(result);
});
