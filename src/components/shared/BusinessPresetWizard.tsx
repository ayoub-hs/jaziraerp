import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  FlaskConical,
  Layers,
  LogIn,
  RefreshCw,
  ShoppingBag,
  Store,
  Truck
} from 'lucide-react';
import {
  MODULE_DEFINITIONS,
  PRESET_IDS,
  PRESET_LABELS,
  presetModules,
  saveEnabledModules,
  type BusinessPreset,
  type ERPModule
} from '../../services/modules.js';
import { AdminLoginModal } from './AdminLoginModal.js';
import { isAdminAuthenticated, subscribeAdminSession } from '../../services/adminSession.js';

interface BusinessPresetWizardProps {
  isOpen: boolean;
  onComplete: () => void;
}

const PRESET_ICONS: Record<BusinessPreset, React.ComponentType<{ className?: string }>> = {
  STORE: ShoppingBag,
  BOOKSHOP: BookOpen,
  MANUFACTURING: FlaskConical,
  RESELLER: Truck,
  ALL: Layers
};

const PRESET_DESCRIPTIONS: Record<BusinessPreset, string> = {
  STORE: 'Boutique de détail, épicerie ou commerce général.',
  BOOKSHOP: 'Librairie, papeterie et services de copie.',
  MANUFACTURING: 'Fabrication, matières premières et production par lots.',
  RESELLER: 'Grossiste, prix de gros et commandes B2B.',
  ALL: 'Toutes les fonctions disponibles.'
};

export const BusinessPresetWizard: React.FC<BusinessPresetWizardProps> = ({
  isOpen,
  onComplete
}) => {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(() => isAdminAuthenticated());
  const [isAdminLoginOpen, setIsAdminLoginOpen] = useState(false);

  useEffect(() => subscribeAdminSession(session => {
    setIsAdmin(session?.role === 'ADMIN');
  }), []);

  if (!isOpen) return null;

  const apply = async (key: string, modules: ERPModule[], preset?: BusinessPreset | '') => {
    if (pending) return;
    if (!isAdmin) {
      setError('Une session administrateur est requise pour enregistrer les modules.');
      setIsAdminLoginOpen(true);
      return;
    }
    setPending(key);
    setError(null);

    const saved = await saveEnabledModules(modules, preset);
    if (!saved) {
      setPending(null);
      setError("Impossible d'enregistrer la configuration. Vérifiez la session administrateur, puis réessayez.");
      return;
    }

    setPending(null);
    onComplete();
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-surface-container-lowest/80 p-4 backdrop-blur-sm print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="module-wizard-title"
    >
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl border border-surface-container-highest/60 bg-surface-container shadow-2xl">
        <div className="p-6 border-b border-surface-container-highest/60">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
              <Layers className="w-6 h-6" />
            </div>
            <div>
              <h1 id="module-wizard-title" className="text-xl font-black text-on-surface">
                Bienvenue — configurez votre ERP
              </h1>
              <p className="text-xs text-on-surface-variant font-medium mt-1">
                Choisissez un profil de départ. La caisse, le stock, les achats, les clients et les documents restent toujours actifs.
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl border border-error/30 bg-error-container/20 text-error text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!isAdmin && (
            <div className="p-3 rounded-xl border border-tertiary/40 bg-tertiary-container/20 text-tertiary text-xs font-semibold flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="flex-1">
                Cette étape modifie la configuration de l’installation. Connectez-vous avec le mot de passe administrateur pour l’enregistrer.
              </span>
              <button
                type="button"
                onClick={() => setIsAdminLoginOpen(true)}
                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-tertiary/40 px-3 hover:bg-tertiary/10"
              >
                <LogIn className="w-4 h-4" />
                Connexion administrateur
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {PRESET_IDS.map(preset => {
              const Icon = PRESET_ICONS[preset];
              const modules = presetModules(preset);
              const isAll = preset === 'ALL';
              const isPending = pending === preset;

              return (
                <button
                  key={preset}
                  type="button"
                  disabled={Boolean(pending)}
                  onClick={() => apply(preset, modules, preset)}
                  className="text-left p-4 rounded-xl border border-surface-container-highest/60 bg-surface-container-high/60 hover:bg-surface-container-high hover:border-primary/40 disabled:opacity-60 disabled:cursor-wait transition-all active:scale-[0.99] cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    {isPending && <RefreshCw className="w-4 h-4 animate-spin text-primary shrink-0" />}
                  </div>
                  <h2 className="mt-3 text-sm font-black text-on-surface">
                    {isAll ? 'Tout activer' : PRESET_LABELS[preset]}
                  </h2>
                  <p className="mt-1 text-pos-caption text-on-surface-variant leading-snug">
                    {PRESET_DESCRIPTIONS[preset]}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {isAll ? (
                      <span className="text-pos-badge font-semibold text-on-surface-variant">
                        {modules.length} modules métier
                      </span>
                    ) : (
                      modules.map(module => (
                        <span
                          key={module}
                          className="text-pos-badge font-semibold px-1.5 py-0.5 rounded bg-surface-container border border-surface-container-highest/60 text-on-surface-variant"
                        >
                          {MODULE_DEFINITIONS[module].title}
                        </span>
                      ))
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={Boolean(pending)}
            onClick={() => apply('CORE', [], '')}
            className="w-full text-left p-4 rounded-xl border border-surface-container-highest/60 bg-surface-container/40 hover:bg-surface-container-high/60 hover:border-primary/30 disabled:opacity-60 disabled:cursor-wait transition-all cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-surface-container border border-surface-container-highest/60 flex items-center justify-center text-on-surface-variant shrink-0">
                {pending === 'CORE' ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Store className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-black text-on-surface">Caisse seulement</h2>
                <p className="text-pos-caption text-on-surface-variant mt-0.5">
                  Ventes, stock, clients, achats, caisse et documents. Aucun module métier.
                </p>
              </div>
            </div>
          </button>

          <p className="text-pos-caption text-on-surface-variant text-center pt-1">
            Vous pourrez activer ou désactiver chaque module plus tard dans Paramètres → Modules.
          </p>
        </div>
      </div>

      <AdminLoginModal
        isOpen={isAdminLoginOpen}
        onClose={() => setIsAdminLoginOpen(false)}
        onSuccess={() => {
          setIsAdmin(true);
          setIsAdminLoginOpen(false);
          setError(null);
        }}
      />
    </div>
  );
};
