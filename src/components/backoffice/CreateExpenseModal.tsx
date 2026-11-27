import React, { useState, useEffect } from 'react';
import { X, Receipt, AlertCircle } from 'lucide-react';
import { useBackButton } from '../../utils/backButton.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface CreateExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  activeSessionId?: string | null;
}

const COMMON_EXPENSE_CATEGORIES = [
  'Loyer',
  'Électricité & Eau',
  'Carburant',
  'Transport & Livraison',
  'Fournitures Magasin & Bureau',
  'Maintenance & Réparation',
  'Salaires & Main-d’œuvre',
  'Frais Bancaires',
  'Autre Dépense'
];

export const CreateExpenseModal: React.FC<CreateExpenseModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  activeSessionId
}) => {
  const [category, setCategory] = useState(COMMON_EXPENSE_CATEGORIES[0]);
  const [customCategory, setCustomCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentSource, setPaymentSource] = useState<'REGISTER_CASH' | 'BANK_OTHER'>('REGISTER_CASH');
  const [description, setDescription] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Open register sessions for REGISTER_CASH (same pattern as RefundModal)
  const [openSessions, setOpenSessions] = useState<any[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/register/open-sessions')
      .then(res => (res.ok ? res.json() : []))
      .then((sessions: any[]) => {
        setOpenSessions(sessions || []);
        setSelectedSessionId(prev => {
          if (prev && sessions.some(s => s.id === prev)) return prev;
          if (activeSessionId && sessions.some(s => s.id === activeSessionId)) return activeSessionId;
          return sessions.length > 0 ? sessions[0].id : '';
        });
      })
      .catch(() => setOpenSessions([]));
  }, [isOpen, activeSessionId]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const expenseAmount = parseFloat(amount);
    if (isNaN(expenseAmount) || expenseAmount <= 0) {
      setError('Le montant de la dépense doit être supérieur à 0');
      return;
    }

    const finalCategory = category === 'Autre Dépense' && customCategory.trim()
      ? customCategory.trim()
      : category;

    const sessionId = paymentSource === 'REGISTER_CASH' ? selectedSessionId || null : null;
    if (paymentSource === 'REGISTER_CASH' && !sessionId) {
      setError('Aucune session de caisse ouverte. Ouvrez une caisse pour payer depuis le tiroir.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/accounting/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: finalCategory,
          amount: expenseAmount,
          payment_source: paymentSource,
          session_id: sessionId,
          description: description.trim() || null
        })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Échec de l'enregistrement de la dépense");
      }

      setAmount('');
      setDescription('');
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'enregistrement de la dépense");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-2xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-low">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-error/10 text-error flex items-center justify-center">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-on-surface">Enregistrer une Dépense</h3>
              <p className="text-pos-badge text-on-surface-variant">Saisir les charges courantes et frais d'exploitation</p>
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
            <label className="block font-bold text-on-surface-variant mb-1">Catégorie de Dépense *</label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
            >
              {COMMON_EXPENSE_CATEGORIES.map(cat => (
                <option key={cat} value={cat} className="bg-surface-container text-on-surface">{cat}</option>
              ))}
            </select>
          </div>

          {category === 'Autre Dépense' && (
            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Nom de la Catégorie Personnalisée *</label>
              <input
                type="text"
                required
                placeholder="Entrez la catégorie personnalisée"
                value={customCategory}
                onChange={e => setCustomCategory(e.target.value)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Montant (DT) *</label>
              <input
                type="number"
                step="0.001"
                min="0.001"
                required
                placeholder="0.000"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                className="w-full font-bold font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 rounded-xl focus:border-error focus:ring-1 focus:ring-rose-500/20 outline-none text-error text-sm placeholder:text-outline-variant/60"
              />
            </div>

            <div>
              <label className="block font-bold text-on-surface-variant mb-1">Source de Paiement *</label>
              <select
                value={paymentSource}
                onChange={e => setPaymentSource(e.target.value as any)}
                className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              >
                <option value="REGISTER_CASH" className="bg-surface-container text-on-surface">Caisse Magasin (Tiroir-caisse)</option>
                <option value="BANK_OTHER" className="bg-surface-container text-on-surface">Banque / Autre Compte</option>
              </select>
            </div>
          </div>

          {paymentSource === 'REGISTER_CASH' && (
            openSessions.length === 0 ? (
              <div className="p-2.5 bg-error/10 rounded-xl border border-error/20 text-error text-xs leading-relaxed flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-error" />
                <span>La caisse est fermée. Une session de caisse ouverte est obligatoire pour payer depuis le tiroir.</span>
              </div>
            ) : openSessions.length === 1 ? (
              <div className="p-2.5 bg-warning/10 rounded-xl border border-warning/20 text-warning text-xs leading-relaxed">
                <strong>Remarque :</strong> Le paiement par la caisse enregistrera automatiquement un mouvement de{' '}
                <span className="font-mono font-bold">SORTIE (CASH_OUT)</span> lié à la session{' '}
                <span className="font-mono font-bold">{openSessions[0].counter_name} ({openSessions[0].session_number})</span>.
              </div>
            ) : (
              <div>
                <label className="block font-bold text-on-surface-variant mb-1">Caisse débitée (session ouverte) *</label>
                <select
                  value={selectedSessionId}
                  onChange={e => setSelectedSessionId(e.target.value)}
                  className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
                >
                  {openSessions.map(s => (
                    <option key={s.id} value={s.id} className="bg-surface-container text-on-surface">
                      {s.counter_name} — Session {s.session_number}
                    </option>
                  ))}
                </select>
              </div>
            )
          )}

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">Description / Note (Facultatif)</label>
            <input
              type="text"
              placeholder="ex. Café atelier, Facture STEG mars, Bouteilles gaz..."
              value={description}
              onChange={e => setDescription(e.target.value)}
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
              className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5"
            >
              <Receipt className="w-4 h-4" />
              <span>{isSubmitting ? 'Enregistrement...' : 'Enregistrer la dépense'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
