import React, { useState, useEffect } from 'react';
import { X, Truck, AlertCircle } from 'lucide-react';
import type { Supplier, TaxProfile } from '../../types/index.js';
import { TEJ_OPERATION_CODES } from '../../../shared/tejOperations.js';
import { parseTunisianMf } from '../../../shared/tunisianMf.js';
import { useBackButton } from '../../utils/backButton.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface CreateSupplierModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  supplierToEdit?: Supplier | null;
}

export const CreateSupplierModal: React.FC<CreateSupplierModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  supplierToEdit
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [matriculeFiscal, setMatriculeFiscal] = useState('');
  const [email, setEmail] = useState('');
  const [beneficiaryCategory, setBeneficiaryCategory] = useState<'PP' | 'PM' | ''>('');
  const [beneficiaryIdType, setBeneficiaryIdType] = useState<'MF' | 'CIN' | 'PASSPORT' | 'RESIDENCE' | 'OTHER'>('MF');
  const [beneficiaryResident, setBeneficiaryResident] = useState(true);
  const [beneficiaryCountry, setBeneficiaryCountry] = useState('TN');
  const [beneficiaryActivity, setBeneficiaryActivity] = useState('');
  const [beneficiaryPhone, setBeneficiaryPhone] = useState('');
  const [beneficiaryBirthDate, setBeneficiaryBirthDate] = useState('');
  const [defaultTejOperationCode, setDefaultTejOperationCode] = useState('');
  const [purchaseTaxProfileId, setPurchaseTaxProfileId] = useState('');
  const [purchaseTaxProfiles, setPurchaseTaxProfiles] = useState<TaxProfile[]>([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      if (supplierToEdit) {
        setName(supplierToEdit.name);
        setPhone(supplierToEdit.phone || '');
        setAddress(supplierToEdit.address || '');
        setMatriculeFiscal(supplierToEdit.matricule_fiscal || '');
        setEmail(supplierToEdit.email || '');
        setBeneficiaryCategory(supplierToEdit.beneficiary_category || '');
        setBeneficiaryIdType(supplierToEdit.beneficiary_id_type || 'MF');
        setBeneficiaryResident(supplierToEdit.beneficiary_resident !== 0);
        setBeneficiaryCountry(supplierToEdit.beneficiary_country || 'TN');
        setBeneficiaryActivity(supplierToEdit.beneficiary_activity || '');
        setBeneficiaryPhone(supplierToEdit.beneficiary_phone || '');
        setBeneficiaryBirthDate(supplierToEdit.beneficiary_birth_date || '');
        setDefaultTejOperationCode(supplierToEdit.default_tej_operation_code || '');
        setPurchaseTaxProfileId(supplierToEdit.default_purchase_tax_profile_id || '');
      } else {
        setName('');
        setPhone('');
        setAddress('');
        setMatriculeFiscal('');
        setEmail('');
        setBeneficiaryCategory('');
        setBeneficiaryIdType('MF');
        setBeneficiaryResident(true);
        setBeneficiaryCountry('TN');
        setBeneficiaryActivity('');
        setBeneficiaryPhone('');
        setBeneficiaryBirthDate('');
        setDefaultTejOperationCode('');
        setPurchaseTaxProfileId('');
      }

      let cancelled = false;
      fetch('/api/tax/profiles?applies_to=PURCHASE&active=1')
        .then(res => (res.ok ? res.json() : []))
        .then((data: TaxProfile[]) => {
          if (!cancelled) setPurchaseTaxProfiles(Array.isArray(data) ? data : []);
        })
        .catch(() => {
          if (!cancelled) setPurchaseTaxProfiles([]);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [isOpen, supplierToEdit]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const finalName = name.trim();
    if (!finalName) {
      setError('Le nom du fournisseur est requis');
      return;
    }

    setIsSubmitting(true);
    try {
      const url = supplierToEdit ? `/api/suppliers/${supplierToEdit.id}` : '/api/suppliers';
      const method = supplierToEdit ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: finalName,
          phone: phone.trim() || null,
          address: address.trim() || null,
          matricule_fiscal: matriculeFiscal.trim() || null,
          email: email.trim() || null,
          default_purchase_tax_profile_id: purchaseTaxProfileId || null,
          beneficiary_category: beneficiaryCategory || null,
          beneficiary_id_type: beneficiaryIdType,
          beneficiary_resident: beneficiaryResident ? 1 : 0,
          beneficiary_country: beneficiaryCountry.trim().toUpperCase() || null,
          beneficiary_activity: beneficiaryActivity.trim() || null,
          beneficiary_phone: beneficiaryPhone.trim() || null,
          beneficiary_birth_date: beneficiaryBirthDate || null,
          default_tej_operation_code: defaultTejOperationCode || null
        })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Échec de la ${supplierToEdit ? 'mise à jour' : 'création'} du fournisseur`);
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'enregistrement du fournisseur");
    } finally {
      setIsSubmitting(false);
    }
  };

  const mfInfo = parseTunisianMf(matriculeFiscal);

  const handleMfChange = (value: string) => {
    setMatriculeFiscal(value);
    const info = parseTunisianMf(value);
    if (info.category) setBeneficiaryCategory(info.category);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-xl max-w-2xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-low">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Truck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-on-surface">
                {supplierToEdit ? 'Modifier le Fournisseur' : 'Ajouter un Fournisseur'}
              </h3>
              <p className="text-pos-badge text-on-surface-variant">
                {supplierToEdit ? 'Mettre à jour les coordonnées du fournisseur' : "Enregistrer un distributeur chimique ou fournisseur d'emballage"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="p-5 space-y-3.5 text-xs flex-1 min-h-0 overflow-y-auto">
            {error && (
              <div className="p-3 bg-error/10 border border-error/20 text-error rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Raison sociale / Nom du fournisseur *</label>
              <input
                type="text"
                required
                placeholder="ex: Fournisseur, Ville..."
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-on-surface-variant mb-1">Matricule fiscal</label>
                <input
                  type="text"
                  placeholder="ex: 1168830/P/A/M/000"
                  value={matriculeFiscal}
                  onChange={e => handleMfChange(e.target.value)}
                  className="w-full font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
                />
                {mfInfo.category && (
                  <p className="mt-1 text-[10px] font-semibold text-success">
                    Catégorie {mfInfo.categoryCode} → {mfInfo.category}
                  </p>
                )}
                {mfInfo.isFull && !mfInfo.category && (
                  <p className="mt-1 text-[10px] font-semibold text-warning">
                    {mfInfo.categoryLabel || 'Catégorie PP/PM à confirmer.'}
                  </p>
                )}
                {!mfInfo.isFull && mfInfo.core && (
                  <p className="mt-1 text-[10px] text-on-surface-variant">
                    MF court : PP/PM non déterminable.
                  </p>
                )}
                {mfInfo.normalized && !mfInfo.isValid && mfInfo.issues.length > 0 && (
                  <p className="mt-1 text-[10px] text-error">{mfInfo.issues[0]}</p>
                )}
              </div>
              <div>
                <label className="block font-bold text-on-surface-variant mb-1">Email</label>
                <input
                  type="email"
                  placeholder="ex: contact@fournisseur.tn"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Numéro de téléphone</label>
              <input
                type="tel"
                placeholder="ex: +216 74 200 100"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              />
            </div>

            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Adresse / Localisation</label>
              <input
                type="text"
                placeholder="ex: Rue …, Ville"
                value={address}
                onChange={e => setAddress(e.target.value)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              />
            </div>

            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Profil fiscal d'achat par défaut</label>
              <select
                value={purchaseTaxProfileId}
                onChange={e => setPurchaseTaxProfileId(e.target.value)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              >
                <option value="">Aucun profil fournisseur (boutique / article)</option>
                {purchaseTaxProfiles.map(profile => (
                  <option key={profile.id} value={profile.id}>
                    {profile.label} ({profile.code})
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[10px] text-on-surface-variant">
                Utilisé par défaut lors d'une réception si l'article n'a pas son propre profil d'achat.
              </p>
            </div>

            <div className="rounded-xl border border-success/30 bg-success/5 p-3 space-y-3">
              <div>
                <h4 className="text-[11px] font-black uppercase tracking-wide text-success">Profil TEJ / Retenue à la source</h4>
                <p className="mt-1 text-[10px] text-on-surface-variant">
                  Ces valeurs préremplissent le certificat RS généré depuis une facture d'achat.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-on-surface-variant mb-1">Catégorie PP/PM</label>
                  <select
                    value={beneficiaryCategory}
                    onChange={e => setBeneficiaryCategory(e.target.value as 'PP' | 'PM' | '')}
                    className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none focus:border-primary"
                  >
                    <option value="">-- Choisir --</option>
                    <option value="PM">Personne morale (PM)</option>
                    <option value="PP">Personne physique (PP)</option>
                  </select>
                  {mfInfo.category && beneficiaryCategory && beneficiaryCategory !== mfInfo.category && (
                    <p className="mt-1 text-[10px] text-warning">
                      Le MF indique {mfInfo.category}, la fiche indique {beneficiaryCategory}.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block font-bold text-on-surface-variant mb-1">Code d'opération TEJ par défaut</label>
                  <select
                    value={defaultTejOperationCode}
                    onChange={e => setDefaultTejOperationCode(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none focus:border-primary"
                  >
                    <option value="">-- Aucun --</option>
                    {TEJ_OPERATION_CODES.map(operation => (
                      <option key={operation.code} value={operation.code}>
                        {operation.code} — {operation.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-on-surface-variant mb-1">Type d'identifiant</label>
                  <select
                    value={beneficiaryIdType}
                    onChange={e => setBeneficiaryIdType(e.target.value as any)}
                    className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none focus:border-primary"
                  >
                    <option value="MF">Matricule fiscal</option>
                    <option value="CIN">CIN</option>
                    <option value="PASSPORT">Passeport</option>
                    <option value="RESIDENCE">Carte de séjour</option>
                    <option value="OTHER">Autre identifiant fiscal</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-on-surface-variant mb-1">Téléphone TEJ</label>
                  <input
                    type="text"
                    value={beneficiaryPhone}
                    onChange={e => setBeneficiaryPhone(e.target.value)}
                    placeholder="ex: 36131955"
                    className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-on-surface-variant mb-1">Activité TEJ</label>
                <input
                  type="text"
                  value={beneficiaryActivity}
                  onChange={e => setBeneficiaryActivity(e.target.value)}
                  placeholder="ex: Vente MP Cosmétique & Détergent"
                  className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none focus:border-primary"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[11px] font-semibold text-on-surface-variant">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={beneficiaryResident} onChange={e => setBeneficiaryResident(e.target.checked)} />
                  Résident
                </label>
                <label className="flex items-center gap-2">
                  Pays
                  <input
                    type="text"
                    maxLength={3}
                    value={beneficiaryCountry}
                    onChange={e => setBeneficiaryCountry(e.target.value.toUpperCase())}
                    className="w-16 px-2 py-1 bg-surface-container-high border border-surface-container-highest/60 rounded-lg font-mono text-on-surface outline-none focus:border-primary"
                  />
                </label>
              </div>

              {beneficiaryIdType !== 'MF' && (
                <div>
                  <label className="block font-bold text-on-surface-variant mb-1">Date de naissance</label>
                  <input
                    type="date"
                    value={beneficiaryBirthDate}
                    onChange={e => setBeneficiaryBirthDate(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none focus:border-primary"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="shrink-0 flex gap-2.5 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-low">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-2.5 bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5"
            >
              <Truck className="w-4 h-4" />
              <span>{isSubmitting ? 'Enregistrement...' : (supplierToEdit ? 'Enregistrer' : 'Créer le Fournisseur')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
