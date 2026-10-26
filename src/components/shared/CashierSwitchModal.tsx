import React, { useState, useEffect } from 'react';
import { X, User, Check, AlertCircle, KeyRound, Lock } from 'lucide-react';
import type { Cashier } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface CashierSwitchModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentCashier: Cashier | null;
  onSelectCashier: (cashier: Cashier) => void;
}

export const CashierSwitchModal: React.FC<CashierSwitchModalProps> = ({
  isOpen,
  onClose,
  currentCashier,
  onSelectCashier
}) => {
  useModalScanPause(isOpen);
  useBackButton(() => {
    if (isOpen) {
      onClose();
      return true;
    }
    return false;
  }, isOpen);

  const [cashiers, setCashiers] = useState<Cashier[]>([]);
  const [selectedCashier, setSelectedCashier] = useState<Cashier | null>(currentCashier);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setPin('');
      setError(null);
      setSelectedCashier(currentCashier);
      fetch('/api/cashiers')
        .then(res => res.json())
        .then(data => {
          if (Array.isArray(data)) {
            const active = data.filter((c: Cashier) => c.active !== 0);
            setCashiers(active);
            if (!currentCashier && active.length > 0) {
              setSelectedCashier(active[0]);
            }
          }
        })
        .catch(() => {});
    }
  }, [isOpen, currentCashier]);

  if (!isOpen) return null;

  const handleKeyClick = (digit: string) => {
    if (pin.length < 6) {
      setPin(prev => prev + digit);
      setError(null);
    }
  };

  const handleClear = () => {
    setPin('');
    setError(null);
  };

  const handleBackspace = () => {
    setPin(prev => prev.slice(0, -1));
    setError(null);
  };

  const handleVerifyAndSwitch = async () => {
    if (!selectedCashier) {
      setError('Veuillez sélectionner un profil caissier.');
      return;
    }

    if (pin.length < 4) {
      setError('Veuillez saisir le code PIN à 4 chiffres.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/cashiers/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedCashier.id,
          pin: pin
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Code PIN invalide.');
      }

      onSelectCashier(data.cashier || selectedCashier);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Échec de vérification du code PIN.');
      setPin('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <User className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-bold">Changement Rapide de Caissier</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {/* Cashier profile selector */}
          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">
              Sélectionnez le caissier :
            </label>
            <div className="grid grid-cols-2 gap-2">
              {cashiers.map(c => {
                const isSelected = selectedCashier?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedCashier(c);
                      setPin('');
                      setError(null);
                    }}
                    className={`min-h-[48px] p-2.5 rounded-xl border text-left transition-all flex items-center justify-between ${
                      isSelected
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-bold shadow-xs'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="truncate">
                      <div className="text-xs font-bold truncate">{c.name}</div>
                      <div className="text-pos-badge text-slate-500 font-mono">{c.role}</div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                  </button>
                );
              })}
            </div>
            {cashiers.length === 0 && (
              <p className="text-xs text-slate-500 italic text-center py-2">
                Aucun profil de caissier enregistré dans les paramètres.
              </p>
            )}
          </div>

          {/* PIN display dots */}
          <div className="text-center py-1">
            <span className="text-xs font-bold text-slate-600 block mb-1">
              Code PIN (4 chiffres)
            </span>
            <div className="flex justify-center gap-3">
              {[0, 1, 2, 3].map(i => (
                <div
                  key={i}
                  className={`w-4 h-4 rounded-full border-2 transition-all ${
                    pin.length > i
                      ? 'bg-emerald-600 border-emerald-600 scale-110'
                      : 'border-slate-300 bg-slate-50'
                  }`}
                />
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-1.5 p-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Tactile Keypad (>= 48px per button) */}
          <div className="grid grid-cols-3 gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(digit => (
              <button
                key={digit}
                type="button"
                onClick={() => handleKeyClick(digit)}
                className="min-h-[50px] bg-slate-100 hover:bg-slate-200 active:bg-slate-300 rounded-xl text-lg font-bold text-slate-800 transition-colors shadow-xs"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleClear}
              className="min-h-[50px] bg-slate-200 hover:bg-slate-300 active:bg-slate-400 rounded-xl text-xs font-extrabold text-slate-700 transition-colors"
            >
              C
            </button>
            <button
              type="button"
              onClick={() => handleKeyClick('0')}
              className="min-h-[50px] bg-slate-100 hover:bg-slate-200 active:bg-slate-300 rounded-xl text-lg font-bold text-slate-800 transition-colors shadow-xs"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              className="min-h-[50px] bg-slate-200 hover:bg-slate-300 active:bg-slate-400 rounded-xl text-xs font-extrabold text-slate-700 transition-colors"
            >
              ⌫
            </button>
          </div>

          <button
            type="button"
            disabled={loading || pin.length < 4 || !selectedCashier}
            onClick={handleVerifyAndSwitch}
            className="w-full min-h-[50px] bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl transition-all shadow-md flex items-center justify-center gap-2 text-sm"
          >
            <KeyRound className="w-4 h-4" />
            <span>{loading ? 'Vérification...' : 'Valider et basculer'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
