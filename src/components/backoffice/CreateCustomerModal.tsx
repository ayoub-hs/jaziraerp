import React, { useState, useEffect } from 'react';
import { X, Users, AlertCircle } from 'lucide-react';
import type { Customer } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useModuleSurface } from '../../hooks/useModuleSurface.js';
import { parseTunisianMf } from '../../../shared/tunisianMf.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface CreateCustomerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  customerToEdit?: Customer | null;
}

export const CreateCustomerModal: React.FC<CreateCustomerModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  customerToEdit
}) => {
  useModalScanPause(isOpen);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('TN');
  const [publicEntity, setPublicEntity] = useState(false);
  const [matriculeFiscal, setMatriculeFiscal] = useState('');
  const [type, setType] = useState<'RETAIL' | 'WHOLESALE' | 'RESELLER'>('RETAIL');
  const [resellerDiscountPercent, setResellerDiscountPercent] = useState('0');
  const [walletBalance, setWalletBalance] = useState('0.000');
  const [creditLimit, setCreditLimit] = useState('');
  const { active: resellerEnabled } = useModuleSurface('reseller.customer-enrollment');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      if (customerToEdit) {
        setName(customerToEdit.name);
        setPhone(customerToEdit.phone || '');
        setAddress(customerToEdit.address || '');
        setCity(customerToEdit.city || '');
        setPostalCode(customerToEdit.postal_code || '');
        setCountry(customerToEdit.country || 'TN');
        setPublicEntity(Number(customerToEdit.public_entity) === 1);
        setMatriculeFiscal(customerToEdit.matricule_fiscal || '');
        setType(customerToEdit.type || 'RETAIL');
        setResellerDiscountPercent(String(customerToEdit.reseller_discount_percent || 0));
        setWalletBalance(String(customerToEdit.wallet_balance || '0.000'));
        setCreditLimit(
          customerToEdit.credit_limit !== null && customerToEdit.credit_limit !== undefined
            ? String(customerToEdit.credit_limit)
            : ''
        );
      } else {
        setName('');
        setPhone('');
        setAddress('');
        setCity('');
        setPostalCode('');
        setCountry('TN');
        setPublicEntity(false);
        setMatriculeFiscal('');
        setType('RETAIL');
        setResellerDiscountPercent('0');
        setWalletBalance('0.000');
        setCreditLimit('');
      }
    }
  }, [isOpen, customerToEdit]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const finalName = name.trim();
    if (!finalName) {
      setError('Le nom du client est requis');
      return;
    }

    const trimmedLimit = creditLimit.trim();
    let parsedCreditLimit: number | null = null;
    if (trimmedLimit !== '') {
      const parsed = parseFloat(trimmedLimit);
      if (isNaN(parsed) || parsed < 0) {
        setError('Le plafond de crédit doit être un nombre positif ou nul');
        return;
      }
      parsedCreditLimit = parsed;
    }

    setIsSubmitting(true);
    try {
      const url = customerToEdit ? `/api/customers/${customerToEdit.id}` : '/api/customers';
      const method = customerToEdit ? 'PUT' : 'POST';

      const payload = customerToEdit
        ? {
            name: finalName,
            phone: phone.trim() || null,
            address: address.trim() || null,
            city: city.trim() || null,
            postal_code: postalCode.trim() || null,
            country: country.trim().toUpperCase() || 'TN',
            public_entity: publicEntity ? 1 : 0,
            matricule_fiscal: matriculeFiscal.trim() || null,
            type,
            reseller_discount_percent: type === 'RESELLER' ? parseFloat(resellerDiscountPercent) || 0 : 0,
            credit_limit: parsedCreditLimit
          }
        : {
            name: finalName,
            phone: phone.trim() || null,
            address: address.trim() || null,
            city: city.trim() || null,
            postal_code: postalCode.trim() || null,
            country: country.trim().toUpperCase() || 'TN',
            public_entity: publicEntity ? 1 : 0,
            matricule_fiscal: matriculeFiscal.trim() || null,
            type,
            reseller_discount_percent: type === 'RESELLER' ? parseFloat(resellerDiscountPercent) || 0 : 0,
            wallet_balance: parseFloat(walletBalance) || 0,
            credit_limit: parsedCreditLimit
          };

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Échec de ${customerToEdit ? 'la mise à jour' : 'la création'} du client`);
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'enregistrement du client");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-customer-title"
        className="bg-surface-container rounded-2xl shadow-2xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-high/50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/20 text-primary flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h3 id="create-customer-title" className="text-sm font-black text-on-surface">
                {customerToEdit ? 'Modifier la Fiche Client' : 'Ajouter un Client'}
              </h3>
              <p className="text-pos-badge text-on-surface-variant">
                {customerToEdit ? 'Mettre à jour les informations et la grille tarifaire' : 'Créer un profil client détail, gros ou revendeur'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="p-5 space-y-3.5 text-xs flex-1 min-h-0 overflow-y-auto">
          {error && (
            <div className="p-3 bg-error-container/40 border border-error/40 text-error rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">Nom Complet du Client *</label>
            <input
              type="text"
              required
              placeholder="ex. Société Al Baraka, Ahmed Trabelsi..."
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full font-semibold px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Numéro de Téléphone</label>
              <input
                type="tel"
                placeholder="ex. +216 98 123 456"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]"
              />
            </div>

            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Tarification *</label>
              <select
                value={type}
                onChange={e => setType(e.target.value as any)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]"
              >
                <option value="RETAIL">Détail (Prix standard)</option>
                <option value="WHOLESALE">Gros (Prix grossiste)</option>
                {(resellerEnabled || type === 'RESELLER') && (
                  <option value="RESELLER">Revendeur (Remise %)</option>
                )}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">Adresse de Livraison</label>
            <input
              type="text"
              placeholder="ex: Rue …, Ville"
              value={address}
              onChange={e => setAddress(e.target.value)}
              className="w-full font-semibold px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Ville</label>
              <input type="text" value={city} onChange={e => setCity(e.target.value)} placeholder="Tunis" className="w-full font-semibold px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]" />
            </div>
            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Code postal</label>
              <input type="text" inputMode="numeric" maxLength={4} value={postalCode} onChange={e => setPostalCode(e.target.value.replace(/\D/g, ''))} placeholder="1000" className="w-full font-semibold px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Pays</label>
              <input type="text" maxLength={3} value={country} onChange={e => setCountry(e.target.value.toUpperCase())} placeholder="TN" className="w-full font-semibold px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]" />
            </div>
            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Matricule fiscal</label>
              <input type="text" value={matriculeFiscal} onChange={e => setMatriculeFiscal(e.target.value)} placeholder="0000000/A/M/000" className="w-full font-mono font-semibold px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]" />
              {matriculeFiscal.trim() && !parseTunisianMf(matriculeFiscal).isValid && (
                <p className="text-pos-badge text-warning mt-1">{parseTunisianMf(matriculeFiscal).issues.join(' ')}</p>
              )}
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-on-surface">
            <input type="checkbox" checked={publicEntity} onChange={e => setPublicEntity(e.target.checked)} className="w-4 h-4 rounded border-surface-container-highest text-primary" />
            Client public (État, commune, établissement public)
          </label>

          <div className={!customerToEdit ? "grid grid-cols-2 gap-3" : ""}>
            {type === 'RESELLER' ? (
              <div>
                <label className="block font-bold text-on-surface-variant mb-1">Remise Revendeur %</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={resellerDiscountPercent}
                  onChange={e => setResellerDiscountPercent(e.target.value)}
                  className="w-full font-bold font-mono px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]"
                />
              </div>
            ) : resellerEnabled ? (
              <div>
                <label className="block font-bold text-on-surface-variant/60 mb-1">Remise Revendeur %</label>
                <input
                  type="text"
                  disabled
                  value={type === 'WHOLESALE' ? 'N/A (Prix de gros appliqué)' : 'N/A (Prix détail)'}
                  className="w-full font-semibold text-on-surface-variant/50 px-3 py-2 border border-surface-container-highest/30 rounded-xl bg-surface-container-highest/20 cursor-not-allowed min-h-[44px]"
                />
              </div>
            ) : null}

            {!customerToEdit && (
              <div>
                <label className="block font-bold text-on-surface-variant mb-1">Solde Initial Acompte (DT)</label>
                <input
                  type="number"
                  min="0"
                  step="0.001"
                  value={walletBalance}
                  onChange={e => setWalletBalance(e.target.value)}
                  className="w-full font-bold font-mono px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]"
                />
              </div>
            )}
          </div>

          <div>
            <label htmlFor="customer-credit-limit" className="block font-bold text-on-surface-variant mb-1">
              Plafond de Crédit (DT)
            </label>
            <input
              id="customer-credit-limit"
              type="number"
              min="0"
              step="0.001"
              placeholder="ex. 500.000 (vide = aucun plafond)"
              value={creditLimit}
              onChange={e => setCreditLimit(e.target.value)}
              className="w-full font-bold font-mono px-3 py-2 bg-surface-container-high text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none min-h-[44px]"
            />
            <p className="text-pos-badge text-on-surface-variant mt-1">
              Laisser vide si aucun plafond de crédit n'est imposé.
            </p>
          </div>
          </div>

          {/* Footer */}
          <div className="shrink-0 flex gap-2.5 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-high/50">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl transition-colors cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 min-h-[44px] py-2.5 bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Users className="w-4 h-4" />
              <span>{isSubmitting ? 'Enregistrement...' : (customerToEdit ? 'Enregistrer' : 'Créer le client')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
