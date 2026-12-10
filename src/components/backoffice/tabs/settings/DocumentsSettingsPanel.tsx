import React, { useEffect } from 'react';
import { FileText, AlertTriangle } from 'lucide-react';
import type { ShopInfo } from '../../../../services/shopInfo.js';
import { useShopSettingsForm } from '../../../../hooks/useShopSettingsForm.js';
import { SettingsSectionCard } from './SettingsSectionCard.js';

const selectDocuments = (info: ShopInfo) => ({
  receipt_legal_mentions: info.receipt_legal_mentions || '',
  invoice_legal_mentions: info.invoice_legal_mentions || '',
  delivery_note_legal_mentions: info.delivery_note_legal_mentions || '',
  gift_receipt_terms: info.gift_receipt_terms || '',
  gift_receipt_validity_days: info.gift_receipt_validity_days || '30',
  document_retention_years: info.document_retention_years || '',
  document_retention_note: info.document_retention_note || '',
  printer_width: info.printer_width === '80' ? '80' : '58'
});

type DocumentsForm = ReturnType<typeof selectDocuments>;

interface DocumentsSettingsPanelProps {
  onDirtyChange?: (dirty: boolean) => void;
}

export const DocumentsSettingsPanel: React.FC<DocumentsSettingsPanelProps> = ({ onDirtyChange }) => {
  const { form, update, isLoading, isSaving, status, isDirty, save, reload } =
    useShopSettingsForm<DocumentsForm>({
      selectShop: selectDocuments,
      successText: 'Mentions légales enregistrées.'
    });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void save(form);
  };

  return (
    <SettingsSectionCard
      icon={FileText}
      title="Documents & mentions légales"
      description="Texte libre imprimé sur les tickets, factures et bons de livraison."
      status={status}
      isLoading={isLoading}
      isSaving={isSaving}
      isDirty={isDirty}
      onReload={() => void reload()}
      onSubmit={handleSubmit}
    >
      <div className="p-3 rounded-xl border border-warning/30 bg-warning/10 text-warning text-xs flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          Les mentions obligatoires doivent être validées par le registre légal (E1/E2).
          Laissez vide tant qu’elles ne sont pas confirmées.
        </span>
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant mb-1">
          Ticket de caisse — mentions
        </label>
        <textarea
          rows={2}
          maxLength={500}
          value={form.receipt_legal_mentions}
          onChange={e => update('receipt_legal_mentions', e.target.value)}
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
          value={form.invoice_legal_mentions}
          onChange={e => update('invoice_legal_mentions', e.target.value)}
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
          value={form.delivery_note_legal_mentions}
          onChange={e => update('delivery_note_legal_mentions', e.target.value)}
          placeholder="Ex: réserves, signature, conditions de transport…"
          disabled={isLoading || isSaving}
          className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
        />
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant mb-1">
          Bon cadeau — conditions d’échange
        </label>
        <textarea
          rows={2}
          maxLength={500}
          value={form.gift_receipt_terms}
          onChange={e => update('gift_receipt_terms', e.target.value)}
          placeholder="Ex: Échange sous 7 jours sur présentation du bon, hors articles soldés…"
          disabled={isLoading || isSaving}
          className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
        />
        <p className="text-pos-badge text-on-surface-variant mt-1">
          Imprimé sur le bon cadeau (sans prix, ni TVA, ni mentions fiscales).
        </p>
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant mb-1">
          Bon cadeau — validité (jours)
        </label>
        <input
          type="number"
          min={1}
          max={365}
          step={1}
          aria-label="Validité du bon cadeau en jours"
          value={form.gift_receipt_validity_days}
          onChange={e => update('gift_receipt_validity_days', e.target.value)}
          disabled={isLoading || isSaving}
          className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
        />
        <p className="text-pos-badge text-on-surface-variant mt-1">
          Fenêtre d’échange comptée depuis la date de la vente (1 à 365 jours).
        </p>
      </div>

      <div>
        <label className="block text-xs font-bold text-on-surface-variant mb-1">
          Largeur du ticket thermique
        </label>
        <select
          aria-label="Largeur du ticket thermique"
          value={form.printer_width}
          onChange={e => update('printer_width', e.target.value)}
          disabled={isLoading || isSaving}
          className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
        >
          <option value="58">58 mm</option>
          <option value="80">80 mm</option>
        </select>
        <p className="text-pos-badge text-on-surface-variant mt-1">
          Le rapport Z et le ticket utilisent cette largeur ; le format A4 reste inchangé.
        </p>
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
            value={form.document_retention_years}
            onChange={e => update('document_retention_years', e.target.value)}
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
            value={form.document_retention_note}
            onChange={e => update('document_retention_note', e.target.value)}
            placeholder="Ex: durée à confirmer par l’expert-comptable"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-medium text-on-surface bg-surface-container-high disabled:opacity-50"
          />
        </div>
      </div>
    </SettingsSectionCard>
  );
};
