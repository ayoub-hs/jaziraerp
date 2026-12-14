import React, { useEffect } from 'react';
import { Calculator, Copy, BookOpen } from 'lucide-react';
import type { ShopInfo } from '../../../../services/shopInfo.js';
import { useModuleSurface } from '../../../../hooks/useModuleSurface.js';
import { useShopSettingsForm } from '../../../../hooks/useShopSettingsForm.js';
import { SettingsSectionCard } from './SettingsSectionCard.js';
import { ServicePricingTiersEditor } from './ServicePricingTiersEditor.js';

const selectShop = (info: ShopInfo) => ({
  default_retail_markup_percent: info.default_retail_markup_percent || '',
  default_wholesale_markup_percent: info.default_wholesale_markup_percent || '',
  pos_delivery_enabled: '',
  pos_price_approval_enabled: '',
  offline_late_flag_hours: '',
  cash_out_approval_threshold: '',
  wallet_topup_card_enabled: '',
  stock_reservation_policy: '',
  loyalty_enabled: '',
  loyalty_earn_rate: '',
  loyalty_point_value: '',
  loyalty_min_redeem_points: '',
  loyalty_max_redeem_percent: '',
  cash_rounding_mode: 'NONE',
  default_delivery_fee: '',
  service_price_copy_bw: '',
  service_price_copy_color: '',
  service_price_print_bw: '',
  service_price_print_color: '',
  service_price_plastif: '',
  service_price_reliure: '',
  service_pricing_tiers: '[]'
});

const selectGeneral = (general: Record<string, string>) => ({
  pos_delivery_enabled: general.pos_delivery_enabled || '0',
  pos_price_approval_enabled: general.pos_price_approval_enabled || '0',
  offline_late_flag_hours: general.offline_late_flag_hours || '48',
  cash_out_approval_threshold: general.cash_out_approval_threshold || '100.000',
  wallet_topup_card_enabled: general.wallet_topup_card_enabled || '0',
  stock_reservation_policy: general.stock_reservation_policy || 'BLOCK_ONLY',
  loyalty_enabled: general.loyalty_enabled || '0',
  loyalty_earn_rate: general.loyalty_earn_rate || '1',
  loyalty_point_value: general.loyalty_point_value || '0.010',
  loyalty_min_redeem_points: general.loyalty_min_redeem_points || '100',
  loyalty_max_redeem_percent: general.loyalty_max_redeem_percent || '50',
  cash_rounding_mode: general.cash_rounding_mode || 'NONE',
  default_delivery_fee: general.default_delivery_fee || '',
  service_price_copy_bw: general.service_price_copy_bw || '',
  service_price_copy_color: general.service_price_copy_color || '',
  service_price_print_bw: general.service_price_print_bw || '',
  service_price_print_color: general.service_price_print_color || '',
  service_price_plastif: general.service_price_plastif || '',
  service_price_reliure: general.service_price_reliure || '',
  service_pricing_tiers: general.service_pricing_tiers || '[]'
});

type SalesForm = ReturnType<typeof selectShop> & ReturnType<typeof selectGeneral>;

interface SalesDefaultsPanelProps {
  onDirtyChange?: (dirty: boolean) => void;
}

export const SalesDefaultsPanel: React.FC<SalesDefaultsPanelProps> = ({ onDirtyChange }) => {
  const { active: bookshopEnabled } = useModuleSurface('bookshop.service-prices');
  const { form, update, isLoading, isSaving, status, isDirty, save, reload } =
    useShopSettingsForm<SalesForm>({
      selectShop,
      selectGeneral,
      successText: 'Tarifs et marges enregistrés.'
    });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void save(
      {
        default_retail_markup_percent: form.default_retail_markup_percent,
        default_wholesale_markup_percent: form.default_wholesale_markup_percent
      },
      {
        pos_delivery_enabled: form.pos_delivery_enabled === '1' ? '1' : '0',
        pos_price_approval_enabled: form.pos_price_approval_enabled === '1' ? '1' : '0',
        offline_late_flag_hours: form.offline_late_flag_hours || '48',
        cash_out_approval_threshold: form.cash_out_approval_threshold || '100.000',
        wallet_topup_card_enabled: form.wallet_topup_card_enabled === '1' ? '1' : '0',
        stock_reservation_policy: form.stock_reservation_policy === 'ALL' ? 'ALL' : 'BLOCK_ONLY',
        loyalty_enabled: form.loyalty_enabled === '1' ? '1' : '0',
        loyalty_earn_rate: form.loyalty_earn_rate,
        loyalty_point_value: form.loyalty_point_value,
        loyalty_min_redeem_points: form.loyalty_min_redeem_points,
        loyalty_max_redeem_percent: form.loyalty_max_redeem_percent,
        cash_rounding_mode: form.cash_rounding_mode || 'NONE',
        default_delivery_fee: form.default_delivery_fee,
        service_price_copy_bw: form.service_price_copy_bw,
        service_price_copy_color: form.service_price_copy_color,
        service_price_print_bw: form.service_price_print_bw,
        service_price_print_color: form.service_price_print_color,
        service_price_plastif: form.service_price_plastif,
        service_price_reliure: form.service_price_reliure,
        service_pricing_tiers: form.service_pricing_tiers
      }
    );
  };

  return (
    <SettingsSectionCard
      icon={Calculator}
      title="Ventes & tarifs"
      description="Marges suggérées, frais de livraison et tarifs des services rapides."
      status={status}
      isLoading={isLoading}
      isSaving={isSaving}
      isDirty={isDirty}
      onReload={() => void reload()}
      onSubmit={handleSubmit}
    >
      <div>
        <h3 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-2">
          Marges par défaut (%)
        </h3>
        <p className="text-pos-badge text-on-surface-variant/70 mb-3">
          Pourcentages utilisés pour suggérer les prix de vente dans le formulaire de création de
          produit. Laisser vide si aucune suggestion par défaut.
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
              value={form.default_retail_markup_percent}
              onChange={e => update('default_retail_markup_percent', e.target.value)}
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
              value={form.default_wholesale_markup_percent}
              onChange={e => update('default_wholesale_markup_percent', e.target.value)}
              placeholder="ex: 20"
              disabled={isLoading || isSaving}
              className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
            />
            <p className="text-pos-badge text-on-surface-variant/70 mt-1">Entre 0 et 1000 % (ex: 20 pour 20%).</p>
          </div>
        </div>
      </div>

      <div className="pt-4 border-t border-surface-container-highest/40 space-y-3">
        <div className="flex items-center gap-2">
          <Copy className="w-4 h-4 text-primary" />
          <h3 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
            Tarifs des Services Rapides & Frais de Livraison
          </h3>
        </div>
        <p className="text-pos-badge text-on-surface-variant/70">
          Tarifs par défaut configurés pour le module de caisse, copies, reliures et livraisons.
        </p>

        <label className="flex items-start gap-2.5 rounded-xl border border-surface-container-highest/60 bg-surface-container-high/50 p-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={form.pos_price_approval_enabled === '1'}
            onChange={e => update('pos_price_approval_enabled', e.target.checked ? '1' : '0')}
            disabled={isLoading || isSaving}
            className="mt-0.5 w-4 h-4 rounded border-surface-container-highest text-primary focus:ring-primary accent-primary cursor-pointer"
          />
          <span>
            <span className="block text-xs font-bold text-on-surface">Approbation des prix et remises</span>
            <span className="block text-pos-badge text-on-surface-variant/70 mt-0.5">
              Si activé, une remise ou un prix modifié par un caissier exige un administrateur.
              Désactivé par défaut.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2.5 rounded-xl border border-surface-container-highest/60 bg-surface-container-high/50 p-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={form.pos_delivery_enabled === '1'}
            onChange={e => update('pos_delivery_enabled', e.target.checked ? '1' : '0')}
            disabled={isLoading || isSaving}
            className="mt-0.5 w-4 h-4 rounded border-surface-container-highest text-primary focus:ring-primary accent-primary cursor-pointer"
          />
          <span>
            <span className="block text-xs font-bold text-on-surface">Activer la livraison au comptoir</span>
            <span className="block text-pos-badge text-on-surface-variant/70 mt-0.5">
              Affiche l'option « Livraison » dans le panier. Désactivé par défaut.
            </span>
          </span>
        </label>

        <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-high/50 p-3 space-y-2">
          <label className="block text-xs font-bold text-on-surface" htmlFor="stock-reservation-policy">
            Politique des réservations de stock
          </label>
          <select
            id="stock-reservation-policy"
            aria-label="Politique des réservations de stock"
            value={form.stock_reservation_policy}
            onChange={e => update('stock_reservation_policy', e.target.value)}
            disabled={isLoading || isSaving}
            className="w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-sm font-semibold text-on-surface disabled:opacity-50"
          >
            <option value="BLOCK_ONLY">Bloquer seulement les articles configurés « bloquer si stock insuffisant » (défaut)</option>
            <option value="ALL">Respecter les réservations pour tous les articles</option>
          </select>
          <p className="text-pos-badge text-on-surface-variant/70">
            En mode « tous les articles », une vente en ligne refuse la quantité déjà réservée,
            même pour un article autorisé à passer en stock négatif. Les rejeux hors-ligne
            déjà terminés ne sont jamais bloqués.
          </p>
        </div>

        <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-high/50 p-3 space-y-3">
          <label className="flex items-start gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={form.loyalty_enabled === '1'}
              onChange={e => update('loyalty_enabled', e.target.checked ? '1' : '0')}
              disabled={isLoading || isSaving}
              className="mt-0.5 w-4 h-4 rounded border-surface-container-highest text-primary focus:ring-primary accent-primary cursor-pointer"
            />
            <span>
              <span className="block text-xs font-bold text-on-surface">Programme de fidélité</span>
              <span className="block text-pos-badge text-on-surface-variant/70 mt-0.5">
                Les clients gagnent des points sur le TTC net payé et peuvent les utiliser en
                remise commerciale (TVA recalculée). Désactivé par défaut.
              </span>
            </span>
          </label>
          {form.loyalty_enabled === '1' && (
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-bold text-on-surface">
                Points par DT
                <input
                  aria-label="Points par dinar"
                  type="number"
                  min="0"
                  step="0.1"
                  value={form.loyalty_earn_rate}
                  onChange={e => update('loyalty_earn_rate', e.target.value)}
                  disabled={isLoading || isSaving}
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface disabled:opacity-50"
                />
              </label>
              <label className="block text-xs font-bold text-on-surface">
                Valeur d’un point (DT)
                <input
                  aria-label="Valeur d'un point"
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={form.loyalty_point_value}
                  onChange={e => update('loyalty_point_value', e.target.value)}
                  disabled={isLoading || isSaving}
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface disabled:opacity-50"
                />
              </label>
              <label className="block text-xs font-bold text-on-surface">
                Minimum à utiliser
                <input
                  aria-label="Minimum de points à utiliser"
                  type="number"
                  min="0"
                  step="1"
                  value={form.loyalty_min_redeem_points}
                  onChange={e => update('loyalty_min_redeem_points', e.target.value)}
                  disabled={isLoading || isSaving}
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface disabled:opacity-50"
                />
              </label>
              <label className="block text-xs font-bold text-on-surface">
                Maximum du panier (%)
                <input
                  aria-label="Pourcentage maximum du panier"
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={form.loyalty_max_redeem_percent}
                  onChange={e => update('loyalty_max_redeem_percent', e.target.value)}
                  disabled={isLoading || isSaving}
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface disabled:opacity-50"
                />
              </label>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-high/50 p-3 space-y-2">
          <label className="block text-xs font-bold text-on-surface" htmlFor="offline-late-flag-hours">
            Délai de signalement hors-ligne (heures)
          </label>
          <input
            id="offline-late-flag-hours"
            aria-label="Délai de signalement hors-ligne (heures)"
            type="number"
            min="1"
            max="8760"
            step="1"
            value={form.offline_late_flag_hours}
            onChange={e => update('offline_late_flag_hours', e.target.value)}
            disabled={isLoading || isSaving}
            className="w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-sm font-semibold text-on-surface disabled:opacity-50"
          />
          <p className="text-pos-badge text-on-surface-variant/70">
            Une vente hors-ligne synchronisée plus de ce délai après sa date est conservée
            et signalée dans le journal des exceptions (« à vérifier »). Défaut : 48 heures.
          </p>
        </div>

        <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-high/50 p-3 space-y-2">
          <label className="block text-xs font-bold text-on-surface" htmlFor="cash-out-approval-threshold">
            Seuil d’approbation des sorties de caisse (DT)
          </label>
          <input
            id="cash-out-approval-threshold"
            aria-label="Seuil d’approbation des sorties de caisse (DT)"
            type="number"
            min="0"
            step="0.001"
            value={form.cash_out_approval_threshold}
            onChange={e => update('cash_out_approval_threshold', e.target.value)}
            disabled={isLoading || isSaving}
            className="w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-sm font-semibold text-on-surface disabled:opacity-50"
          />
          <p className="text-pos-badge text-on-surface-variant/70">
            Au-delà de ce cumul de sorties non approuvées par session, un caissier a besoin
            du PIN d’un responsable. Défaut : 100.000 DT.
          </p>
        </div>

        <label className="flex items-start gap-2.5 rounded-xl border border-surface-container-highest/60 bg-surface-container-high/50 p-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={form.wallet_topup_card_enabled === '1'}
            onChange={e => update('wallet_topup_card_enabled', e.target.checked ? '1' : '0')}
            disabled={isLoading || isSaving}
            className="mt-0.5 w-4 h-4 rounded border-surface-container-highest/60 bg-surface-container text-primary focus:ring-primary accent-primary cursor-pointer"
          />
          <span>
            <span className="block text-xs font-bold text-on-surface">Recharges portefeuille par carte ou virement à la caisse</span>
            <span className="block text-pos-badge text-on-surface-variant/70 mt-0.5">
              Désactivé par défaut. Si activé, un caissier a besoin d’une référence et du PIN d’un
              responsable pour créditer le portefeuille sans espèces.
            </span>
          </span>
        </label>

        <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-high/50 p-3 space-y-2">
          <label className="block text-xs font-bold text-on-surface" htmlFor="cash-rounding-mode">
            Arrondi de la monnaie en espèces
          </label>
          <select
            id="cash-rounding-mode"
            aria-label="Arrondi de la monnaie en espèces"
            value={form.cash_rounding_mode}
            onChange={e => update('cash_rounding_mode', e.target.value)}
            disabled={isLoading || isSaving}
            className="w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-sm font-semibold text-on-surface disabled:opacity-50"
          >
            <option value="NONE">Désactivé (défaut)</option>
            <option value="NEAREST_50">Arrondi au 0,050 DT</option>
            <option value="NEAREST_100">Arrondi au 0,100 DT</option>
            <option value="UP_100">Toujours au 0,100 DT supérieur</option>
          </select>
          <p className="text-pos-badge text-on-surface-variant/70">
            Arrondit uniquement la monnaie rendue en espèces. Le total, la TVA et les autres
            moyens de paiement restent exacts. Aucun arrondi n’est imprimé sur le ticket.
            Activer seulement après signature du propriétaire.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Frais de livraison standard (DT)
            </label>
            <input
              type="number"
              step="0.5"
              min="0"
              value={form.default_delivery_fee}
              onChange={e => update('default_delivery_fee', e.target.value)}
              placeholder="7.000"
              disabled={isLoading || isSaving}
              className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
            />
          </div>

          {bookshopEnabled ? (
            <>
              <div>
                <label className="block text-xs font-bold text-on-surface-variant mb-1">
                  Photocopie N&B (DT/page)
                </label>
                <input
                  type="number"
                  step="0.005"
                  min="0"
                  value={form.service_price_copy_bw}
                  onChange={e => update('service_price_copy_bw', e.target.value)}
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
                  value={form.service_price_copy_color}
                  onChange={e => update('service_price_copy_color', e.target.value)}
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
                  value={form.service_price_print_bw}
                  onChange={e => update('service_price_print_bw', e.target.value)}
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
                  value={form.service_price_print_color}
                  onChange={e => update('service_price_print_color', e.target.value)}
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
                  value={form.service_price_plastif}
                  onChange={e => update('service_price_plastif', e.target.value)}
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
                  value={form.service_price_reliure}
                  onChange={e => update('service_price_reliure', e.target.value)}
                  placeholder="2.500"
                  disabled={isLoading || isSaving}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-mono font-semibold text-on-surface bg-surface-container-high disabled:opacity-50"
                />
              </div>
              <ServicePricingTiersEditor
                value={form.service_pricing_tiers}
                onChange={value => update('service_pricing_tiers', value)}
                disabled={isLoading || isSaving}
              />
            </>
          ) : (
            <div className="p-3 bg-surface-container-high rounded-xl border border-surface-container-highest/60 flex items-center gap-2 text-xs text-on-surface-variant">
              <BookOpen className="w-4 h-4 text-primary shrink-0" />
              <span>
                Activez le module Librairie & Services de Copie pour configurer les tarifs de
                photocopie, impression, plastification et reliure.
              </span>
            </div>
          )}
        </div>
      </div>
    </SettingsSectionCard>
  );
};
