import { authService } from './authService.js';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { DEFAULT_ENABLED_PAYMENT_METHODS } from '../../shared/paymentMethods.js';

export interface ShopInfo {
  shop_name: string;
  shop_subtitle: string;
  shop_address: string;
  shop_city?: string;
  shop_postal_code?: string;
  shop_country?: string;
  shop_rib?: string;
  shop_phone: string;
  tax_id: string;
  default_retail_markup_percent?: string;
  default_wholesale_markup_percent?: string;
  business_preset?: string;
  modules_configured?: string;
  withholding_agent?: string;
  legal_form?: string;
  taxpayer_category?: string;
  tax_residence?: string;
  activity?: string;
  email?: string;
  fiscal_year_start_month?: string;
  vat_regime?: string;
  default_sale_tax_profile_id?: string;
  default_purchase_tax_profile_id?: string;
  receipt_legal_mentions?: string;
  invoice_legal_mentions?: string;
  delivery_note_legal_mentions?: string;
  gift_receipt_terms?: string;
  gift_receipt_validity_days?: string;
  document_retention_years?: string;
  document_retention_note?: string;
  sale_timbre_mode?: string;
  large_surface_ticket_timbre?: string;
  vat_retention_rate?: string;
  comptoir_stock_priority?: string;
  deferred_invoice_timbre?: string;
  deferred_invoice_require_customer?: string;
  comptoir_vat_treatment?: string;
  fiscal_origin_mode?: string;
  enabled_modules?: string;
  enabled_payment_methods?: string;
  pos_price_approval_enabled?: string;
  offline_late_flag_hours?: string;
  cash_out_approval_threshold?: string;
  wallet_topup_card_enabled?: string;
  printer_width?: string;
}

const STORAGE_KEY = 'aljazira_shop_info';

const EMPTY_SHOP_INFO: ShopInfo = {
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
  pos_price_approval_enabled: '0',
  offline_late_flag_hours: '48',
  cash_out_approval_threshold: '100.000',
  wallet_topup_card_enabled: '0',
  printer_width: '58'
};

const shopInfoListeners = new Set<(info: ShopInfo) => void>();

export function subscribeShopInfo(callback: (info: ShopInfo) => void): () => void {
  shopInfoListeners.add(callback);
  return () => {
    shopInfoListeners.delete(callback);
  };
}

/**
 * Returns current shop info synchronously from localStorage cache,
 * or blank defaults if nothing is cached.
 */
export function getShopInfo(): ShopInfo {
  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        return {
          shop_name: parsed.shop_name || EMPTY_SHOP_INFO.shop_name,
          shop_subtitle: parsed.shop_subtitle || '',
          shop_address: parsed.shop_address || '',
          shop_city: parsed.shop_city || '',
          shop_postal_code: parsed.shop_postal_code || '',
          shop_country: parsed.shop_country || 'TN',
          shop_rib: parsed.shop_rib || '',
          shop_phone: parsed.shop_phone || '',
          tax_id: parsed.tax_id || '',
          default_retail_markup_percent: parsed.default_retail_markup_percent ?? '',
          default_wholesale_markup_percent: parsed.default_wholesale_markup_percent ?? '',
          business_preset: parsed.business_preset ?? '',
          modules_configured: parsed.modules_configured ?? '0',
          withholding_agent: parsed.withholding_agent ?? '0',
          legal_form: parsed.legal_form ?? '',
          taxpayer_category: parsed.taxpayer_category ?? '',
          tax_residence: parsed.tax_residence ?? '1',
          activity: parsed.activity ?? '',
          email: parsed.email ?? '',
          fiscal_year_start_month: parsed.fiscal_year_start_month ?? '1',
          vat_regime: parsed.vat_regime ?? '',
          default_sale_tax_profile_id: parsed.default_sale_tax_profile_id ?? '',
          default_purchase_tax_profile_id: parsed.default_purchase_tax_profile_id ?? '',
          receipt_legal_mentions: parsed.receipt_legal_mentions ?? '',
          invoice_legal_mentions: parsed.invoice_legal_mentions ?? '',
          delivery_note_legal_mentions: parsed.delivery_note_legal_mentions ?? '',
          gift_receipt_terms: parsed.gift_receipt_terms ?? '',
          gift_receipt_validity_days: parsed.gift_receipt_validity_days ?? '30',
          sale_timbre_mode: parsed.sale_timbre_mode ?? 'STANDARD',
          vat_retention_rate: parsed.vat_retention_rate ?? '25',
          comptoir_stock_priority: parsed.comptoir_stock_priority ?? 'LIBRE',
          deferred_invoice_timbre: parsed.deferred_invoice_timbre ?? '1',
          deferred_invoice_require_customer: parsed.deferred_invoice_require_customer ?? '0',
          comptoir_vat_treatment: parsed.comptoir_vat_treatment ?? 'DEFERRED',
          fiscal_origin_mode: parsed.fiscal_origin_mode ?? 'LEGACY',
          enabled_modules: parsed.enabled_modules ?? '',
          enabled_payment_methods: parsed.enabled_payment_methods ?? JSON.stringify(DEFAULT_ENABLED_PAYMENT_METHODS),
          pos_price_approval_enabled: parsed.pos_price_approval_enabled ?? '0',
          offline_late_flag_hours: parsed.offline_late_flag_hours ?? '48',
          cash_out_approval_threshold: parsed.cash_out_approval_threshold ?? '100.000',
          wallet_topup_card_enabled: parsed.wallet_topup_card_enabled ?? '0',
          printer_width: parsed.printer_width ?? '58'
        };
      }
    } catch {
      // Fall through to default
    }
  }
  return { ...EMPTY_SHOP_INFO };
}

/**
 * Caches shop settings in localStorage and refreshes the lock-screen name.
 */
export function setCachedShopInfo(info: Partial<ShopInfo>): void {
  const current = getShopInfo();
  const updated: ShopInfo = {
    shop_name: info.shop_name !== undefined ? info.shop_name : current.shop_name,
    shop_subtitle: info.shop_subtitle !== undefined ? info.shop_subtitle : current.shop_subtitle,
    shop_address: info.shop_address !== undefined ? info.shop_address : current.shop_address,
    shop_city: info.shop_city !== undefined ? info.shop_city : current.shop_city,
    shop_postal_code: info.shop_postal_code !== undefined ? info.shop_postal_code : current.shop_postal_code,
    shop_country: info.shop_country !== undefined ? info.shop_country : current.shop_country,
    shop_rib: info.shop_rib !== undefined ? info.shop_rib : current.shop_rib,
    shop_phone: info.shop_phone !== undefined ? info.shop_phone : current.shop_phone,
    tax_id: info.tax_id !== undefined ? info.tax_id : current.tax_id,
    default_retail_markup_percent: info.default_retail_markup_percent !== undefined ? info.default_retail_markup_percent : current.default_retail_markup_percent,
    default_wholesale_markup_percent: info.default_wholesale_markup_percent !== undefined ? info.default_wholesale_markup_percent : current.default_wholesale_markup_percent,
    business_preset: info.business_preset !== undefined ? info.business_preset : current.business_preset,
    modules_configured: info.modules_configured !== undefined ? info.modules_configured : current.modules_configured,
    withholding_agent: info.withholding_agent !== undefined ? info.withholding_agent : current.withholding_agent,
    legal_form: info.legal_form !== undefined ? info.legal_form : current.legal_form,
    taxpayer_category: info.taxpayer_category !== undefined ? info.taxpayer_category : current.taxpayer_category,
    tax_residence: info.tax_residence !== undefined ? info.tax_residence : current.tax_residence,
    activity: info.activity !== undefined ? info.activity : current.activity,
    email: info.email !== undefined ? info.email : current.email,
    fiscal_year_start_month: info.fiscal_year_start_month !== undefined ? info.fiscal_year_start_month : current.fiscal_year_start_month,
    vat_regime: info.vat_regime !== undefined ? info.vat_regime : current.vat_regime,
    default_sale_tax_profile_id: info.default_sale_tax_profile_id !== undefined ? info.default_sale_tax_profile_id : current.default_sale_tax_profile_id,
    default_purchase_tax_profile_id: info.default_purchase_tax_profile_id !== undefined ? info.default_purchase_tax_profile_id : current.default_purchase_tax_profile_id,
    receipt_legal_mentions: info.receipt_legal_mentions !== undefined ? info.receipt_legal_mentions : current.receipt_legal_mentions,
    invoice_legal_mentions: info.invoice_legal_mentions !== undefined ? info.invoice_legal_mentions : current.invoice_legal_mentions,
    delivery_note_legal_mentions: info.delivery_note_legal_mentions !== undefined ? info.delivery_note_legal_mentions : current.delivery_note_legal_mentions,
    sale_timbre_mode: info.sale_timbre_mode !== undefined ? info.sale_timbre_mode : current.sale_timbre_mode,
    vat_retention_rate: info.vat_retention_rate !== undefined ? info.vat_retention_rate : current.vat_retention_rate,
    comptoir_stock_priority: info.comptoir_stock_priority !== undefined ? info.comptoir_stock_priority : current.comptoir_stock_priority,
    deferred_invoice_timbre: info.deferred_invoice_timbre !== undefined ? info.deferred_invoice_timbre : current.deferred_invoice_timbre,
    deferred_invoice_require_customer: info.deferred_invoice_require_customer !== undefined ? info.deferred_invoice_require_customer : current.deferred_invoice_require_customer,
    comptoir_vat_treatment: info.comptoir_vat_treatment !== undefined ? info.comptoir_vat_treatment : current.comptoir_vat_treatment,
    fiscal_origin_mode: info.fiscal_origin_mode !== undefined ? info.fiscal_origin_mode : current.fiscal_origin_mode,
    enabled_modules: info.enabled_modules !== undefined ? info.enabled_modules : current.enabled_modules,
    enabled_payment_methods: info.enabled_payment_methods !== undefined ? info.enabled_payment_methods : current.enabled_payment_methods,
    pos_price_approval_enabled: info.pos_price_approval_enabled !== undefined ? info.pos_price_approval_enabled : current.pos_price_approval_enabled,
    offline_late_flag_hours: info.offline_late_flag_hours !== undefined ? info.offline_late_flag_hours : current.offline_late_flag_hours,
    cash_out_approval_threshold: info.cash_out_approval_threshold !== undefined ? info.cash_out_approval_threshold : current.cash_out_approval_threshold,
    wallet_topup_card_enabled: info.wallet_topup_card_enabled !== undefined ? info.wallet_topup_card_enabled : current.wallet_topup_card_enabled,
    printer_width: info.printer_width !== undefined ? info.printer_width : current.printer_width
  };

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch (e) {
      console.warn('[ShopInfo] Failed to cache shop info to localStorage:', e);
    }
  }

  notifyShopInfo(updated);
}

function notifyShopInfo(info: ShopInfo): void {
  if (info.shop_name) {
    authService.setShopName(info.shop_name);
  }

  shopInfoListeners.forEach(listener => {
    try {
      listener(info);
    } catch (e) {
      console.warn('[ShopInfo] Listener error:', e);
    }
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('shop-info-updated', { detail: info }));
  }
}

// Another tab may change shop/module settings. Re-read the cache and notify
// subscribers so module-gated surfaces do not stay stale until a reload.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY) {
      notifyShopInfo(getShopInfo());
    }
  });
}

/**
 * Fetches /api/settings/shop from backend and caches result locally.
 * Falls back safely to offline cached info if network fails.
 */
export async function fetchShopInfo(): Promise<ShopInfo> {
  try {
    const res = await fetch('/api/settings/shop');
    if (res.ok) {
      const data = await res.json();
      setCachedShopInfo(data);
      try {
        const generalRes = await fetch('/api/settings');
        if (generalRes.ok) {
          const general = await generalRes.json();
          setCachedShopInfo({
            pos_price_approval_enabled: general.pos_price_approval_enabled === '1' ? '1' : '0',
            offline_late_flag_hours: general.offline_late_flag_hours || '48',
            cash_out_approval_threshold: general.cash_out_approval_threshold || '100.000',
            wallet_topup_card_enabled: general.wallet_topup_card_enabled === '1' ? '1' : '0',
            printer_width: general.printer_width === '80' ? '80' : '58'
          });
        }
      } catch {
        // The cached approval setting remains in force offline.
      }
      return getShopInfo();
    }
  } catch (err) {
    console.warn('[ShopInfo] Offline or server unreachable, using cached settings:', err);
  }
  return getShopInfo();
}
