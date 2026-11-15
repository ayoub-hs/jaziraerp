import { getShopInfo, setCachedShopInfo, subscribeShopInfo } from './shopInfo.js';

export type ERPModule =
  | 'inventory'
  | 'manufacturing'
  | 'bookshop'
  | 'reseller'
  | 'restaurant'
  | 'commercial_paper'
  | 'treasury'
  | 'tej_withholding';

export type BusinessPreset = 'STORE' | 'MANUFACTURING' | 'BOOKSHOP' | 'RESELLER' | 'RESTAURANT' | 'ALL';

export const ALL_MODULES: ERPModule[] = [
  'inventory',
  'manufacturing',
  'bookshop',
  'reseller',
  'restaurant',
  'commercial_paper',
  'treasury',
  'tej_withholding'
];

export const MODULE_PRESETS: Record<BusinessPreset, ERPModule[]> = {
  STORE: ['inventory', 'commercial_paper', 'treasury', 'tej_withholding'],
  MANUFACTURING: ['inventory', 'manufacturing', 'commercial_paper', 'treasury', 'tej_withholding'],
  BOOKSHOP: ['inventory', 'bookshop', 'commercial_paper', 'treasury', 'tej_withholding'],
  RESELLER: ['inventory', 'reseller', 'commercial_paper', 'treasury', 'tej_withholding'],
  RESTAURANT: ['inventory', 'restaurant', 'commercial_paper', 'treasury'],
  ALL: ALL_MODULES
};

export const MODULE_LABELS: Record<ERPModule, { title: string; desc: string }> = {
  inventory: {
    title: 'Gestion de Stock & Articles',
    desc: 'Articles, codes-barres, alertes stock minimum, inventaire'
  },
  manufacturing: {
    title: 'Fabrication & Matières Premières',
    desc: 'Matières premières, formulations / recettes, ordres de fabrication'
  },
  bookshop: {
    title: 'Librairie & Services de Copie',
    desc: 'Photocopie, impression, reliure, plastification, articles scolaires'
  },
  reseller: {
    title: 'Grossiste & Revendeur',
    desc: 'Conditionnements / bundles, prix de gros, bons de livraison B2B'
  },
  restaurant: {
    title: 'Restauration & Salon de Thé',
    desc: 'Gestion des tables, fiches de préparation cuisine, commandes en direct'
  },
  commercial_paper: {
    title: 'Chèques & Traites Bancaires',
    desc: 'Portefeuille effets, impression chèques & traites, suivi encaissement'
  },
  treasury: {
    title: 'Trésorerie & Clôture de Caisse',
    desc: 'Sessions de caisse, billetage aveugle, rapports X & Z'
  },
  tej_withholding: {
    title: 'Fiscalité TEJ & Retenues à la Source',
    desc: 'Certificats de retenue à la source conformes plateforme BCT/TEJ'
  }
};

const MODULES_STORAGE_KEY = 'aljazira_enabled_modules';

/**
 * Returns the currently enabled ERP modules from cached shop info or local storage.
 * Defaults to ALL_MODULES if not yet configured.
 */
export function getEnabledModules(): ERPModule[] {
  // Check shop info first
  const shop = getShopInfo();
  if (shop.enabled_modules) {
    try {
      const parsed = typeof shop.enabled_modules === 'string'
        ? JSON.parse(shop.enabled_modules)
        : shop.enabled_modules;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as ERPModule[];
      }
    } catch {
      // Fallback
    }
  }

  // Check direct localStorage
  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem(MODULES_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as ERPModule[];
        }
      }
    } catch {}
  }

  // Default: all modules enabled
  return ALL_MODULES;
}

/**
 * Check if a specific module is active in the current ERP configuration.
 */
export function isModuleEnabled(module: ERPModule): boolean {
  const current = getEnabledModules();
  return current.includes(module);
}

/**
 * Saves enabled modules both locally and to server /api/settings/shop.
 */
export async function saveEnabledModules(modules: ERPModule[]): Promise<boolean> {
  const jsonStr = JSON.stringify(modules);

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MODULES_STORAGE_KEY, jsonStr);
    } catch {}
  }

  // Update cached shop info
  setCachedShopInfo({ enabled_modules: jsonStr });

  try {
    const res = await fetch('/api/settings/shop', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled_modules: jsonStr })
    });
    return res.ok;
  } catch (err) {
    console.warn('[Modules] Failed to persist module settings to server:', err);
    return false;
  }
}
