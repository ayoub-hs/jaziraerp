import React, { useState, useEffect, useRef } from 'react';
import { Settings, Save, CheckCircle2, AlertCircle, RefreshCw, Store, KeyRound, HardDrive, FolderCheck, DownloadCloud, Truck, Copy, BookOpen, FlaskConical, ShoppingBag, Check, Layers, Landmark, Calculator } from 'lucide-react';
import { getShopInfo, setCachedShopInfo, type ShopInfo } from '../../services/shopInfo.js';
import { AuthCredentialsModal } from '../shared/AuthCredentialsModal.js';
import { authService } from '../../services/authService.js';
import { DeliveryZonesSettings } from './DeliveryZonesSettings.js';
import {
  getEnabledModules,
  saveEnabledModules,
  MODULE_LABELS,
  ALL_MODULES,
  PRESET_IDS,
  PRESET_LABELS,
  presetForModules,
  presetModules,
  type ERPModule,
  type BusinessPreset
} from '../../services/modules.js';
import { getEnabledPaymentMethods } from '../../services/paymentMethods.js';
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  normalizePaymentMethods,
  type PaymentMethod
} from '../../../shared/paymentMethods.js';

const PRESET_ICONS: Record<BusinessPreset, React.ComponentType<{ className?: string }>> = {
  STORE: ShoppingBag,
  MANUFACTURING: FlaskConical,
  BOOKSHOP: BookOpen,
  RESELLER: Truck,
  ALL: Layers
};

async function countRows(url: string): Promise<number> {
  try {
    const res = await fetch(url);
    if (!res.ok) return 0;
    const data = await res.json().catch(() => null);
    return Array.isArray(data) ? data.length : Number(data?.count) || 0;
  } catch {
    return 0;
  }
}

/**
 * A disabled module keeps its data, but its UI disappears. Count the records
 * that will be hidden so the admin sees what they are trading away.
 */
async function countModuleHistory(module: ERPModule): Promise<number> {
  switch (module) {
    case 'online_ordering':
      return countRows('/api/orders/pending-count');
    case 'manufacturing': {
      const [materials, batches, containers] = await Promise.all([
        countRows('/api/materials'),
        countRows('/api/production/batches'),
        countRows('/api/containers')
      ]);
      return materials + batches + containers;
    }
    case 'commercial_paper':
      return countRows('/api/commercial-paper');
    case 'management_reporting':
      return countRows('/api/accounting/expenses');
    case 'tej_withholding':
      return countRows('/api/withholding');
    default:
      return 0;
  }
}

const MODULE_HISTORY_LABELS: Partial<Record<ERPModule, string>> = {
  online_ordering: 'commande(s) en attente',
  manufacturing: 'élément(s) de fabrication',
  commercial_paper: 'effet(s) de commerce',
  management_reporting: 'dépense(s) / écriture(s)',
  tej_withholding: 'certificat(s) de retenue'
};

export const ShopSettingsPanel: React.FC = () => {
  const [shopName, setShopName] = useState('');
  const [shopSubtitle, setShopSubtitle] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [shopPhone, setShopPhone] = useState('');
  const [taxId, setTaxId] = useState('');
  const [receiptLegalMentions, setReceiptLegalMentions] = useState('');
  const [invoiceLegalMentions, setInvoiceLegalMentions] = useState('');
  const [deliveryNoteLegalMentions, setDeliveryNoteLegalMentions] = useState('');
  const [documentRetentionYears, setDocumentRetentionYears] = useState('');
  const [documentRetentionNote, setDocumentRetentionNote] = useState('');
  const [defaultRetailMarkup, setDefaultRetailMarkup] = useState('');
  const [defaultWholesaleMarkup, setDefaultWholesaleMarkup] = useState('');
  const [enabledModules, setEnabledModules] = useState<ERPModule[]>(() => getEnabledModules());
  const [enabledPaymentMethods, setEnabledPaymentMethods] = useState<PaymentMethod[]>(() => getEnabledPaymentMethods());
  const [withholdingAgent, setWithholdingAgent] = useState(false);
  const activePreset = presetForModules(enabledModules);
  const profileLabel = enabledModules.length === 0
    ? 'Caisse seulement'
    : activePreset
    ? PRESET_LABELS[activePreset]
    : 'Personnalisé';

  // Service & Delivery Presets
  const [defaultDeliveryFee, setDefaultDeliveryFee] = useState('7.000');
  const [servicePriceCopyBw, setServicePriceCopyBw] = useState('0.100');
  const [servicePriceCopyColor, setServicePriceCopyColor] = useState('0.500');
  const [servicePricePrintBw, setServicePricePrintBw] = useState('0.150');
  const [servicePricePrintColor, setServicePricePrintColor] = useState('0.600');
  const [servicePricePlastif, setServicePricePlastif] = useState('1.000');
  const [servicePriceReliure, setServicePriceReliure] = useState('2.500');

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const [isModuleSaving, setIsModuleSaving] = useState(false);
  const isModuleSavingRef = useRef(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAuthConfigured, setIsAuthConfigured] = useState<boolean>(authService.isConfigured());

  // External Storage Backup config
  const [externalBackupPath, setExternalBackupPath] = useState('');
  const [autoBackupOnZ, setAutoBackupOnZ] = useState(false);
  const [testingPath, setTestingPath] = useState(false);
  const [savingStorage, setSavingStorage] = useState(false);
  const [backingUpNow, setBackingUpNow] = useState(false);
  const [storageStatusMsg, setStorageStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    loadSettings();
    loadStorageSettings();
    authService.syncStatus().then(st => setIsAuthConfigured(st.configured));
  }, []);

  const loadStorageSettings = async () => {
    try {
      const res = await fetch('/api/settings/storage');
      if (res.ok) {
        const data = await res.json();
        setExternalBackupPath(data.external_backup_path || '');
        setAutoBackupOnZ(data.auto_backup_on_z_report === '1');
      }
    } catch {}
  };

  const loadSettings = async () => {
    try {
      setIsLoading(true);
      // Initialize with cached info first
      const cached = getShopInfo();
      setShopName(cached.shop_name);
      setShopSubtitle(cached.shop_subtitle);
      setShopAddress(cached.shop_address);
      setShopPhone(cached.shop_phone);
      setTaxId(cached.tax_id);
      setReceiptLegalMentions(cached.receipt_legal_mentions || '');
      setInvoiceLegalMentions(cached.invoice_legal_mentions || '');
      setDeliveryNoteLegalMentions(cached.delivery_note_legal_mentions || '');
      setDocumentRetentionYears(cached.document_retention_years || '');
      setDocumentRetentionNote(cached.document_retention_note || '');
      setWithholdingAgent(cached.withholding_agent === '1');
      setDefaultRetailMarkup(cached.default_retail_markup_percent || '');
      setDefaultWholesaleMarkup(cached.default_wholesale_markup_percent || '');

      const res = await fetch('/api/settings/shop');
      if (res.ok) {
        const data: ShopInfo = await res.json();
        setShopName(data.shop_name);
        setShopSubtitle(data.shop_subtitle);
        setShopAddress(data.shop_address);
        setShopPhone(data.shop_phone);
        setTaxId(data.tax_id);
        setReceiptLegalMentions(data.receipt_legal_mentions || '');
        setInvoiceLegalMentions(data.invoice_legal_mentions || '');
        setDeliveryNoteLegalMentions(data.delivery_note_legal_mentions || '');
        setDocumentRetentionYears(data.document_retention_years || '');
        setDocumentRetentionNote(data.document_retention_note || '');
        setWithholdingAgent(data.withholding_agent === '1');
        setDefaultRetailMarkup(data.default_retail_markup_percent || '');
        setDefaultWholesaleMarkup(data.default_wholesale_markup_percent || '');
        // Cache first, then normalize through the same policy every other
        // surface uses. This fails closed on corrupt/absent configured data
        // instead of leaving the last rendered (shipped) set in state.
        setCachedShopInfo(data);
        setEnabledModules(getEnabledModules());
        setEnabledPaymentMethods(getEnabledPaymentMethods());
      }

      const settingsRes = await fetch('/api/settings');
      if (settingsRes.ok) {
        const setts = await settingsRes.json();
        if (setts.default_delivery_fee !== undefined) setDefaultDeliveryFee(String(setts.default_delivery_fee));
        if (setts.service_price_copy_bw !== undefined) setServicePriceCopyBw(String(setts.service_price_copy_bw));
        if (setts.service_price_copy_color !== undefined) setServicePriceCopyColor(String(setts.service_price_copy_color));
        if (setts.service_price_print_bw !== undefined) setServicePricePrintBw(String(setts.service_price_print_bw));
        if (setts.service_price_print_color !== undefined) setServicePricePrintColor(String(setts.service_price_print_color));
        if (setts.service_price_plastif !== undefined) setServicePricePlastif(String(setts.service_price_plastif));
        if (setts.service_price_reliure !== undefined) setServicePriceReliure(String(setts.service_price_reliure));
      }
    } catch (err: any) {
      console.warn('[ShopSettingsPanel] Failed to load settings from server:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleApplyPreset = async (preset: BusinessPreset) => {
    if (isModuleSavingRef.current) return;
    isModuleSavingRef.current = true;
    setIsModuleSaving(true);
    const mods = presetModules(preset);
    const previous = enabledModules;
    setEnabledModules(mods);
    try {
      const saved = await saveEnabledModules(mods, preset);
      if (!saved) {
        setEnabledModules(previous);
        setStatusMsg({ type: 'error', text: 'Impossible d’enregistrer le profil. Vérifiez le serveur puis réessayez.' });
        return;
      }
      setStatusMsg({ type: 'success', text: `Profil appliqué : ${PRESET_LABELS[preset]}.` });
    } finally {
      isModuleSavingRef.current = false;
      setIsModuleSaving(false);
    }
  };

  const handleToggleModule = async (mod: ERPModule) => {
    if (isModuleSavingRef.current) return;
    if (mod === 'tej_withholding' && withholdingAgent) return;
    const isEnabled = enabledModules.includes(mod);

    // Disabling a module hides its management UI, but not its data. Warn with
    // the real record count before writing the setting.
    if (isEnabled) {
      const count = await countModuleHistory(mod);
      if (count > 0) {
        const label = MODULE_HISTORY_LABELS[mod] || 'élément(s) historique(s)';
        const proceed = window.confirm(
          `Attention : ${count} ${label}. En désactivant « ${MODULE_LABELS[mod].title} », ces données ne seront plus consultables depuis ce menu tant qu'il reste désactivé (elles ne sont pas supprimées).\n\nContinuer ?`
        );
        if (!proceed) return;
      }
    }

    const updated = isEnabled
      ? enabledModules.filter(m => m !== mod)
      : [...enabledModules, mod];
    const nextPreset = presetForModules(updated) || '';
    isModuleSavingRef.current = true;
    setIsModuleSaving(true);
    setEnabledModules(updated);
    try {
      const saved = await saveEnabledModules(updated, nextPreset);
      if (!saved) {
        setEnabledModules(enabledModules);
        setStatusMsg({ type: 'error', text: 'Impossible d’enregistrer les modules. Vérifiez le serveur puis réessayez.' });
      }
    } finally {
      isModuleSavingRef.current = false;
      setIsModuleSaving(false);
    }
  };

  const handleTogglePaymentMethod = (method: PaymentMethod) => {
    if (method === 'CASH' || isLoading || isSaving) return;
    setEnabledPaymentMethods(prev =>
      normalizePaymentMethods(
        prev.includes(method) ? prev.filter(item => item !== method) : [...prev, method]
      )
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingRef.current || isModuleSavingRef.current) return;
    isSavingRef.current = true;
    setIsSaving(true);
    setStatusMsg(null);

    try {
      const payload = {
        shop_name: shopName,
        shop_subtitle: shopSubtitle,
        shop_address: shopAddress,
        shop_phone: shopPhone,
        tax_id: taxId,
        receipt_legal_mentions: receiptLegalMentions,
        invoice_legal_mentions: invoiceLegalMentions,
        delivery_note_legal_mentions: deliveryNoteLegalMentions,
        document_retention_years: documentRetentionYears,
        document_retention_note: documentRetentionNote,
        default_retail_markup_percent: defaultRetailMarkup,
        default_wholesale_markup_percent: defaultWholesaleMarkup,
        withholding_agent: withholdingAgent ? '1' : '0',
        enabled_modules: JSON.stringify(enabledModules),
        enabled_payment_methods: JSON.stringify(enabledPaymentMethods),
        business_preset: activePreset || ''
      };

      const res = await fetch('/api/settings/shop', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Erreur lors de la sauvegarde des paramètres' }));
        throw new Error(err.error || 'Erreur lors de la sauvegarde des paramètres');
      }

      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          default_delivery_fee: defaultDeliveryFee,
          service_price_copy_bw: servicePriceCopyBw,
          service_price_copy_color: servicePriceCopyColor,
          service_price_print_bw: servicePricePrintBw,
          service_price_print_color: servicePricePrintColor,
          service_price_plastif: servicePricePlastif,
          service_price_reliure: servicePriceReliure
        })
      });

      const saved: ShopInfo = await res.json();
      setShopName(saved.shop_name);
      setShopSubtitle(saved.shop_subtitle);
      setShopAddress(saved.shop_address);
      setShopPhone(saved.shop_phone);
      setTaxId(saved.tax_id);
      setReceiptLegalMentions(saved.receipt_legal_mentions || '');
      setInvoiceLegalMentions(saved.invoice_legal_mentions || '');
      setDeliveryNoteLegalMentions(saved.delivery_note_legal_mentions || '');
      setWithholdingAgent(saved.withholding_agent === '1');
      setDefaultRetailMarkup(saved.default_retail_markup_percent || '');
      setDefaultWholesaleMarkup(saved.default_wholesale_markup_percent || '');
      setCachedShopInfo(saved);

      setStatusMsg({
        type: 'success',
        text: 'Paramètres enregistrés avec succès'
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err.message || 'Erreur inconnue lors de la sauvegarde'
      });
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleTestPath = async () => {
    if (!externalBackupPath.trim()) {
      setStorageStatusMsg({ type: 'error', text: 'Veuillez saisir un chemin de dossier.' });
      return;
    }
    setTestingPath(true);
    setStorageStatusMsg(null);
    try {
      const res = await fetch('/api/backups/test-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: externalBackupPath.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.accessible) {
        throw new Error(data.error || 'Dossier inaccessible en écriture.');
      }
      setStorageStatusMsg({ type: 'success', text: 'Accès en écriture validé avec succès !' });
    } catch (err: any) {
      setStorageStatusMsg({ type: 'error', text: err.message || 'Échec du test d\'accès.' });
    } finally {
      setTestingPath(false);
    }
  };

  const handleSaveStorage = async () => {
    setSavingStorage(true);
    setStorageStatusMsg(null);
    try {
      const res = await fetch('/api/settings/storage', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          external_backup_path: externalBackupPath.trim(),
          auto_backup_on_z_report: autoBackupOnZ ? '1' : '0'
        })
      });
      if (!res.ok) throw new Error('Échec d\'enregistrement');
      setStorageStatusMsg({ type: 'success', text: 'Paramètres de sauvegarde externe enregistrés.' });
      setTimeout(() => setStorageStatusMsg(null), 3500);
    } catch (err: any) {
      setStorageStatusMsg({ type: 'error', text: err.message || 'Erreur enregistrement.' });
    } finally {
      setSavingStorage(false);
    }
  };

  const handleManualBackupNow = async () => {
    if (!externalBackupPath.trim()) {
      setStorageStatusMsg({ type: 'error', text: 'Veuillez configurer un chemin de destination.' });
      return;
    }
    setBackingUpNow(true);
    setStorageStatusMsg(null);
    try {
      const res = await fetch('/api/backups/external', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination_dir: externalBackupPath.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur lors de la sauvegarde');
      setStorageStatusMsg({ type: 'success', text: `Sauvegarde réussie : ${data.backup?.filename || 'OK'}` });
      setTimeout(() => setStorageStatusMsg(null), 4000);
    } catch (err: any) {
      setStorageStatusMsg({ type: 'error', text: err.message || 'Échec de sauvegarde' });
    } finally {
      setBackingUpNow(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Header */}
      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
            <Store className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-black text-on-surface">Paramètres de l'entreprise</h1>
            <p className="text-xs text-on-surface-variant font-medium mt-0.5">
              Coordonnées et mentions légales figurant sur les reçus thermiques et factures A4.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadSettings}
          disabled={isLoading || isSaving}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high rounded-xl transition-colors cursor-pointer"
          title="Rafraîchir"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Status Notifications */}
      {statusMsg && (
        <div
          className={`p-4 rounded-xl border flex items-center gap-2 text-sm font-semibold ${
            statusMsg.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
              : 'bg-error-container/20 border-error/30 text-error'
          }`}
        >
          {statusMsg.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0 text-error" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Settings Form */}
      <form onSubmit={handleSave} className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-5">
        {/* Architecture Multi-usages & Modules Applicatifs */}
        <div className="bg-surface-container-high/60 border border-surface-container-highest/60 rounded-xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-container-highest/60 pb-3">
            <div>
              <h2 className="text-sm font-bold text-on-surface flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary" />
                <span>Modules & Métier (Architecture Modulaire Multi-usages)</span>
              </h2>
              <p className="text-pos-badge text-on-surface-variant mt-0.5">
                La caisse, le stock, les achats, les clients et les documents restent toujours actifs. Activez les modules métier selon votre activité.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-pos-badge font-mono font-bold bg-primary/10 text-primary border border-primary/25 px-2 py-0.5 rounded-full">
                {enabledModules.length} / {ALL_MODULES.length} modules actifs
              </span>
              <span className="text-pos-badge font-mono font-bold bg-surface-container border border-surface-container-highest/60 text-on-surface-variant px-2 py-0.5 rounded-full">
                Profil : {profileLabel}
              </span>
            </div>
          </div>

          {/* Quick Business Presets */}
          <div>
            <label className="block text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider mb-2">
              Profils & Préréglages Métier Rapides
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {PRESET_IDS.map(presetId => {
                const IconComp = PRESET_ICONS[presetId];
                return (
                  <button
                    key={presetId}
                    type="button"
                    onClick={() => handleApplyPreset(presetId)}
                    disabled={isModuleSaving}
                    className="p-2.5 rounded-xl border border-surface-container-highest/60 bg-surface-container hover:bg-surface-bright text-on-surface text-center flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer group active:scale-[0.98] disabled:opacity-50 disabled:cursor-wait"
                  >
                    <IconComp className="w-4 h-4 text-primary group-hover:scale-110 transition-transform" />
                    <span className="text-pos-caption font-bold leading-tight">{PRESET_LABELS[presetId]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Detailed Module Toggles */}
          <div>
            <label className="block text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider mb-2">
              Activation Granulaire par Module
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ALL_MODULES.map(modKey => {
                const isEnabled = enabledModules.includes(modKey);
                const info = MODULE_LABELS[modKey];
                const isForced = modKey === 'tej_withholding' && withholdingAgent;
                return (
                  <div
                    key={modKey}
                    onClick={() => {
                      if (!isForced) void handleToggleModule(modKey);
                    }}
                    className={`p-3 rounded-xl border flex items-start justify-between gap-3 select-none transition-all ${
                      isModuleSaving
                        ? 'opacity-50 cursor-wait'
                        : 'cursor-pointer'
                    } ${
                      isEnabled
                        ? 'bg-surface-container border-primary/40 shadow-xs'
                        : 'bg-surface-container/40 border-surface-container-highest/40 opacity-60'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-on-surface">{info.title}</span>
                        {isEnabled && (
                          <span className="text-pos-badge font-bold bg-primary/15 text-primary px-1.5 py-0.2 rounded font-mono uppercase">
                            Actif
                          </span>
                        )}
                        {isForced && (
                          <span className="text-pos-badge font-bold bg-amber-500/15 text-amber-300 px-1.5 py-0.2 rounded font-mono uppercase">
                            Obligatoire
                          </span>
                        )}
                      </div>
                      <p className="text-pos-caption text-on-surface-variant mt-0.5 leading-snug">
                        {info.desc}
                      </p>
                    </div>
                    <div className="pt-0.5 shrink-0">
                      <input
                        type="checkbox"
                        checked={isEnabled}
                        disabled={isForced || isModuleSaving}
                        onChange={() => {}} // Handled by container onClick
                        className="w-4 h-4 text-primary rounded cursor-pointer accent-primary disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <label className="flex items-start gap-3 p-3 rounded-xl border border-surface-container-highest/60 bg-surface-container/60 cursor-pointer">
            <input
              type="checkbox"
              checked={withholdingAgent}
              disabled={isModuleSaving || isSaving}
              onChange={e => {
                const checked = e.target.checked;
                setWithholdingAgent(checked);
                if (checked && !enabledModules.includes('tej_withholding')) {
                  setEnabledModules(prev =>
                    prev.includes('tej_withholding') ? prev : [...prev, 'tej_withholding']
                  );
                }
              }}
              className="w-4 h-4 mt-0.5 text-primary rounded border-surface-container-highest focus:ring-primary accent-primary disabled:cursor-not-allowed"
            />
            <div className="min-w-0">
              <span className="text-xs font-bold text-on-surface">
                Agent de retenue à la source
              </span>
              <p className="text-pos-caption text-on-surface-variant mt-0.5 leading-snug">
                Active le module TEJ et le rend obligatoire : les certificats de retenue doivent être déposés sur la plateforme TEJ. Désactivez uniquement si l'entreprise n'opère aucune retenue.
              </p>
            </div>
          </label>
        </div>

        {/* Payment Tenders */}
        <div className="bg-surface-container-high/60 border border-surface-container-highest/60 rounded-xl p-4 space-y-3">
          <div className="border-b border-surface-container-highest/60 pb-2">
            <h2 className="text-sm font-bold text-on-surface">Moyens de paiement</h2>
            <p className="text-pos-caption text-on-surface-variant mt-0.5">
              Les types désactivés ne sont plus proposés à l'encaissement. Espèces reste toujours actif.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {PAYMENT_METHODS.map(method => {
              const isCash = method === 'CASH';
              const checked = isCash || enabledPaymentMethods.includes(method);
              return (
                <label
                  key={method}
                  className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border transition-colors ${
                    checked
                      ? 'bg-surface-container border-primary/30'
                      : 'bg-surface-container/40 border-surface-container-highest/40 opacity-70'
                  } ${isCash ? 'cursor-default' : 'cursor-pointer'}`}
                >
                  <span className="text-xs font-bold text-on-surface">{PAYMENT_METHOD_LABELS[method]}</span>
                  <span className="flex items-center gap-2">
                    {isCash && (
                      <span className="text-pos-badge font-bold uppercase tracking-wider text-primary">Toujours actif</span>
                    )}
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isCash || isLoading || isSaving}
                      onChange={() => handleTogglePaymentMethod(method)}
                      className="w-4 h-4 text-primary rounded accent-primary disabled:cursor-not-allowed"
                    />
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Shop Name */}
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
            Nom de l'entreprise *
          </label>
          <input
            type="text"
            required
            maxLength={60}
            value={shopName}
            onChange={e => setShopName(e.target.value)}
            placeholder="Mon Entreprise"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
          />
          <p className="text-pos-badge text-on-surface-variant/70 mt-1">Affiché en en-tête principal (max 60 caractères).</p>
        </div>

        {/* Shop Subtitle */}
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
            Sous-titre
          </label>
          <input
            type="text"
            maxLength={60}
            value={shopSubtitle}
            onChange={e => setShopSubtitle(e.target.value)}
            placeholder="Détergents & Hygiène"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
          />
          <p className="text-pos-badge text-on-surface-variant/70 mt-1">Activité ou slogan, affiché sous le nom (max 60 caractères).</p>
        </div>

        {/* Address */}
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
            Adresse
          </label>
          <input
            type="text"
            maxLength={120}
            value={shopAddress}
            onChange={e => setShopAddress(e.target.value)}
            placeholder="Rue …, Ville"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
          />
          <p className="text-pos-badge text-on-surface-variant/70 mt-1">Adresse physique complète (max 120 caractères). Si vide, non imprimée.</p>
        </div>

        {/* Grid: Phone & Tax ID */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Phone */}
          <div>
            <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
              Téléphone
            </label>
            <input
              type="text"
              maxLength={30}
              value={shopPhone}
              onChange={e => setShopPhone(e.target.value)}
              placeholder="+216 …"
              disabled={isLoading || isSaving}
              className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
            />
            <p className="text-pos-badge text-on-surface-variant/70 mt-1">Numéro de contact (max 30 caractères). Si vide, non imprimé.</p>
          </div>

          {/* Tax ID */}
          <div>
            <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
              Matricule fiscal (MF)
            </label>
            <input
              type="text"
              maxLength={30}
              value={taxId}
              onChange={e => setTaxId(e.target.value)}
              placeholder="0000000/A/M/000"
              disabled={isLoading || isSaving}
              className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
            />
            <p className="text-pos-badge text-on-surface-variant/70 mt-1">Identifiant fiscal légal (max 30 caractères).</p>
          </div>
        </div>

        {/* Legal mentions printed on documents */}
        <div className="pt-3 border-t border-surface-container-highest/40">
          <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-2">
            Mentions légales des documents
          </h2>
          <p className="text-pos-badge text-on-surface-variant/70 mb-3">
            Texte libre imprimé sur les documents. Les mentions obligatoires doivent être validées
            par le registre légal (E1/E2) ; laissez vide tant qu’elles ne sont pas confirmées.
          </p>
          <div className="grid grid-cols-1 gap-4">
            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Ticket de caisse — mentions
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={receiptLegalMentions}
                onChange={e => setReceiptLegalMentions(e.target.value)}
                placeholder="Ex: RC, TVA, mentions légales…"
                disabled={isLoading || isSaving}
                className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Facture A4 — mentions
              </label>
              <textarea
                rows={3}
                maxLength={1000}
                value={invoiceLegalMentions}
                onChange={e => setInvoiceLegalMentions(e.target.value)}
                placeholder="Ex: forme juridique, capital, RC, banque, conditions de paiement…"
                disabled={isLoading || isSaving}
                className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Bon de livraison — mentions
              </label>
              <textarea
                rows={2}
                maxLength={1000}
                value={deliveryNoteLegalMentions}
                onChange={e => setDeliveryNoteLegalMentions(e.target.value)}
                placeholder="Ex: réserves, signature, conditions de transport…"
                disabled={isLoading || isSaving}
                className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-on-surface-variant mb-1">
                  Conservation (années)
                </label>
                <input
                  type="number"
                  min={0}
                  max={99}
                  value={documentRetentionYears}
                  onChange={e => setDocumentRetentionYears(e.target.value)}
                  placeholder="À valider"
                  disabled={isLoading || isSaving}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-on-surface-variant mb-1">
                  Note de conservation
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={documentRetentionNote}
                  onChange={e => setDocumentRetentionNote(e.target.value)}
                  placeholder="Ex: durée à confirmer par l’expert-comptable"
                  disabled={isLoading || isSaving}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Default Markups for Pricing Suggestions */}
        <div className="pt-3 border-t border-surface-container-highest/40">
          <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-2">
            Marges par défaut (%)
          </h2>
          <p className="text-pos-badge text-on-surface-variant/70 mb-3">
            Pourcentages de marge utilisés pour suggérer les prix de vente dans le formulaire de création de produit. Laisser vide si aucune suggestion par défaut.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Marge détail par défaut (%)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="1000"
                value={defaultRetailMarkup}
                onChange={e => setDefaultRetailMarkup(e.target.value)}
                placeholder="ex: 30"
                disabled={isLoading || isSaving}
                className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
              />
              <p className="text-pos-badge text-on-surface-variant/70 mt-1">Entre 0 et 1000 % (ex: 30 pour 30%).</p>
            </div>
            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Marge gros par défaut (%)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="1000"
                value={defaultWholesaleMarkup}
                onChange={e => setDefaultWholesaleMarkup(e.target.value)}
                placeholder="ex: 20"
                disabled={isLoading || isSaving}
                className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
              />
              <p className="text-pos-badge text-on-surface-variant/70 mt-1">Entre 0 et 1000 % (ex: 20 pour 20%).</p>
            </div>
          </div>
        </div>

        {/* Tarifs des Services & Frais de Livraison */}
        <div className="pt-4 border-t border-surface-container-highest/40 space-y-3">
          <div className="flex items-center gap-2">
            <Copy className="w-4 h-4 text-primary" />
            <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
              Tarifs des Services Rapides & Frais de Livraison
            </h2>
          </div>
          <p className="text-pos-badge text-on-surface-variant/70">
            Tarifs par défaut configurés pour le module de caisse, copies, reliures et livraisons.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Frais de livraison standard (DT)
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={defaultDeliveryFee}
                onChange={e => setDefaultDeliveryFee(e.target.value)}
                placeholder="7.000"
                disabled={isLoading || isSaving}
                className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
              />
            </div>

            {/* Reprography prices are available when the bookshop module is enabled */}
            {enabledModules.includes('bookshop') ? (
              <>
                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Photocopie N&B (DT/page)
                  </label>
                  <input
                    type="number"
                    step="0.005"
                    min="0"
                    value={servicePriceCopyBw}
                    onChange={e => setServicePriceCopyBw(e.target.value)}
                    placeholder="0.100"
                    disabled={isLoading || isSaving}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Photocopie Couleur (DT/page)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={servicePriceCopyColor}
                    onChange={e => setServicePriceCopyColor(e.target.value)}
                    placeholder="0.500"
                    disabled={isLoading || isSaving}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Impression Document N&B (DT/page)
                  </label>
                  <input
                    type="number"
                    step="0.005"
                    min="0"
                    value={servicePricePrintBw}
                    onChange={e => setServicePricePrintBw(e.target.value)}
                    placeholder="0.150"
                    disabled={isLoading || isSaving}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Impression Document Couleur (DT/page)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={servicePricePrintColor}
                    onChange={e => setServicePricePrintColor(e.target.value)}
                    placeholder="0.600"
                    disabled={isLoading || isSaving}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Plastification A4 (DT)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={servicePricePlastif}
                    onChange={e => setServicePricePlastif(e.target.value)}
                    placeholder="1.000"
                    disabled={isLoading || isSaving}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Reliure spirale (DT)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={servicePriceReliure}
                    onChange={e => setServicePriceReliure(e.target.value)}
                    placeholder="2.500"
                    disabled={isLoading || isSaving}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
                  />
                </div>
              </>
            ) : (
              <div className="p-3 bg-surface-container-high rounded-xl border border-surface-container-highest/60 flex items-center gap-2 text-xs text-on-surface-variant">
                <BookOpen className="w-4 h-4 text-primary shrink-0" />
                <span>Activez le module Librairie & Services de Copie pour configurer les tarifs de photocopie, impression, plastification et reliure.</span>
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="pt-3 border-t border-surface-container-highest/40 flex items-center justify-end">
          <button
            type="submit"
            disabled={isLoading || isSaving || isModuleSaving}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-hover disabled:opacity-50 text-slate-950 font-bold text-sm shadow-sm transition-all active:scale-95 cursor-pointer min-h-[44px]"
          >
            {isSaving ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>Enregistrer</span>
          </button>
        </div>
      </form>

      {/* Delivery Zones Section */}
      {enabledModules.includes('online_ordering') && <DeliveryZonesSettings />}

      {/* Security Section */}
      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-black text-on-surface">Sécurité</h2>
            <p className="text-xs text-on-surface-variant font-medium mt-0.5">
              Code PIN de déverrouillage de caisse et mot de passe principal administrateur.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-surface-container-highest/40">
          <div>
            <div className="text-xs font-bold text-on-surface">
              {isAuthConfigured ? 'Sécurité configurée' : 'Sécurité non configurée'}
            </div>
            <p className="text-pos-badge text-on-surface-variant/70 mt-0.5">
              {isAuthConfigured
                ? 'Le code PIN et le mot de passe principal sont actifs.'
                : 'Définissez un code PIN pour verrouiller l\'accès à la caisse.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsAuthModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 rounded-xl text-xs font-bold transition-colors shadow-sm cursor-pointer min-h-[44px]"
          >
            <KeyRound className="w-3.5 h-3.5 text-primary" />
            <span>{isAuthConfigured ? 'Modifier le code PIN / MDP' : 'Configurer le code PIN'}</span>
          </button>
        </div>
      </div>

      {/* External Storage & Auto-Backup */}
      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-secondary/15 border border-secondary/30 flex items-center justify-center text-secondary">
            <HardDrive className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-black text-on-surface">Disque Externe & Sauvegarde Automatique</h2>
            <p className="text-xs text-on-surface-variant font-medium mt-0.5">
              Sauvegardes exportées vers un disque dur externe ou une clé USB montée localement.
            </p>
          </div>
        </div>

        {storageStatusMsg && (
          <div
            className={`p-3 rounded-xl border flex items-center gap-2 text-xs font-semibold ${
              storageStatusMsg.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                : 'bg-error-container/20 border-error/30 text-error'
            }`}
          >
            {storageStatusMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-error" />
            )}
            <span>{storageStatusMsg.text}</span>
          </div>
        )}

        <div className="space-y-3 pt-2 border-t border-surface-container-highest/40">
          <div>
            <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
              Chemin du dossier externe (point de montage USB / Disque)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={externalBackupPath}
                onChange={e => setExternalBackupPath(e.target.value)}
                placeholder="/media/USB_BACKUP/erp_backups"
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-mono font-semibold text-on-surface bg-surface-container-high"
              />
              <button
                type="button"
                onClick={handleTestPath}
                disabled={testingPath || !externalBackupPath.trim()}
                className="px-4 py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 disabled:opacity-50 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer min-h-[44px]"
              >
                <FolderCheck className="w-4 h-4 text-primary" />
                <span>{testingPath ? 'Test...' : 'Tester accès'}</span>
              </button>
            </div>
            <p className="text-pos-badge text-on-surface-variant/60 mt-1">
              Spécifiez un répertoire accessible en écriture par le serveur (ex: <code>/media/...</code> ou <code>/mnt/...</code>).
            </p>
          </div>

          <div className="flex items-center gap-3 pt-2 min-h-[44px]">
            <input
              type="checkbox"
              id="autoBackupOnZ"
              checked={autoBackupOnZ}
              onChange={e => setAutoBackupOnZ(e.target.checked)}
              className="w-4 h-4 text-primary rounded border-surface-container-highest focus:ring-primary accent-primary"
            />
            <label htmlFor="autoBackupOnZ" className="text-xs font-bold text-on-surface cursor-pointer">
              Déclencher automatiquement une copie externe à chaque clôture de caisse (Rapport Z)
            </label>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-3 border-t border-surface-container-highest/40">
            <button
              type="button"
              onClick={handleManualBackupNow}
              disabled={backingUpNow || !externalBackupPath.trim()}
              className="flex items-center justify-center gap-2 px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-on-surface disabled:opacity-50 rounded-xl text-xs font-bold transition-colors cursor-pointer min-h-[44px]"
            >
              <DownloadCloud className="w-4 h-4 text-primary" />
              <span>{backingUpNow ? 'Sauvegarde en cours...' : 'Sauvegarder immédiatement sur le disque'}</span>
            </button>

            <button
              type="button"
              onClick={handleSaveStorage}
              disabled={savingStorage}
              className="flex items-center justify-center gap-2 px-4 py-2 bg-primary hover:bg-primary-hover text-slate-950 disabled:opacity-50 rounded-xl text-xs font-bold transition-colors shadow-sm cursor-pointer min-h-[44px]"
            >
              <Save className="w-4 h-4" />
              <span>{savingStorage ? 'Enregistrement...' : 'Enregistrer la destination'}</span>
            </button>
          </div>
        </div>
      </div>

      <AuthCredentialsModal
        isOpen={isAuthModalOpen}
        mode={isAuthConfigured ? 'CHANGE' : 'SETUP'}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={() => {
          setIsAuthConfigured(true);
          setIsAuthModalOpen(false);
        }}
      />
    </div>
  );
};
