import React, { useEffect } from 'react';
import { Store } from 'lucide-react';
import type { ShopInfo } from '../../../../services/shopInfo.js';
import { useShopSettingsForm } from '../../../../hooks/useShopSettingsForm.js';
import { SettingsSectionCard } from './SettingsSectionCard.js';

const selectCompany = (info: ShopInfo) => ({
  shop_name: info.shop_name || '',
  shop_subtitle: info.shop_subtitle || '',
  shop_address: info.shop_address || '',
  shop_phone: info.shop_phone || '',
  tax_id: info.tax_id || ''
});

type CompanyForm = ReturnType<typeof selectCompany>;

interface CompanySettingsPanelProps {
  onDirtyChange?: (dirty: boolean) => void;
}

export const CompanySettingsPanel: React.FC<CompanySettingsPanelProps> = ({ onDirtyChange }) => {
  const { form, update, isLoading, isSaving, status, isDirty, save, reload } =
    useShopSettingsForm<CompanyForm>({ selectShop: selectCompany, successText: 'Coordonnées enregistrées.' });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void save(form);
  };

  return (
    <SettingsSectionCard
      icon={Store}
      title="Entreprise"
      description="Coordonnées imprimées sur les reçus thermiques et les factures A4."
      status={status}
      isLoading={isLoading}
      isSaving={isSaving}
      isDirty={isDirty}
      onReload={() => void reload()}
      onSubmit={handleSubmit}
    >
      <div>
        <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
          Nom de l'entreprise *
        </label>
        <input
          type="text"
          required
          maxLength={60}
          value={form.shop_name}
          onChange={e => update('shop_name', e.target.value)}
          placeholder="Mon Entreprise"
          disabled={isLoading || isSaving}
          className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
        />
        <p className="text-pos-badge text-on-surface-variant/70 mt-1">Affiché en en-tête principal (max 60 caractères).</p>
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
          Sous-titre
        </label>
        <input
          type="text"
          maxLength={60}
          value={form.shop_subtitle}
          onChange={e => update('shop_subtitle', e.target.value)}
          placeholder="Détergents & Hygiène"
          disabled={isLoading || isSaving}
          className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
        />
        <p className="text-pos-badge text-on-surface-variant/70 mt-1">Activité ou slogan, affiché sous le nom (max 60 caractères).</p>
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
          Adresse
        </label>
        <input
          type="text"
          maxLength={120}
          value={form.shop_address}
          onChange={e => update('shop_address', e.target.value)}
          placeholder="Rue …, Ville"
          disabled={isLoading || isSaving}
          className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
        />
        <p className="text-pos-badge text-on-surface-variant/70 mt-1">Adresse physique complète (max 120 caractères). Si vide, non imprimée.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
            Téléphone
          </label>
          <input
            type="text"
            maxLength={30}
            value={form.shop_phone}
            onChange={e => update('shop_phone', e.target.value)}
            placeholder="+216 …"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
          />
          <p className="text-pos-badge text-on-surface-variant/70 mt-1">Numéro de contact (max 30 caractères). Si vide, non imprimé.</p>
        </div>

        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
            Matricule fiscal (MF)
          </label>
          <input
            type="text"
            maxLength={30}
            value={form.tax_id}
            onChange={e => update('tax_id', e.target.value)}
            placeholder="0000000/A/M/000"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
          />
          <p className="text-pos-badge text-on-surface-variant/70 mt-1">Identifiant fiscal légal (max 30 caractères).</p>
        </div>
      </div>
    </SettingsSectionCard>
  );
};
