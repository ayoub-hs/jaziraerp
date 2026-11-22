import React, { useState, useEffect } from 'react';
import { X, User, Check, AlertCircle, KeyRound, Lock } from 'lucide-react';
import type { Cashier } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { loginWithCashierPin } from '../../services/adminSession.js';

interface CashierSwitchModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentCashier: Cashier | null;
  onSelectCashier: (cashier: Cashier) => void;
  /** When false the modal is a mandatory cashier identity gate. */
  dismissible?: boolean;
}

export const CashierSwitchModal: React.FC<CashierSwitchModalProps> = ({
  isOpen,
  onClose,
  currentCashier,
  onSelectCashier,
  dismissible = true
}) => {
  useModalScanPause(isOpen);
  useBackButton(() => {
    if (isOpen && dismissible) {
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
  const [isSetupMode, setIsSetupMode] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setPin('');
      setError(null);
      setSelectedCashier(currentCashier);
      setIsSetupMode(Boolean(currentCashier && (currentCashier.has_pin === 0 || currentCashier.has_pin === false)));
      fetch('/api/cashiers')
        .then(res => res.json().catch(() => []))
        .then(data => {
          if (Array.isArray(data)) {
            const active = data.filter((c: Cashier) => c.active !== 0);
            setCashiers(active);
            if (!currentCashier && active.length > 0) {
              setSelectedCashier(active[0]);
              setIsSetupMode(active[0].has_pin === 0 || active[0].has_pin === false);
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
      // 1. If in PIN setup mode, create/set the PIN first
      if (isSetupMode) {
        const res = await fetch('/api/cashiers/set-pin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cashier_id: selectedCashier.id,
            id: selectedCashier.id,
            pin: pin
          })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Impossible de configurer le code PIN.');
        }

        const session = await loginWithCashierPin(pin, selectedCashier.id);
        onSelectCashier({
          ...(data.cashier || selectedCashier),
          name: session.name,
          role: session.role,
          has_pin: 1
        });
        onClose();
        return;
      }

      // 2. Normal PIN verification creates the device bearer session so the
      // sale/refund actor is server-authoritative.
      if (selectedCashier.has_pin === 0 || selectedCashier.has_pin === false) {
        setIsSetupMode(true);
        setError("Ce caissier n'a pas encore de code PIN. Veuillez définir un code PIN à 4 chiffres.");
        setPin('');
        return;
      }

      const session = await loginWithCashierPin(pin, selectedCashier.id);
      onSelectCashier({
        ...selectedCashier,
        name: session.name,
        role: session.role,
        has_pin: 1
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Échec de vérification du code PIN.');
      setPin('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
      <div className="bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden border border-surface-container-highest/60 text-on-surface">
        {/* Header */}
        <div className="bg-surface-container-low text-on-surface px-5 py-4 flex items-center justify-between border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-[0_0_12px_rgba(78,222,163,0.15)]">
              <User className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-headline font-bold text-on-surface">
                {dismissible ? 'Changement de Caissier' : 'Identification du caissier'}
              </h2>
              <p className="text-[11px] text-on-surface-variant">
                {dismissible
                  ? 'Basculer rapidement de profil de caisse'
                  : 'Saisissez votre code PIN pour ouvrir la caisse'}
              </p>
            </div>
          </div>
          {dismissible && (
            <button
              onClick={onClose}
              aria-label="Fermer"
              className="text-on-surface hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {/* Cashier profile selector */}
          <div>
            <label className="text-xs font-bold text-on-surface-variant block mb-1.5">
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
                      setIsSetupMode(c.has_pin === 0 || c.has_pin === false);
                    }}
                    className={`min-h-[48px] p-2.5 rounded-xl border text-left transition-all flex items-center justify-between ${
                      isSelected
                        ? 'bg-primary/15 border-primary/40 text-on-surface font-bold shadow-xs'
                        : 'bg-surface-container-low border-surface-container-highest/40 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
                    }`}
                  >
                    <div className="truncate">
                      <div className="text-xs font-bold truncate">{c.name}</div>
                      <div className="text-pos-badge text-on-surface-variant/70 font-mono">
                        {c.role} {c.has_pin === 0 || c.has_pin === false ? '• Sans PIN' : ''}
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>
            {cashiers.length === 0 && (
              <p className="text-xs text-on-surface-variant italic text-center py-2">
                Aucun profil de caissier enregistré dans les paramètres.
              </p>
            )}
          </div>

          {/* PIN display dots */}
          <div className="text-center py-1">
            <span className="text-xs font-bold text-on-surface-variant block mb-1">
              {isSetupMode ? 'Définir un nouveau code PIN (4 chiffres)' : 'Code PIN (4 chiffres)'}
            </span>
            {isSetupMode && (
              <span className="inline-block px-2 py-0.5 mb-1.5 text-[10px] font-bold rounded-md bg-warning/20 text-warning border border-warning/30">
                Profil sans code PIN — Initialisation requise
              </span>
            )}
            <div className="flex justify-center gap-3">
              {[0, 1, 2, 3].map(i => (
                <div
                  key={i}
                  className={`w-4 h-4 rounded-full border-2 transition-all ${
                    pin.length > i
                      ? 'bg-primary border-primary scale-110 shadow-[0_0_8px_rgba(78,222,163,0.4)]'
                      : 'border-surface-container-highest bg-surface-container-lowest'
                  }`}
                />
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-1.5 p-2 bg-error-container/20 border border-error/30 text-error rounded-xl text-xs font-semibold">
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
                className="min-h-[50px] bg-surface-container-high hover:bg-surface-container-highest active:bg-surface-container-low rounded-xl text-lg font-bold text-on-surface transition-colors shadow-xs border border-surface-container-highest/40"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleClear}
              className="min-h-[50px] bg-surface-container-low hover:bg-surface-container-high active:bg-surface-container-lowest rounded-xl text-xs font-extrabold text-on-surface-variant transition-colors border border-surface-container-highest/40"
            >
              C
            </button>
            <button
              type="button"
              onClick={() => handleKeyClick('0')}
              className="min-h-[50px] bg-surface-container-high hover:bg-surface-container-highest active:bg-surface-container-low rounded-xl text-lg font-bold text-on-surface transition-colors shadow-xs border border-surface-container-highest/40"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              className="min-h-[50px] bg-surface-container-low hover:bg-surface-container-high active:bg-surface-container-lowest rounded-xl text-xs font-extrabold text-on-surface-variant transition-colors border border-surface-container-highest/40"
            >
              ⌫
            </button>
          </div>

          <button
            type="button"
            disabled={loading || pin.length < 4 || !selectedCashier}
            onClick={handleVerifyAndSwitch}
            className="w-full min-h-[50px] bg-primary hover:opacity-90 disabled:bg-surface-container-high disabled:text-on-surface-variant/40 text-on-primary font-headline font-bold rounded-xl transition-all shadow-md flex items-center justify-center gap-2 text-sm"
          >
            <KeyRound className="w-4 h-4" />
            <span>
              {loading
                ? (isSetupMode ? 'Configuration...' : 'Vérification...')
                : (isSetupMode ? 'Créer le code PIN et basculer' : 'Valider et basculer')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
