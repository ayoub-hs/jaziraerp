import React from 'react';
import { Truck, Layers } from 'lucide-react';
import { DeliveryZonesSettings } from '../../DeliveryZonesSettings.js';
import { useEnabledModules } from '../../../../hooks/useEnabledModules.js';

interface DeliverySettingsPanelProps {
  onOpenModules?: () => void;
}

export const DeliverySettingsPanel: React.FC<DeliverySettingsPanelProps> = ({ onOpenModules }) => {
  const [enabledModules] = useEnabledModules();
  const enabled = enabledModules.includes('online_ordering');

  if (enabled) {
    return <DeliveryZonesSettings />;
  }

  return (
    <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-xl bg-secondary/15 border border-secondary/30 flex items-center justify-center text-secondary">
          <Truck className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-base font-black text-on-surface">Zones de Livraison</h2>
          <p className="text-xs text-on-surface-variant font-medium mt-0.5">
            Frais, minimums et jours de livraison pour les commandes en ligne.
          </p>
        </div>
      </div>
      <div className="p-4 rounded-xl border border-surface-container-highest/60 bg-surface-container/60 text-xs text-on-surface-variant flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-primary shrink-0" />
          Activez le module « Commandes en Ligne & Livraison » pour configurer les zones.
        </span>
        {onOpenModules && (
          <button
            type="button"
            onClick={onOpenModules}
            className="shrink-0 px-3.5 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold min-h-[44px]"
          >
            Ouvrir Modules & Métier
          </button>
        )}
      </div>
    </div>
  );
};
