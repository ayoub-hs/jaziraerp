import React, { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, UserRound, X } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { getCashierSession, loginWithCashierPin, type AdminSessionInfo } from '../../services/adminSession.js';

interface PosCashierModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSessionChanged: (session: AdminSessionInfo | null) => void;
}

interface CashierRow {
  id: string;
  name: string;
  role: 'ADMIN' | 'MANAGER' | 'CASHIER';
  has_pin: number;
}

export const PosCashierModal: React.FC<PosCashierModalProps> = ({ isOpen, onClose, onSessionChanged }) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [cashiers, setCashiers] = useState<CashierRow[]>([]);
  const [cashierId, setCashierId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = getCashierSession();

  useEffect(() => {
    if (!isOpen) return;
    setPin('');
    setError(null);
    fetch('/api/cashiers')
      .then(res => res.ok ? res.json() : [])
      .then(rows => {
        const list = Array.isArray(rows) ? rows : [];
        setCashiers(list);
        setCashierId(prev => prev || list[0]?.id || '');
      })
      .catch(() => setCashiers([]));
  }, [isOpen]);

  if (!isOpen) return null;

  const submit = async () => {
    if (!pin.trim()) {
      setError('Saisissez le PIN du caissier.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await loginWithCashierPin(pin.trim(), cashierId || undefined);
      onSessionChanged(session);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Connexion refusée.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pos-cashier-title" className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="pos-cashier-title" className="font-headline font-bold text-base flex items-center gap-2"><UserRound className="w-5 h-5 text-primary" /> Caissier</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"><X className="w-5 h-5" /></button>
        </div>
        {current && (
          <div className="rounded-xl bg-success/10 border border-success/30 px-3 py-2 text-xs">
            <p className="font-bold text-success flex items-center gap-1"><ShieldCheck className="w-4 h-4" /> Session active</p>
            <p className="text-on-surface">{current.name} <span className="text-on-surface-variant">({current.role})</span></p>
          </div>
        )}
        <label className="block space-y-1">
          <span className="text-xs font-bold text-on-surface-variant">Profil</span>
          <select aria-label="Caissier" value={cashierId} onChange={event => setCashierId(event.target.value)} className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60">
            {cashiers.map(row => <option key={row.id} value={row.id}>{row.name} ({row.role})</option>)}
            {cashiers.length === 0 && <option value="">Aucun caissier actif</option>}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-bold text-on-surface-variant">PIN</span>
          <input
            autoFocus
            aria-label="PIN caissier"
            value={pin}
            onChange={event => setPin(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') void submit(); }}
            type="password"
            inputMode="numeric"
            className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-lg"
          />
        </label>
        {error && <p role="alert" className="text-xs text-error font-bold">{error}</p>}
        <button type="button" onClick={() => void submit()} disabled={busy} className="w-full min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-black flex items-center justify-center gap-2 disabled:opacity-50">
          <KeyRound className="w-4 h-4" /> {busy ? 'Connexion…' : 'Ouvrir la session caissier'}
        </button>
        <p className="text-[10px] text-on-surface-variant">
          Le jeton appareil du caissier reste valide 90 jours et n’accorde aucun droit administrateur.
        </p>
      </div>
    </div>
  );
};
