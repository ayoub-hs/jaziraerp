import React from 'react';
import { Save, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import type { ShopSettingsStatus } from '../../../../hooks/useShopSettingsForm.js';

interface SettingsSectionCardProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  status: ShopSettingsStatus | null;
  isLoading: boolean;
  isSaving: boolean;
  isDirty?: boolean;
  onReload?: () => void;
  onSubmit: (event: React.FormEvent) => void;
  submitLabel?: string;
  children: React.ReactNode;
}

/** Shared visual shell for the editable settings sections. */
export const SettingsSectionCard: React.FC<SettingsSectionCardProps> = ({
  icon: Icon,
  title,
  description,
  status,
  isLoading,
  isSaving,
  isDirty = false,
  onReload,
  onSubmit,
  submitLabel = 'Enregistrer',
  children
}) => (
  <form
    onSubmit={onSubmit}
    className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-5"
  >
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
          <Icon className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-base font-black text-on-surface">{title}</h2>
          <p className="text-xs text-on-surface-variant font-medium mt-0.5">{description}</p>
        </div>
      </div>
      {onReload && (
        <button
          type="button"
          onClick={onReload}
          disabled={isLoading || isSaving}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high rounded-xl transition-colors cursor-pointer"
          title="Rafraîchir"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      )}
    </div>

    {status && (
      <div
        className={`p-4 rounded-xl border flex items-center gap-2 text-sm font-semibold ${
          status.type === 'success'
            ? 'bg-success/40 border-success/40 text-success'
            : 'bg-error-container/20 border-error/30 text-error'
        }`}
      >
        {status.type === 'success' ? (
          <CheckCircle2 className="w-5 h-5 shrink-0 text-success" />
        ) : (
          <AlertCircle className="w-5 h-5 shrink-0 text-error" />
        )}
        <span>{status.text}</span>
      </div>
    )}

    {children}

    <div className="pt-3 border-t border-surface-container-highest/40 flex items-center justify-between gap-3">
      {isDirty ? (
        <span className="text-pos-badge font-bold text-tertiary">Modifications non enregistrées</span>
      ) : (
        <span />
      )}
      <button
        type="submit"
        disabled={isLoading || isSaving}
        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary-container hover:brightness-95 disabled:bg-surface-container-high disabled:text-on-surface-variant disabled:shadow-none disabled:cursor-not-allowed text-on-primary-container font-bold text-sm shadow-sm transition-all active:scale-95 cursor-pointer min-h-[44px]"
      >
        {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
        <span>{isSaving ? 'Enregistrement...' : submitLabel}</span>
      </button>
    </div>
  </form>
);
