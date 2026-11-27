import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import type {
  TaxAppliesTo,
  TaxBase,
  TaxCalcType,
  TaxComponent,
  TaxKind,
  TaxProfile,
  TaxProductRow
} from '../../types/index.js';
import { getShopInfo, setCachedShopInfo, type ShopInfo } from '../../services/shopInfo.js';
import { refreshTaxCatalog } from '../../services/taxCatalog.js';
import { formatMoney } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

const KIND_LABELS: Record<TaxKind, string> = {
  VAT: 'TVA',
  FODEC: 'FODEC',
  EXCISE: 'Droit de consommation',
  TIMBRE: 'Timbre',
  WITHHOLDING: 'Retenue à la source',
  VAT_RETENTION: 'Retenue TVA'
};

const BASE_LABELS: Record<TaxBase, string> = {
  LINE_NET: 'Net de ligne (HT)',
  LINE_GROSS: 'Montant de ligne (TTC)',
  DOCUMENT_NET: 'Net du document'
};

const APPLIES_LABELS: Record<TaxAppliesTo, string> = {
  SALE: 'Ventes',
  PURCHASE: 'Achats',
  BOTH: 'Ventes + achats'
};

interface ComponentFormState {
  code: string;
  label: string;
  kind: TaxKind;
  calc_type: TaxCalcType;
  rate: string;
  fixed_amount: string;
  base: TaxBase;
  price_includes: boolean;
  in_vat_base: boolean;
  recoverable: boolean;
  applies_to: TaxAppliesTo;
  legal_reference: string;
  verification_status: 'DRAFT' | 'VERIFIED';
  verified_by: string;
  verified_at: string;
  effective_from: string;
  effective_to: string;
  active: boolean;
  notes: string;
}

const EMPTY_COMPONENT: ComponentFormState = {
  code: '',
  label: '',
  kind: 'VAT',
  calc_type: 'PERCENT',
  rate: '',
  fixed_amount: '',
  base: 'LINE_NET',
  price_includes: false,
  in_vat_base: false,
  recoverable: true,
  applies_to: 'SALE',
  legal_reference: '',
  verification_status: 'DRAFT',
  verified_by: '',
  verified_at: '',
  effective_from: '',
  effective_to: '',
  active: true,
  notes: ''
};

interface ProfileFormState {
  code: string;
  label: string;
  applies_to: 'SALE' | 'PURCHASE';
  active: boolean;
  notes: string;
  component_ids: string[];
}

const EMPTY_PROFILE: ProfileFormState = {
  code: '',
  label: '',
  applies_to: 'SALE',
  active: true,
  notes: '',
  component_ids: []
};

function toComponentForm(component: TaxComponent): ComponentFormState {
  return {
    code: component.code,
    label: component.label,
    kind: component.kind,
    calc_type: component.calc_type,
    rate: component.rate === null ? '' : String(component.rate),
    fixed_amount: component.fixed_amount === null ? '' : String(component.fixed_amount),
    base: component.base,
    price_includes: component.price_includes === 1,
    in_vat_base: component.in_vat_base === 1,
    recoverable: component.recoverable === 1,
    applies_to: component.applies_to,
    legal_reference: component.legal_reference || '',
    verification_status: component.verification_status,
    verified_by: component.verified_by || '',
    verified_at: component.verified_at || '',
    effective_from: component.effective_from || '',
    effective_to: component.effective_to || '',
    active: component.active === 1,
    notes: component.notes || ''
  };
}

function toProfileForm(profile: TaxProfile): ProfileFormState {
  return {
    code: profile.code,
    label: profile.label,
    applies_to: profile.applies_to,
    active: profile.active === 1,
    notes: profile.notes || '',
    component_ids: profile.components.map(component => component.id)
  };
}

export const TaxSettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<ShopInfo>(() => getShopInfo());
  const [components, setComponents] = useState<TaxComponent[]>([]);
  const [profiles, setProfiles] = useState<TaxProfile[]>([]);
  const [products, setProducts] = useState<TaxProductRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [componentModalOpen, setComponentModalOpen] = useState(false);
  useDialogA11y<HTMLDivElement>(componentModalOpen, () => setComponentModalOpen(false), '[data-dialog="tax-component"]');
  const [editingComponentId, setEditingComponentId] = useState<string | null>(null);
  const [componentForm, setComponentForm] = useState<ComponentFormState>(EMPTY_COMPONENT);
  const [savingComponent, setSavingComponent] = useState(false);

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  useDialogA11y<HTMLDivElement>(profileModalOpen, () => setProfileModalOpen(false), '[data-dialog="tax-profile"]');
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState<ProfileFormState>(EMPTY_PROFILE);
  const [savingTaxProfile, setSavingTaxProfile] = useState(false);

  const [productSearch, setProductSearch] = useState('');
  const [assigningProductId, setAssigningProductId] = useState<string | null>(null);

  const saleProfiles = useMemo(
    () => profiles.filter(profile => profile.applies_to === 'SALE' && profile.active === 1),
    [profiles]
  );
  const purchaseProfiles = useMemo(
    () => profiles.filter(profile => profile.applies_to === 'PURCHASE' && profile.active === 1),
    [profiles]
  );

  const filteredProducts = useMemo(() => {
    const query = productSearch.trim().toLowerCase();
    if (!query) return products.slice(0, 100);
    return products
      .filter(product =>
        [product.name, product.product_name, product.variant_label, product.barcode, product.tax_profile_code, product.purchase_tax_profile_code]
          .filter(Boolean)
          .some(value => String(value).toLowerCase().includes(query))
      )
      .slice(0, 100);
  }, [products, productSearch]);

  const showStatus = (text: string, type: 'success' | 'error' = 'success') => {
    setStatus({ type, text });
    window.setTimeout(() => setStatus(null), 4000);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [shopRes, componentsRes, profilesRes, productsRes] = await Promise.all([
        fetch('/api/settings/shop'),
        fetch('/api/tax/components'),
        fetch('/api/tax/profiles'),
        fetch('/api/tax/skus')
      ]);

      if (shopRes.ok) {
        const data: ShopInfo = await shopRes.json();
        setSettings(data);
        setCachedShopInfo(data);
      }
      if (componentsRes.ok) setComponents(await componentsRes.json());
      if (profilesRes.ok) setProfiles(await profilesRes.json());
      if (productsRes.ok) setProducts(await productsRes.json());
      await refreshTaxCatalog().catch(() => {
        // The POS keeps its previous catalogue; the server stays authoritative.
      });
    } catch (err: any) {
      showStatus(err.message || 'Impossible de charger la configuration fiscale.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const updateSetting = <K extends keyof ShopInfo>(key: K, value: ShopInfo[K]) => {
    setSettings(previous => ({ ...previous, [key]: value }));
  };

  const handleSaveFiscalProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    try {
      const res = await fetch('/api/settings/shop', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          legal_form: settings.legal_form || '',
          taxpayer_category: settings.taxpayer_category || '',
          tax_residence: settings.tax_residence || '1',
          activity: settings.activity || '',
          email: settings.email || '',
          fiscal_year_start_month: settings.fiscal_year_start_month || '1',
          vat_regime: settings.vat_regime || '',
          default_sale_tax_profile_id: settings.default_sale_tax_profile_id || '',
          default_purchase_tax_profile_id: settings.default_purchase_tax_profile_id || ''
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec de l’enregistrement du profil fiscal.');
      setSettings(data);
      setCachedShopInfo(data);
      showStatus('Profil fiscal enregistré.');
    } catch (err: any) {
      showStatus(err.message, 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const openCreateComponent = () => {
    setEditingComponentId(null);
    setComponentForm(EMPTY_COMPONENT);
    setComponentModalOpen(true);
  };

  const openEditComponent = (component: TaxComponent) => {
    setEditingComponentId(component.id);
    setComponentForm(toComponentForm(component));
    setComponentModalOpen(true);
  };

  const handleComponentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingComponent) return;
    setSavingComponent(true);
    try {
      const payload: Record<string, unknown> = {
        code: componentForm.code,
        label: componentForm.label,
        kind: componentForm.kind,
        calc_type: componentForm.calc_type,
        base: componentForm.base,
        price_includes: componentForm.price_includes,
        in_vat_base: componentForm.in_vat_base,
        recoverable: componentForm.recoverable,
        applies_to: componentForm.applies_to,
        legal_reference: componentForm.legal_reference,
        verification_status: componentForm.verification_status,
        verified_by: componentForm.verified_by,
        verified_at: componentForm.verified_at,
        effective_from: componentForm.effective_from,
        effective_to: componentForm.effective_to,
        active: componentForm.active,
        notes: componentForm.notes
      };
      if (componentForm.calc_type === 'PERCENT') {
        payload.rate = Number(componentForm.rate);
        payload.fixed_amount = null;
      } else {
        payload.rate = null;
        payload.fixed_amount = Number(componentForm.fixed_amount);
      }

      const res = await fetch(
        editingComponentId ? `/api/tax/components/${editingComponentId}` : '/api/tax/components',
        {
          method: editingComponentId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec de l’enregistrement de la taxe.');
      setComponentModalOpen(false);
      showStatus(editingComponentId ? 'Taxe mise à jour.' : 'Taxe créée.');
      await loadAll();
    } catch (err: any) {
      showStatus(err.message, 'error');
    } finally {
      setSavingComponent(false);
    }
  };

  const handleDeleteComponent = async (component: TaxComponent) => {
    if (!window.confirm(`Supprimer la taxe ${component.code} ?`)) return;
    try {
      const res = await fetch(`/api/tax/components/${component.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Suppression impossible.');
      showStatus('Taxe supprimée.');
      await loadAll();
    } catch (err: any) {
      showStatus(err.message, 'error');
    }
  };

  const openCreateProfile = () => {
    setEditingProfileId(null);
    setProfileForm(EMPTY_PROFILE);
    setProfileModalOpen(true);
  };

  const openEditProfile = (profile: TaxProfile) => {
    setEditingProfileId(profile.id);
    setProfileForm(toProfileForm(profile));
    setProfileModalOpen(true);
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingTaxProfile) return;
    setSavingTaxProfile(true);
    try {
      const res = await fetch(
        editingProfileId ? `/api/tax/profiles/${editingProfileId}` : '/api/tax/profiles',
        {
          method: editingProfileId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(profileForm)
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec de l’enregistrement du profil.');
      setProfileModalOpen(false);
      showStatus(editingProfileId ? 'Profil fiscal mis à jour.' : 'Profil fiscal créé.');
      await loadAll();
    } catch (err: any) {
      showStatus(err.message, 'error');
    } finally {
      setSavingTaxProfile(false);
    }
  };

  const handleDeleteProfile = async (profile: TaxProfile) => {
    if (!window.confirm(`Supprimer le profil ${profile.code} ?`)) return;
    try {
      const res = await fetch(`/api/tax/profiles/${profile.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Suppression impossible.');
      showStatus('Profil fiscal supprimé.');
      await loadAll();
    } catch (err: any) {
      showStatus(err.message, 'error');
    }
  };

  const handleAssignProduct = async (productId: string, profileId: string) => {
    setAssigningProductId(productId);
    try {
      const res = await fetch(`/api/tax/skus/${productId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tax_profile_id: profileId || null })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Assignation impossible.');
      setProducts(previous =>
        previous.map(product => {
          if (product.id !== productId) return product;
          const profile = saleProfiles.find(item => item.id === profileId);
          return {
            ...product,
            tax_profile_id: profileId || null,
            tax_profile_code: profile?.code || null,
            tax_profile_label: profile?.label || null
          };
        })
      );
      showStatus('Profil fiscal de l’article mis à jour.');
    } catch (err: any) {
      showStatus(err.message, 'error');
    } finally {
      setAssigningProductId(null);
    }
  };

  const handleAssignPurchaseProduct = async (productId: string, profileId: string) => {
    setAssigningProductId(productId);
    try {
      const res = await fetch(`/api/tax/skus/${productId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purchase_tax_profile_id: profileId || null })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Assignation impossible.');
      setProducts(previous =>
        previous.map(product => {
          if (product.id !== productId) return product;
          const profile = purchaseProfiles.find(item => item.id === profileId);
          return {
            ...product,
            purchase_tax_profile_id: profileId || null,
            purchase_tax_profile_code: profile?.code || null,
            purchase_tax_profile_label: profile?.label || null
          };
        })
      );
      showStatus('Profil fiscal d’achat de l’article mis à jour.');
    } catch (err: any) {
      showStatus(err.message, 'error');
    } finally {
      setAssigningProductId(null);
    }
  };

  const toggleProfileComponent = (componentId: string) => {
    setProfileForm(previous => ({
      ...previous,
      component_ids: previous.component_ids.includes(componentId)
        ? previous.component_ids.filter(id => id !== componentId)
        : [...previous.component_ids, componentId]
    }));
  };

  const availableComponents = components.filter(
    component =>
      component.applies_to === 'BOTH' || component.applies_to === profileForm.applies_to
  );

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-black text-on-surface">Fiscalité & taxes</h1>
              <p className="text-xs text-on-surface-variant font-medium mt-0.5">
                Profil légal, composants de taxe, profils par défaut et affectation aux articles.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high rounded-xl transition-colors"
            title="Rafraîchir"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-[11px] leading-relaxed text-warning">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Les valeurs <strong>DRAFT</strong> sont provisoires. Ne les considérez pas comme
            conformes avant la signature du registre légal (expert-comptable / avocat fiscaliste).
            Les exports officiels restent des brouillons tant que ce n’est pas validé.
          </span>
        </div>

        {status && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-xl border p-3 text-xs font-semibold ${
              status.type === 'success'
                ? 'border-success/30 bg-success/10 text-success'
                : 'border-error/30 bg-error-container/20 text-error'
            }`}
          >
            {status.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{status.text}</span>
          </div>
        )}

        <form onSubmit={handleSaveFiscalProfile} className="mt-6 space-y-4">
          <h2 className="text-sm font-black text-on-surface uppercase tracking-wide">
            Profil de l’entreprise
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-[11px] font-bold text-on-surface-variant uppercase">Forme juridique</span>
              <input
                value={settings.legal_form || ''}
                onChange={e => updateSetting('legal_form', e.target.value)}
                placeholder="SARL, SUARL, SA, EI…"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              />
            </label>

            <label className="block">
              <span className="text-[11px] font-bold text-on-surface-variant uppercase">Catégorie fiscale</span>
              <select
                value={settings.taxpayer_category || ''}
                onChange={e => updateSetting('taxpayer_category', e.target.value)}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              >
                <option value="">Non renseignée</option>
                <option value="PM">Personne morale (PM)</option>
                <option value="PP">Personne physique (PP)</option>
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] font-bold text-on-surface-variant uppercase">Activité</span>
              <input
                value={settings.activity || ''}
                onChange={e => updateSetting('activity', e.target.value)}
                placeholder="Libellé d’activité"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              />
            </label>

            <label className="block">
              <span className="text-[11px] font-bold text-on-surface-variant uppercase">Email fiscal</span>
              <input
                type="email"
                value={settings.email || ''}
                onChange={e => updateSetting('email', e.target.value)}
                placeholder="contact@entreprise.tn"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              />
            </label>

            <label className="block">
              <span className="text-[11px] font-bold text-on-surface-variant uppercase">Régime TVA</span>
              <input
                value={settings.vat_regime || ''}
                onChange={e => updateSetting('vat_regime', e.target.value)}
                placeholder="Réel, forfaitaire, exportateur…"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              />
            </label>

            <label className="block">
              <span className="text-[11px] font-bold text-on-surface-variant uppercase">Début d’exercice</span>
              <select
                value={settings.fiscal_year_start_month || '1'}
                onChange={e => updateSetting('fiscal_year_start_month', e.target.value)}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              >
                {Array.from({ length: 12 }, (_, index) => (
                  <option key={index + 1} value={String(index + 1)}>
                    {new Date(2026, index, 1).toLocaleDateString('fr-FR', { month: 'long' })}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] font-bold text-on-surface-variant uppercase">Profil de vente par défaut</span>
              <select
                value={settings.default_sale_tax_profile_id || ''}
                onChange={e => updateSetting('default_sale_tax_profile_id', e.target.value)}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              >
                <option value="">Aucun (repli 19% historique)</option>
                {saleProfiles.map(profile => (
                  <option key={profile.id} value={profile.id}>
                    {profile.label} ({profile.code})
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] font-bold text-on-surface-variant uppercase">Profil d’achat par défaut</span>
              <select
                value={settings.default_purchase_tax_profile_id || ''}
                onChange={e => updateSetting('default_purchase_tax_profile_id', e.target.value)}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              >
                <option value="">Aucun</option>
                {purchaseProfiles.map(profile => (
                  <option key={profile.id} value={profile.id}>
                    {profile.label} ({profile.code})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-on-surface">
            <input
              type="checkbox"
              checked={settings.tax_residence !== '0'}
              onChange={e => updateSetting('tax_residence', e.target.checked ? '1' : '0')}
              className="w-4 h-4 rounded border-surface-container-highest accent-primary"
            />
            Établissement résident en Tunisie
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-primary text-on-primary text-xs font-bold disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {savingProfile ? 'Enregistrement…' : 'Enregistrer le profil fiscal'}
            </button>
          </div>
        </form>
      </div>

      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-black text-on-surface uppercase tracking-wide">Composants de taxe</h2>
            <p className="text-[11px] text-on-surface-variant mt-1">
              TVA, FODEC, droit de consommation, timbre, retenues. Les taux sont des données, jamais des constantes.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateComponent}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-xl bg-primary text-on-primary text-xs font-bold"
          >
            <Plus className="w-4 h-4" />
            Nouveau composant
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase text-on-surface-variant border-b border-surface-container-highest/60">
              <tr>
                <th className="py-2 pr-3">Code</th>
                <th className="py-2 pr-3">Libellé</th>
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Valeur</th>
                <th className="py-2 pr-3">Portée</th>
                <th className="py-2 pr-3">Statut</th>
                <th className="py-2 pr-3">Actif</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {components.map(component => (
                <tr key={component.id} className="border-b border-surface-container-highest/30">
                  <td className="py-2.5 pr-3 font-mono font-bold text-on-surface">{component.code}</td>
                  <td className="py-2.5 pr-3 text-on-surface">{component.label}</td>
                  <td className="py-2.5 pr-3 text-on-surface-variant">{KIND_LABELS[component.kind]}</td>
                  <td className="py-2.5 pr-3 font-mono text-on-surface">
                    {component.calc_type === 'PERCENT'
                      ? `${component.rate}%`
                      : formatMoney(component.fixed_amount || 0)}
                  </td>
                  <td className="py-2.5 pr-3 text-on-surface-variant">{APPLIES_LABELS[component.applies_to]}</td>
                  <td className="py-2.5 pr-3">
                    {component.verification_status === 'VERIFIED' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-bold text-success">
                        <CheckCircle2 className="w-3 h-3" /> Vérifié
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[10px] font-bold text-warning">
                        <AlertTriangle className="w-3 h-3" /> À vérifier
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={component.active ? 'text-success' : 'text-on-surface-variant'}>
                      {component.active ? 'Oui' : 'Non'}
                    </span>
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openEditComponent(component)}
                      className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg hover:bg-surface-container-high text-on-surface-variant"
                      aria-label={`Modifier ${component.code}`}
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteComponent(component)}
                      className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg hover:bg-error-container/30 text-error"
                      aria-label={`Supprimer ${component.code}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
              {components.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-on-surface-variant">
                    Aucun composant de taxe.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-black text-on-surface uppercase tracking-wide">Profils fiscaux</h2>
            <p className="text-[11px] text-on-surface-variant mt-1">
              Un profil regroupe des composants ordonnés. Les articles sans profil utilisent le profil de vente par défaut.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateProfile}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-xl bg-primary text-on-primary text-xs font-bold"
          >
            <Plus className="w-4 h-4" />
            Nouveau profil
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase text-on-surface-variant border-b border-surface-container-highest/60">
              <tr>
                <th className="py-2 pr-3">Code</th>
                <th className="py-2 pr-3">Libellé</th>
                <th className="py-2 pr-3">Portée</th>
                <th className="py-2 pr-3">Composants</th>
                <th className="py-2 pr-3">Articles</th>
                <th className="py-2 pr-3">Défaut</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {profiles.map(profile => (
                <tr key={profile.id} className="border-b border-surface-container-highest/30">
                  <td className="py-2.5 pr-3 font-mono font-bold text-on-surface">{profile.code}</td>
                  <td className="py-2.5 pr-3 text-on-surface">{profile.label}</td>
                  <td className="py-2.5 pr-3 text-on-surface-variant">
                    {profile.applies_to === 'SALE' ? 'Ventes' : 'Achats'}
                  </td>
                  <td className="py-2.5 pr-3 text-on-surface-variant">
                    {profile.components.length > 0
                      ? profile.components.map(component => component.code).join(', ')
                      : '—'}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-on-surface">{profile.product_count || 0}</td>
                  <td className="py-2.5 pr-3">
                    {profile.is_default_sale || profile.is_default_purchase ? (
                      <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold text-primary">
                        Défaut
                      </span>
                    ) : (
                      <span className="text-on-surface-variant">—</span>
                    )}
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openEditProfile(profile)}
                      className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg hover:bg-surface-container-high text-on-surface-variant"
                      aria-label={`Modifier ${profile.code}`}
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteProfile(profile)}
                      className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg hover:bg-error-container/30 text-error"
                      aria-label={`Supprimer ${profile.code}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
              {profiles.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-on-surface-variant">
                    Aucun profil fiscal.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-black text-on-surface uppercase tracking-wide">Affectation des articles</h2>
            <p className="text-[11px] text-on-surface-variant mt-1">
              Laissez « Profil par défaut » pour suivre le profil global. Les profils d'achat s'appliquent aux réceptions.
            </p>
          </div>
          <label className="relative block w-full sm:w-72">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input
              value={productSearch}
              onChange={e => setProductSearch(e.target.value)}
              placeholder="Rechercher un article…"
              aria-label="Rechercher un article"
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
            />
          </label>
        </div>

        <div className="mt-4 overflow-x-auto max-h-[28rem] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-surface-container text-[10px] uppercase text-on-surface-variant border-b border-surface-container-highest/60">
              <tr>
                <th className="py-2 pr-3">Article</th>
                <th className="py-2 pr-3">Code-barres</th>
                <th className="py-2 pr-3">Profil vente actuel</th>
                <th className="py-2 pr-3">Profil vente</th>
                <th className="py-2">Profil achat</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map(product => (
                <tr key={product.id} className="border-b border-surface-container-highest/30">
                  <td className="py-2 pr-3 text-on-surface">
                    <span className="font-semibold">{product.product_name || product.name}</span>
                    {(product.variant_label || product.size_label) && (
                      <span className="text-on-surface-variant"> · {product.variant_label || product.size_label}</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 font-mono text-on-surface-variant">{product.barcode || '—'}</td>
                  <td className="py-2 pr-3 text-on-surface-variant">
                    {product.tax_profile_code || 'Défaut'}
                  </td>
                  <td className="py-2 pr-3">
                    <select
                      value={product.tax_profile_id || ''}
                      disabled={assigningProductId === product.id}
                      onChange={e => void handleAssignProduct(product.id, e.target.value)}
                      aria-label={`Profil fiscal de vente de ${product.name}`}
                      className="w-full min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60 disabled:opacity-50"
                    >
                      <option value="">Profil par défaut</option>
                      {saleProfiles.map(profile => (
                        <option key={profile.id} value={profile.id}>
                          {profile.label} ({profile.code})
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2">
                    <select
                      value={product.purchase_tax_profile_id || ''}
                      disabled={assigningProductId === product.id}
                      onChange={e => void handleAssignPurchaseProduct(product.id, e.target.value)}
                      aria-label={`Profil fiscal d'achat de ${product.name}`}
                      className="w-full min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60 disabled:opacity-50"
                    >
                      <option value="">Automatique (fournisseur / boutique)</option>
                      {purchaseProfiles.map(profile => (
                        <option key={profile.id} value={profile.id}>
                          {profile.label} ({profile.code})
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
              {filteredProducts.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-on-surface-variant">
                    Aucun article correspondant.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {componentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-md p-4">
          <div data-dialog="tax-component" className="bg-surface-container rounded-2xl shadow-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto border border-surface-container-highest/60 text-on-surface">
            <div className="flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60">
              <h2 className="text-base font-black">
                {editingComponentId ? 'Modifier la taxe' : 'Nouveau composant de taxe'}
              </h2>
              <button
                type="button"
                onClick={() => setComponentModalOpen(false)}
                aria-label="Fermer"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleComponentSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Code</span>
                  <input
                    value={componentForm.code}
                    onChange={e => setComponentForm({ ...componentForm, code: e.target.value.toUpperCase() })}
                    required
                    placeholder="TVA_19"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Libellé</span>
                  <input
                    value={componentForm.label}
                    onChange={e => setComponentForm({ ...componentForm, label: e.target.value })}
                    required
                    placeholder="TVA 19%"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Type</span>
                  <select
                    value={componentForm.kind}
                    onChange={e => setComponentForm({ ...componentForm, kind: e.target.value as TaxKind })}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  >
                    {Object.entries(KIND_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Calcul</span>
                  <select
                    value={componentForm.calc_type}
                    onChange={e => setComponentForm({
                      ...componentForm,
                      calc_type: e.target.value as TaxCalcType,
                      base: e.target.value === 'FIXED' ? 'DOCUMENT_NET' : componentForm.base
                    })}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  >
                    <option value="PERCENT">Pourcentage</option>
                    <option value="FIXED">Montant fixe</option>
                  </select>
                </label>
                {componentForm.calc_type === 'PERCENT' ? (
                  <label className="block">
                    <span className="text-[11px] font-bold text-on-surface-variant uppercase">Taux (%)</span>
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      max="100"
                      value={componentForm.rate}
                      onChange={e => setComponentForm({ ...componentForm, rate: e.target.value })}
                      required
                      className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                    />
                  </label>
                ) : (
                  <label className="block">
                    <span className="text-[11px] font-bold text-on-surface-variant uppercase">Montant (DT)</span>
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      value={componentForm.fixed_amount}
                      onChange={e => setComponentForm({ ...componentForm, fixed_amount: e.target.value })}
                      required
                      className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                    />
                  </label>
                )}
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Base</span>
                  <select
                    value={componentForm.base}
                    onChange={e => setComponentForm({ ...componentForm, base: e.target.value as TaxBase })}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  >
                    {Object.entries(BASE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Portée</span>
                  <select
                    value={componentForm.applies_to}
                    onChange={e => setComponentForm({ ...componentForm, applies_to: e.target.value as TaxAppliesTo })}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  >
                    {Object.entries(APPLIES_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Référence légale</span>
                  <input
                    value={componentForm.legal_reference}
                    onChange={e => setComponentForm({ ...componentForm, legal_reference: e.target.value })}
                    placeholder="Texte, note ou article"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Statut</span>
                  <select
                    value={componentForm.verification_status}
                    onChange={e => setComponentForm({
                      ...componentForm,
                      verification_status: e.target.value as 'DRAFT' | 'VERIFIED'
                    })}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  >
                    <option value="DRAFT">À vérifier (DRAFT)</option>
                    <option value="VERIFIED">Vérifié (VERIFIED)</option>
                  </select>
                </label>
                {componentForm.verification_status === 'VERIFIED' && (
                  <>
                    <label className="block">
                      <span className="text-[11px] font-bold text-on-surface-variant uppercase">Vérifié par</span>
                      <input
                        value={componentForm.verified_by}
                        onChange={e => setComponentForm({ ...componentForm, verified_by: e.target.value })}
                        required
                        placeholder="Nom / cabinet"
                        className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-bold text-on-surface-variant uppercase">Date de vérification</span>
                      <input
                        type="date"
                        value={componentForm.verified_at}
                        onChange={e => setComponentForm({ ...componentForm, verified_at: e.target.value })}
                        required
                        className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                      />
                    </label>
                  </>
                )}
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Début d’effet</span>
                  <input
                    type="date"
                    value={componentForm.effective_from}
                    onChange={e => setComponentForm({ ...componentForm, effective_from: e.target.value })}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Fin d’effet</span>
                  <input
                    type="date"
                    value={componentForm.effective_to}
                    onChange={e => setComponentForm({ ...componentForm, effective_to: e.target.value })}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 rounded-xl border border-surface-container-highest/60 p-3">
                  <input
                    type="checkbox"
                    checked={componentForm.price_includes}
                    onChange={e => setComponentForm({ ...componentForm, price_includes: e.target.checked })}
                    className="w-4 h-4 accent-primary"
                  />
                  Inclus dans le prix affiché
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-surface-container-highest/60 p-3">
                  <input
                    type="checkbox"
                    checked={componentForm.in_vat_base}
                    onChange={e => setComponentForm({ ...componentForm, in_vat_base: e.target.checked })}
                    className="w-4 h-4 accent-primary"
                  />
                  Entre dans la base TVA
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-surface-container-highest/60 p-3">
                  <input
                    type="checkbox"
                    checked={componentForm.recoverable}
                    onChange={e => setComponentForm({ ...componentForm, recoverable: e.target.checked })}
                    className="w-4 h-4 accent-primary"
                  />
                  Récupérable (achats)
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-surface-container-highest/60 p-3">
                  <input
                    type="checkbox"
                    checked={componentForm.active}
                    onChange={e => setComponentForm({ ...componentForm, active: e.target.checked })}
                    className="w-4 h-4 accent-primary"
                  />
                  Actif
                </label>
              </div>

              <p className="text-[11px] text-on-surface-variant rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3">
                Pour une vente TTC, la TVA doit être « incluse dans le prix » avec la base <strong>LINE_GROSS</strong>.
                Le FODEC de vente doit aussi être « inclus dans le prix » mais avec la base <strong>LINE_NET</strong> ;
                la TVA est alors calculée sur HT + FODEC.
              </p>

              <label className="block">
                <span className="text-[11px] font-bold text-on-surface-variant uppercase">Notes</span>
                <textarea
                  value={componentForm.notes}
                  onChange={e => setComponentForm({ ...componentForm, notes: e.target.value })}
                  rows={2}
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setComponentModalOpen(false)}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl border border-surface-container-highest/60 text-xs font-bold text-on-surface"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingComponent}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl bg-primary text-on-primary text-xs font-bold disabled:opacity-50"
                >
                  {savingComponent ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {profileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-md p-4">
          <div data-dialog="tax-profile" className="bg-surface-container rounded-2xl shadow-2xl max-w-xl w-full max-h-[92vh] overflow-y-auto border border-surface-container-highest/60 text-on-surface">
            <div className="flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60">
              <h2 className="text-base font-black">
                {editingProfileId ? 'Modifier le profil fiscal' : 'Nouveau profil fiscal'}
              </h2>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                aria-label="Fermer"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleProfileSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Code</span>
                  <input
                    value={profileForm.code}
                    onChange={e => setProfileForm({ ...profileForm, code: e.target.value.toUpperCase() })}
                    required
                    placeholder="SALE_STANDARD"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Libellé</span>
                  <input
                    value={profileForm.label}
                    onChange={e => setProfileForm({ ...profileForm, label: e.target.value })}
                    required
                    placeholder="Ventes standard"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-on-surface-variant uppercase">Portée</span>
                  <select
                    value={profileForm.applies_to}
                    onChange={e => setProfileForm({
                      ...profileForm,
                      applies_to: e.target.value as 'SALE' | 'PURCHASE'
                    })}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  >
                    <option value="SALE">Ventes</option>
                    <option value="PURCHASE">Achats</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 self-end min-h-[44px] text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={profileForm.active}
                    onChange={e => setProfileForm({ ...profileForm, active: e.target.checked })}
                    className="w-4 h-4 accent-primary"
                  />
                  Profil actif
                </label>
              </div>

              <div>
                <span className="text-[11px] font-bold text-on-surface-variant uppercase">Composants</span>
                <div className="mt-1 space-y-1.5 max-h-64 overflow-y-auto rounded-xl border border-surface-container-highest/60 p-2">
                  {availableComponents.map(component => (                    <label
                      key={component.id}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-surface-container-high text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={profileForm.component_ids.includes(component.id)}
                        onChange={() => toggleProfileComponent(component.id)}
                        className="w-4 h-4 accent-primary"
                      />
                      <span className="font-mono font-bold">{component.code}</span>
                      <span className="text-on-surface-variant">
                        {component.label} ·{' '}
                        {component.calc_type === 'PERCENT'
                          ? `${component.rate}%`
                          : formatMoney(component.fixed_amount || 0)}
                      </span>
                      {component.verification_status === 'DRAFT' && (
                        <span className="ml-auto text-[9px] font-bold text-warning">DRAFT</span>
                      )}
                    </label>
                  ))}
                  {availableComponents.length === 0 && (
                    <p className="px-2 py-3 text-center text-xs text-on-surface-variant">
                      Aucun composant compatible avec cette portée.
                    </p>
                  )}
                </div>
                {profileForm.applies_to === 'SALE' && (
                  <p className="mt-1.5 text-[10px] text-warning">
                    À la caisse, seuls les composants TVA sont actifs pour l’instant. Les taxes
                    additionnelles seront branchées après validation (B4).
                  </p>
                )}
              </div>

              <label className="block">
                <span className="text-[11px] font-bold text-on-surface-variant uppercase">Notes</span>
                <textarea
                  value={profileForm.notes}
                  onChange={e => setProfileForm({ ...profileForm, notes: e.target.value })}
                  rows={2}
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(false)}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl border border-surface-container-highest/60 text-xs font-bold text-on-surface"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingTaxProfile}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl bg-primary text-on-primary text-xs font-bold disabled:opacity-50"
                >
                  {savingTaxProfile ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
