import React, { useEffect, useRef, useState } from 'react';
import {
  ShoppingBag,
  FlaskConical,
  BookOpen,
  Truck,
  Layers,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import { getShopInfo, setCachedShopInfo, type ShopInfo } from '../../../../services/shopInfo.js';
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
} from '../../../../services/modules.js';
import { useEnabledModules } from '../../../../hooks/useEnabledModules.js';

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

export const ModulesSettingsPanel: React.FC = () => {
  const [enabledModules, setEnabledModules] = useEnabledModules();
  const [withholdingAgent, setWithholdingAgent] = useState(() => getShopInfo().withholding_agent === '1');
  const [isLoading, setIsLoading] = useState(true);
  const [isModuleSaving, setIsModuleSaving] = useState(false);
  const isModuleSavingRef = useRef(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const activePreset = presetForModules(enabledModules);
  const profileLabel = enabledModules.length === 0
    ? 'Caisse seulement'
    : activePreset
    ? PRESET_LABELS[activePreset]
    : 'Personnalisé';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/settings/shop');
        if (res.ok) {
          const data: ShopInfo = await res.json();
          setCachedShopInfo(data);
          if (!cancelled) {
            setWithholdingAgent(data.withholding_agent === '1');
            setEnabledModules(getEnabledModules());
          }
        }
      } catch {
        // Keep the cached selection; module saves still show their own error.
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [setEnabledModules]);

  const handleApplyPreset = async (preset: BusinessPreset) => {
    if (isModuleSavingRef.current) return;
    isModuleSavingRef.current = true;
    setIsModuleSaving(true);
    setStatusMsg(null);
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
    setStatusMsg(null);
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

  const handleToggleWithholdingAgent = async () => {
    if (isModuleSavingRef.current || isLoading) return;
    const previousAgent = withholdingAgent;
    const previousModules = enabledModules;
    const nextAgent = !withholdingAgent;
    const nextModules: ERPModule[] = nextAgent && !enabledModules.includes('tej_withholding')
      ? [...enabledModules, 'tej_withholding']
      : enabledModules;

    isModuleSavingRef.current = true;
    setIsModuleSaving(true);
    setStatusMsg(null);
    setWithholdingAgent(nextAgent);
    setEnabledModules(nextModules);
    try {
      const res = await fetch('/api/settings/shop', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          withholding_agent: nextAgent ? '1' : '0',
          enabled_modules: JSON.stringify(nextModules),
          business_preset: presetForModules(nextModules) || '',
          modules_configured: '1'
        })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Impossible d’enregistrer l’agent de retenue.');
      }
      const saved: ShopInfo = await res.json();
      setCachedShopInfo(saved);
      setWithholdingAgent(saved.withholding_agent === '1');
      setEnabledModules(getEnabledModules());
      setStatusMsg({
        type: 'success',
        text: nextAgent ? 'Agent de retenue activé.' : 'Agent de retenue désactivé.'
      });
    } catch (err: any) {
      setWithholdingAgent(previousAgent);
      setEnabledModules(previousModules);
      setStatusMsg({ type: 'error', text: err.message || 'Impossible d’enregistrer l’agent de retenue.' });
    } finally {
      isModuleSavingRef.current = false;
      setIsModuleSaving(false);
    }
  };

  return (
    <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-container-highest/60 pb-3">
        <div>
          <h2 className="text-base font-black text-on-surface flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary" />
            <span>Modules & Métier</span>
          </h2>
          <p className="text-xs text-on-surface-variant mt-0.5">
            La caisse, le stock, les achats, les clients et les documents restent toujours actifs.
            Activez les modules métier selon votre activité.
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

      {statusMsg && (
        <div
          className={`p-3 rounded-xl border flex items-center gap-2 text-xs font-semibold ${
            statusMsg.type === 'success'
              ? 'bg-success/40 border-success/40 text-success'
              : 'bg-error-container/20 border-error/30 text-error'
          }`}
        >
          {statusMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-success" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-error" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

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
                  isModuleSaving ? 'opacity-50 cursor-wait' : 'cursor-pointer'
                } ${
                  isEnabled
                    ? 'bg-surface-container border-primary/40 shadow-xs'
                    : 'bg-surface-container/40 border-surface-container-highest/40'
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
                      <span className="text-pos-badge font-bold bg-warning/15 text-warning px-1.5 py-0.2 rounded font-mono uppercase">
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
                    aria-label={info.title}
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
          disabled={isModuleSaving || isLoading}
          onChange={handleToggleWithholdingAgent}
          className="w-4 h-4 mt-0.5 text-primary rounded border-surface-container-highest focus:ring-primary accent-primary disabled:cursor-not-allowed"
        />
        <div className="min-w-0">
          <span className="text-xs font-bold text-on-surface">
            Agent de retenue à la source
          </span>
          <p className="text-pos-caption text-on-surface-variant mt-0.5 leading-snug">
            Active le module TEJ et le rend obligatoire : les certificats de retenue doivent être
            déposés sur la plateforme TEJ. Désactivez uniquement si l'entreprise n'opère aucune retenue.
          </p>
        </div>
      </label>
    </div>
  );
};
