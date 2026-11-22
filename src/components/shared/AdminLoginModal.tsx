import React, { useState } from 'react';
import { AlertCircle, KeyRound, RefreshCw, ShieldCheck, X } from 'lucide-react';
import {
  loginWithMasterPassword,
  type AdminSessionInfo
} from '../../services/adminSession.js';

interface AdminLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (session: AdminSessionInfo) => void;
}

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !password.trim()) return;

    setIsSubmitting(true);
    setError(null);
    try {
      const session = await loginWithMasterPassword(password);
      setPassword('');
      onSuccess(session);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Connexion administrateur impossible.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[250] flex items-center justify-center bg-surface-container-lowest/80 p-4 backdrop-blur-sm print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-login-title"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-surface-container-highest/60 bg-surface-container p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 id="admin-login-title" className="text-sm font-black text-on-surface">
                Connexion administrateur
              </h2>
              <p className="text-[11px] text-on-surface-variant mt-0.5">
                Mot de passe principal requis pour les paramètres, sauvegardes et la gestion des caissiers.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl border border-error/30 bg-error-container/20 text-error text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label
            htmlFor="admin-master-password"
            className="block text-xs font-bold text-on-surface-variant mb-1.5"
          >
            Mot de passe principal
          </label>
          <div className="relative">
            <KeyRound className="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="admin-master-password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              autoFocus
              autoComplete="current-password"
              placeholder="••••••••"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-sm font-semibold text-on-surface bg-surface-container-high"
            />
          </div>
          <p className="text-[10px] text-on-surface-variant/70 mt-1">
            Chaque action administrateur est enregistrée avec son auteur dans le journal d'audit.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-surface-container-highest/60 text-on-surface text-xs font-bold hover:bg-surface-container-high transition-colors cursor-pointer min-h-[44px]"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={isSubmitting || !password.trim()}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary text-xs font-bold transition-colors cursor-pointer min-h-[44px]"
          >
            {isSubmitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            <span>{isSubmitting ? 'Connexion...' : 'Se connecter'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
