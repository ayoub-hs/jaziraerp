import React, { useEffect } from 'react';
import { Store } from 'lucide-react';
import type { ShopInfo } from '../../../../services/shopInfo.js';
import { useShopSettingsForm } from '../../../../hooks/useShopSettingsForm.js';
import { SettingsSectionCard } from './SettingsSectionCard.js';
import { parseTunisianMf } from '../../../../../shared/tunisianMf.js';

const selectCompany = (info: ShopInfo) => ({
  shop_name: info.shop_name || '',
  shop_subtitle: info.shop_subtitle || '',
  shop_address: info.shop_address || '',
  shop_city: info.shop_city || '',
  shop_postal_code: info.shop_postal_code || '',
  shop_country: info.shop_country || 'TN',
  shop_rib: info.shop_rib || '',
  shop_phone: info.shop_phone || '',
  tax_id: info.tax_id || '',
  sale_timbre_mode: info.sale_timbre_mode || 'NONE',
  large_surface_ticket_timbre: info.large_surface_ticket_timbre || '0',
  vat_retention_rate: info.vat_retention_rate || '25',
  fiscal_origin_mode: info.fiscal_origin_mode || 'LEGACY',
  comptoir_stock_priority: info.comptoir_stock_priority || 'LIBRE',
  deferred_invoice_timbre: info.deferred_invoice_timbre || '1',
  deferred_invoice_require_customer: info.deferred_invoice_require_customer || '0'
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

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Ville</label>
          <input type="text" maxLength={60} value={form.shop_city} onChange={e => update('shop_city', e.target.value)} placeholder="Tunis" disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50" />
        </div>
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Code postal</label>
          <input type="text" inputMode="numeric" maxLength={4} value={form.shop_postal_code} onChange={e => update('shop_postal_code', e.target.value.replace(/\D/g, ''))} placeholder="1000" disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50" />
        </div>
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Pays</label>
          <input type="text" maxLength={3} value={form.shop_country} onChange={e => update('shop_country', e.target.value.toUpperCase())} placeholder="TN" disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50" />
        </div>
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
          {form.tax_id.trim() && !parseTunisianMf(form.tax_id).isValid && (
            <p className="text-pos-badge text-warning mt-1">{parseTunisianMf(form.tax_id).issues.join(' ')}</p>
          )}
        </div>
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">RIB (clients publics)</label>
          <input type="text" inputMode="numeric" maxLength={20} value={form.shop_rib} onChange={e => update('shop_rib', e.target.value.replace(/\D/g, ''))} placeholder="20 chiffres" disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50" />
          <p className="text-pos-badge text-on-surface-variant/70 mt-1">Requis par TTN pour une facture à un client public.</p>
        </div>
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Timbre fiscal sur facture de vente</label>
        <select aria-label="Timbre fiscal sur facture de vente" value={form.sale_timbre_mode} onChange={e => update('sale_timbre_mode', e.target.value)} disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50">
          <option value="NONE">Aucun (désactivé)</option>
          <option value="STANDARD">Standard — 1,000 DT par facture</option>
          <option value="LARGE_SURFACE">Grande surface — 1,000 / 1,500 / 2,000 DT selon le montant</option>
        </select>
        <p className="text-pos-badge text-on-surface-variant/70 mt-1">Ajouté après le TTC, hors base TVA et retenue. Laissez désactivé jusqu’à validation comptable.</p>
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Timbre des tickets de vente (grande surface)</label>
        <select aria-label="Timbre des tickets de vente (grande surface)" value={form.large_surface_ticket_timbre} onChange={e => update('large_surface_ticket_timbre', e.target.value)} disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50">
          <option value="0">Aucun</option>
          <option value="1">0,100 DT par ticket (grande surface)</option>
        </select>
        <p className="text-pos-badge text-on-surface-variant/70 mt-1">Code des droits d’enregistrement et de timbre, art. 117-I-10°. Réservé aux grandes surfaces au sens légal.</p>
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Retenue TVA clients publics (%)</label>
        <input
          aria-label="Retenue TVA clients publics (%)"
          type="number"
          min={0}
          max={100}
          step="0.01"
          value={form.vat_retention_rate}
          onChange={e => update('vat_retention_rate', e.target.value)}
          disabled={isLoading || isSaving}
          className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
        />
        <p className="text-pos-badge text-on-surface-variant/70 mt-1">25 % de la TVA sur les ventes ≥ 1.000 DT TTC à une entité publique (Code TVA art. 19 bis). 0 = désactivé.</p>
      </div>

      <div className="rounded-xl border border-surface-container-highest/60 p-3 space-y-3">
        <div className="font-bold text-on-surface">Stock facturé / stock libre</div>
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Mode origine fiscale</label>
          <select aria-label="Mode origine fiscale" value={form.fiscal_origin_mode} onChange={e => update('fiscal_origin_mode', e.target.value)} disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50">
            <option value="LEGACY">LEGACY — comportement historique (déploiement)</option>
            <option value="ENABLED">ENABLED — vente comptoir avec split stock facturé/libre</option>
          </select>
          <p className="text-pos-badge text-on-surface-variant/70 mt-1">Activez après l’inventaire d’ouverture et la validation comptable.</p>
        </div>
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Priorité vente comptoir</label>
          <select aria-label="Priorité vente comptoir" value={form.comptoir_stock_priority} onChange={e => update('comptoir_stock_priority', e.target.value)} disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50">
            <option value="LIBRE">Stock libre d’abord</option>
            <option value="FACTURE">Stock facturé d’abord</option>
          </select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Timbre facture différée</label>
            <select aria-label="Timbre facture différée" value={form.deferred_invoice_timbre} onChange={e => update('deferred_invoice_timbre', e.target.value)} disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50">
              <option value="1">1,000 DT par facture</option>
              <option value="0">Aucun</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">Client obligatoire</label>
            <select aria-label="Client obligatoire pour facture différée" value={form.deferred_invoice_require_customer} onChange={e => update('deferred_invoice_require_customer', e.target.value)} disabled={isLoading || isSaving} className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high disabled:opacity-50">
              <option value="0">Non — « Client Passager » autorisé</option>
              <option value="1">Oui</option>
            </select>
          </div>
        </div>
      </div>
    </SettingsSectionCard>
  );
};
