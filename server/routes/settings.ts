import { Router, Request, Response } from 'express';
import { getDb } from '../db/index.js';

export const settingsRouter = Router();

const MAX_LENGTHS: Record<string, number> = {
  shop_name: 60,
  shop_subtitle: 60,
  shop_address: 120,
  shop_phone: 30,
  tax_id: 30,
  organization_type: 50,
  enabled_modules: 1000
};

const WHITELIST_KEYS = [
  'shop_name',
  'shop_subtitle',
  'shop_address',
  'shop_phone',
  'tax_id',
  'organization_type',
  'default_retail_markup_percent',
  'default_wholesale_markup_percent',
  'enabled_modules'
] as const;

export interface ShopSettings {
  shop_name: string;
  shop_subtitle: string;
  shop_address: string;
  shop_phone: string;
  tax_id: string;
  organization_type: string;
  default_retail_markup_percent: string;
  default_wholesale_markup_percent: string;
  enabled_modules: string;
}

export function getShopSettingsFromDb(db = getDb()): ShopSettings {
  const rows: any[] = db.prepare(`
    SELECT key, value FROM settings 
    WHERE key IN ('shop_name', 'shop_subtitle', 'shop_address', 'shop_phone', 'tax_id', 'organization_type', 'default_retail_markup_percent', 'default_wholesale_markup_percent', 'enabled_modules')
  `).all();

  const settings: ShopSettings = {
    shop_name: 'Société Al Jazira SHSP',
    shop_subtitle: '',
    shop_address: '',
    shop_phone: '',
    tax_id: '',
    organization_type: 'DETERGENT',
    default_retail_markup_percent: '',
    default_wholesale_markup_percent: '',
    enabled_modules: JSON.stringify([
      'inventory',
      'manufacturing',
      'bookshop',
      'reseller',
      'restaurant',
      'commercial_paper',
      'treasury',
      'tej_withholding'
    ])
  };

  for (const row of rows) {
    if (row.key === 'shop_name') {
      settings.shop_name = row.value || 'Société Al Jazira SHSP';
    } else if (row.key === 'organization_type') {
      settings.organization_type = row.value || 'DETERGENT';
    } else if (row.key in settings) {
      (settings as any)[row.key] = row.value || '';
    }
  }

  return settings;
}

const GENERAL_SETTINGS_DEFAULTS: Record<string, string> = {
  default_delivery_fee: '5.000',
  service_price_copy_bw: '0.100',
  service_price_copy_color: '0.500',
  service_price_print_bw: '0.150',
  service_price_print_color: '0.600',
  service_price_plastif: '1.000',
  service_price_reliure: '1.500'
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
function readGeneralSettings(db = getDb()): Record<string, string> {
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

// POST/PUT /api/settings - update general key-value settings (whitelist only)
const handleSettingsUpdate = (req: Request, res: Response) => {
  const db = getDb();
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Request body must be an object' });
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
  updateTx(entries);

  res.json(readGeneralSettings(db));
};

settingsRouter.post('/', handleSettingsUpdate);
settingsRouter.put('/', handleSettingsUpdate);

// GET /api/settings/shop - returns the 5 shop settings values
settingsRouter.get('/shop', (req: Request, res: Response) => {
  const db = getDb();
  res.json(getShopSettingsFromDb(db));
});

// PUT /api/settings/shop - updates shop settings (whitelist 5 keys, string required, trims, max length check)
const handleShopSettingsUpdate = (req: Request, res: Response) => {
  const db = getDb();
  const body = req.body;

  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: 'Request body must be an object' });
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
            res.status(400).json({ error: `Field "${key}" must be a number between 0 and 1000` });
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
              res.status(400).json({ error: `Field "${key}" must be a number between 0 and 1000` });
              return;
            }
            updates[key] = trimmed;
          }
        } else {
          res.status(400).json({ error: `Field "${key}" must be a number between 0 and 1000` });
          return;
        }
      } else if (key === 'enabled_modules') {
        let stringified = '';
        if (Array.isArray(val)) {
          stringified = JSON.stringify(val);
        } else if (typeof val === 'string') {
          stringified = val.trim();
        } else {
          res.status(400).json({ error: `Field "${key}" must be an array or string` });
          return;
        }
        updates[key] = stringified;
      } else {
        if (typeof val !== 'string') {
          res.status(400).json({ error: `Field "${key}" must be a string` });
          return;
        }
        const trimmed = val.trim();
        const maxLen = MAX_LENGTHS[key];
        if (maxLen && trimmed.length > maxLen) {
          res.status(400).json({ 
            error: `Field "${key}" exceeds maximum length of ${maxLen} characters (received ${trimmed.length})` 
          });
          return;
        }
        updates[key] = trimmed;
      }
    }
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

  updateTx(updates);

  res.json(getShopSettingsFromDb(db));
};

settingsRouter.put('/shop', handleShopSettingsUpdate);
settingsRouter.post('/shop', handleShopSettingsUpdate);

// GET /api/settings/storage - get external backup storage config
settingsRouter.get('/storage', (req: Request, res: Response) => {
  const db = getDb();
  const pathRow: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_path'").get();
  const autoBackupRow: any = db.prepare("SELECT value FROM settings WHERE key = 'auto_backup_on_z_report'").get();
  res.json({
    external_backup_path: pathRow?.value || '',
    auto_backup_on_z_report: autoBackupRow?.value === '1' || autoBackupRow?.value === 'true' ? '1' : '0'
  });
});

// PUT /api/settings/storage - update external backup storage config
settingsRouter.put('/storage', (req: Request, res: Response) => {
  const db = getDb();
  const { external_backup_path, auto_backup_on_z_report } = req.body || {};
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
  const pathRow: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_path'").get();
  const autoBackupRow: any = db.prepare("SELECT value FROM settings WHERE key = 'auto_backup_on_z_report'").get();
  res.json({
    external_backup_path: pathRow?.value || '',
    auto_backup_on_z_report: autoBackupRow?.value || '0'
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
    check_default_city: 'Sfax'
  };
  for (const r of rows) {
    result[r.key] = r.value || '';
  }
  res.json(result);
});

// PUT /api/settings/commercial-paper-layout - update calibration offsets
settingsRouter.put('/commercial-paper-layout', (req: Request, res: Response) => {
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
    check_default_city: 'Sfax'
  };
  for (const r of rows) {
    result[r.key] = r.value || '';
  }
  res.json(result);
});
