import React, { useState, useEffect } from 'react';
import { X, ArrowUpRight, ArrowDownLeft, AlertCircle, Package } from 'lucide-react';
import type { Customer, ContainerType } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { syncManager } from '../../services/syncManager.js';
import { isFetchNetworkError } from '../../utils/networkError.js';
import { NumericInput } from '../shared/NumericInput.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface ContainerTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  customers: Customer[];
  containerTypes: ContainerType[];
  initialAction?: 'GIVE' | 'RETURN';
  initialCustomerId?: string | null;
  initialContainerTypeId?: string | null;
}

export const ContainerTransactionModal: React.FC<ContainerTransactionModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  customers,
  containerTypes,
  initialAction = 'GIVE',
  initialCustomerId = null,
  initialContainerTypeId = null
}) => {
  useModalScanPause(isOpen);

  const [action, setAction] = useState<'GIVE' | 'RETURN'>(initialAction);
  const [customerId, setCustomerId] = useState<string>(initialCustomerId || '');
  const [containerTypeId, setContainerTypeId] = useState<string>(initialContainerTypeId || '');
  const [quantity, setQuantity] = useState<number>(1);
  const [notes, setNotes] = useState<string>('');
  const [correction, setCorrection] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { keyFor: containerKeyFor, clear: clearContainerKey } = useRequestKey();
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  // Sync state when opened with initial props
  useEffect(() => {
    if (isOpen) {
      setAction(initialAction);
      setCustomerId(initialCustomerId || (customers[0]?.id || ''));
      setContainerTypeId(initialContainerTypeId || (containerTypes[0]?.id || ''));
      setQuantity(1);
      setNotes('');
      setError(null);
    }
  }, [isOpen, initialAction, initialCustomerId, initialContainerTypeId, customers, containerTypes]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const selectedContainer = containerTypes.find(c => c.id === containerTypeId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId) {
      setError('Veuillez sélectionner un client.');
      return;
    }
    if (!containerTypeId) {
      setError('Veuillez sélectionner un type de contenant.');
      return;
    }
    if (!quantity || quantity <= 0) {
      setError('La quantité doit être un entier supérieur à zéro.');
      return;
    }

    if (action === 'RETURN' && correction && !notes.trim()) {
      setError('Un motif est requis pour une correction de contenant.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    const intQty = Math.floor(quantity);
    const payloadSignature = JSON.stringify({
      customerId,
      containerTypeId,
      action,
      intQty,
      correction: action === 'RETURN' ? correction : undefined,
      notes: notes.trim()
    });
    const requestKey = containerKeyFor(payloadSignature);

    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        throw new Error('OFFLINE_FALLBACK');
      }
      const res = await fetch('/api/containers/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: customerId,
          container_type_id: containerTypeId,
          action,
          quantity: intQty,
          correction: action === 'RETURN' ? correction : undefined,
          notes: notes.trim() || undefined,
          client_request_id: requestKey
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Échec de l’enregistrement de la transaction');
      }

      clearContainerKey();
      onSuccess();
      onClose();
    } catch (err: any) {
      if (isFetchNetworkError(err)) {
        try {
          await syncManager.queueOfflineAction('CONTAINER_TRANSACTION', {
            customer_id: customerId,
            container_type_id: containerTypeId,
            action,
            quantity: intQty,
            correction: action === 'RETURN' ? correction : undefined,
            notes: notes.trim() || undefined,
            date: new Date().toISOString()
          }, requestKey);
          onSuccess();
          onClose();
        } catch (queueErr: any) {
          setError(queueErr?.message || 'Erreur enregistrement contenant hors ligne');
        }
      } else {
        setError(err.message || 'Une erreur est survenue.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-2xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface">
        {/* Header */}
        <div className="bg-surface-container-low text-on-surface px-5 py-4 flex items-center justify-between shrink-0 border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-[0_0_12px_rgba(78,222,163,0.15)]">
              <Package className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-headline font-bold text-base text-on-surface">Consignes — Prêt / Restitution</h3>
              <p className="text-[11px] text-on-surface-variant">Enregistrer un mouvement de contenant consigné</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto">
          {error && (
            <div className="p-3 bg-error-container/20 border border-error/30 text-error rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Action Choice: GIVE vs RETURN */}
          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1.5 uppercase tracking-tight">
              Type d’opération *
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAction('GIVE')}
                className={`py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 border transition-all ${
                  action === 'GIVE'
                    ? 'bg-tertiary/20 text-tertiary border-tertiary/50 shadow-xs'
                    : 'bg-surface-container-low text-on-surface-variant border-surface-container-highest/40 hover:bg-surface-container-high'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>Prêt (Sortie client)</span>
              </button>
              <button
                type="button"
                onClick={() => setAction('RETURN')}
                className={`py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 border transition-all ${
                  action === 'RETURN'
                    ? 'bg-primary/20 text-primary border-primary/50 shadow-xs'
                    : 'bg-surface-container-low text-on-surface-variant border-surface-container-highest/40 hover:bg-surface-container-high'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>Retour (Entrée magasin)</span>
              </button>
            </div>
            <p className="text-[11px] text-on-surface-variant mt-1.5">
              {action === 'GIVE'
                ? 'Diminue le stock magasin et augmente la dette consigne du client.'
                : 'Augmente le stock magasin et diminue la dette consigne du client.'}
            </p>
          </div>

          {/* Customer Selection */}
          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Client concerné *
            </label>
            <select
              required
              value={customerId}
              onChange={e => setCustomerId(e.target.value)}
              className="w-full text-xs font-medium px-3 py-2 bg-surface-container-lowest border border-surface-container-highest rounded-xl text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
            >
              <option value="" className="bg-surface-container text-on-surface">Sélectionner un client...</option>
              {customers.map(c => (
                <option key={c.id} value={c.id} className="bg-surface-container text-on-surface">
                  {c.name} ({c.type}{c.phone ? ` • ${c.phone}` : ''})
                </option>
              ))}
            </select>
          </div>

          {/* Container Type Selection */}
          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Type de contenant *
            </label>
            <select
              required
              value={containerTypeId}
              onChange={e => setContainerTypeId(e.target.value)}
              className="w-full text-xs font-medium px-3 py-2 bg-surface-container-lowest border border-surface-container-highest rounded-xl text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
            >
              <option value="" className="bg-surface-container text-on-surface">Sélectionner un type de contenant...</option>
              {containerTypes.map(ct => (
                <option key={ct.id} value={ct.id} className="bg-surface-container text-on-surface">
                  {ct.name} {ct.capacity_liters ? `(${ct.capacity_liters}L)` : ''} — Stock magasin: {ct.stock_quantity}
                </option>
              ))}
            </select>
            {selectedContainer && (
              <div className="flex justify-between items-center mt-1 text-[11px] text-on-surface-variant">
                <span>Stock vide disponible: <strong className="text-on-surface font-mono">{selectedContainer.stock_quantity}</strong></span>
                <span>Total actuellement prêté: <strong className="text-tertiary font-mono">{selectedContainer.total_loaned_out || 0}</strong></span>
              </div>
            )}
          </div>

          {/* Quantity */}
          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Nombre de contenants *
            </label>
            <NumericInput
              min={1}
              emptyValue={1}
              step="1"
              required
              value={quantity}
              onValueChange={n => setQuantity(Math.floor(n))}
              className="w-full text-xs font-bold font-mono px-3 py-2 bg-surface-container-lowest border border-surface-container-highest rounded-xl text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
            />
          </div>

          {/* Notes / Memo */}
          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Remarque / Note (Facultatif)
            </label>
            <input
              type="text"
              placeholder="ex. Rendu propre avec bouchon, Échange direct..."
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full text-xs px-3 py-2 bg-surface-container-lowest border border-surface-container-highest rounded-xl text-on-surface placeholder:text-on-surface-variant/40 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
            />
          </div>

          {action === 'RETURN' && (
            <label className="flex items-center gap-2 text-xs font-semibold text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                checked={correction}
                onChange={e => setCorrection(e.target.checked)}
                className="w-4 h-4 accent-primary"
              />
              Correction (autoriser un retour supérieur au dû client)
            </label>
          )}

          </div>

          {/* Actions */}
          <div className="shrink-0 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-low flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-xl text-xs min-h-[44px] transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className={`px-5 py-2 font-bold rounded-xl text-xs min-h-[44px] shadow transition-all ${
                action === 'GIVE'
                  ? 'bg-tertiary text-on-tertiary hover:opacity-90 disabled:opacity-50'
                  : 'bg-primary text-on-primary hover:opacity-90 disabled:opacity-50'
              }`}
            >
              {isSubmitting
                ? 'Enregistrement...'
                : action === 'GIVE'
                ? 'Valider le prêt'
                : 'Valider le retour'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
