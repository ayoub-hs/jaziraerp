import React, { useState, useEffect } from 'react';
import { X, Truck, AlertCircle } from 'lucide-react';
import type { Supplier } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';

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
      } else {
        setName('');
        setPhone('');
        setAddress('');
      }
    }
  }, [isOpen, supplierToEdit]);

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
          address: address.trim() || null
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

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-surface-container rounded-2xl shadow-xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60">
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
              <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Raison sociale / Nom du fournisseur *</label>
              <input
                type="text"
                required
                placeholder="ex: Chimique Tunisie, PlastPack Sfax..."
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              />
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
                placeholder="ex: Route de Gabès Km 3, Sfax"
                value={address}
                onChange={e => setAddress(e.target.value)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              />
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
              className="flex-1 py-2.5 bg-primary hover:bg-primary-hover disabled:opacity-50 text-slate-950 font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5"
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
