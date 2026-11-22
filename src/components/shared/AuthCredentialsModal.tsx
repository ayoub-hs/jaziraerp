import React, { useEffect, useRef, useState } from 'react';
import { X, Shield, KeyRound, Lock, AlertCircle, CheckCircle, RefreshCw } from 'lucide-react';
import { authService } from '../../services/authService.js';
import { adoptSetupSession } from '../../services/adminSession.js';
import { useBackButton } from '../../utils/backButton.js';
import { DEFAULT_SHOP_NAME } from '../../../shared/branding.js';
import { getShopInfo } from '../../services/shopInfo.js';

interface AuthCredentialsModalProps {
  isOpen: boolean;
  mode: 'SETUP' | 'CHANGE';
  onClose: () => void;
  onSuccess?: () => void;
  /** First-run setup must not be dismissed without credentials. */
  dismissible?: boolean;
}

export const AuthCredentialsModal: React.FC<AuthCredentialsModalProps> = ({
  isOpen,
  mode,
  onClose,
  onSuccess,
  dismissible = true
}) => {
  // Setup fields. Start from the configured install name so enabling security
  // never silently overwrites it with the neutral fallback.
  const [shopName, setShopName] = useState(() => getShopInfo().shop_name || DEFAULT_SHOP_NAME);
  const [setupPin, setSetupPin] = useState('');
  const [confirmSetupPin, setConfirmSetupPin] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [confirmSetupPassword, setConfirmSetupPassword] = useState('');

  // Change fields
  const [changeType, setChangeType] = useState<'PIN' | 'PASSWORD'>('PIN');
  const [currentSecret, setCurrentSecret] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen && mode === 'SETUP') {
      setShopName(getShopInfo().shop_name || DEFAULT_SHOP_NAME);
    }
  }, [isOpen, mode]);

  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const node = dialogRef.current;
    if (!node) return;

    const focusables = () => Array.from(
      node.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href]'
      )
    ).filter(el => el.offsetParent !== null || el === document.activeElement);

    const firstInput = node.querySelector<HTMLInputElement>('input:not([disabled])');
    (firstInput || focusables()[0] || node).focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!dismissible) return;
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [isOpen, onClose, dismissible]);

  if (!isOpen) return null;

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!/^\d{4}$/.test(setupPin.trim())) {
      setError('Le code PIN doit comporter exactement 4 chiffres');
      return;
    }
    if (setupPin !== confirmSetupPin) {
      setError('Les codes PIN ne correspondent pas');
      return;
    }
    if (setupPassword.trim().length < 4) {
      setError('Le mot de passe maître doit comporter au moins 4 caractères');
      return;
    }
    if (setupPassword !== confirmSetupPassword) {
      setError('Les mots de passe maître ne correspondent pas');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: setupPin.trim(),
          password: setupPassword.trim(),
          shop_name: shopName.trim()
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Échec de la configuration initiale de sécurité');
      }

      await authService.cacheCredentials(setupPin.trim(), setupPassword.trim());
      if (data?.token && data?.session) {
        adoptSetupSession(String(data.token), data.session);
      }
      setSuccess('Identifiants de sécurité configurés avec succès !');
      setTimeout(() => {
        onSuccess?.();
        onClose();
      }, 1200);
    } catch (err: any) {
      setError(err.message || 'Erreur lors de la configuration des identifiants');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentSecret.trim()) {
      setError('Code PIN ou mot de passe maître actuel requis');
      return;
    }

    const payload: any = { current_secret: currentSecret.trim() };

    if (changeType === 'PIN') {
      if (!/^\d{4}$/.test(newPin.trim())) {
        setError('Le nouveau code PIN doit comporter exactement 4 chiffres');
        return;
      }
      if (newPin !== confirmNewPin) {
        setError('Les nouveaux codes PIN ne correspondent pas');
        return;
      }
      payload.new_pin = newPin.trim();
    } else {
      if (newPassword.trim().length < 4) {
        setError('Le nouveau mot de passe maître doit comporter au moins 4 caractères');
        return;
      }
      if (newPassword !== confirmNewPassword) {
        setError('Les nouveaux mots de passe maître ne correspondent pas');
        return;
      }
      payload.new_password = newPassword.trim();
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/change', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Échec de la mise à jour des identifiants');
      }

      if (payload.new_pin) {
        await authService.cacheCredentials(payload.new_pin);
      }
      if (payload.new_password) {
        await authService.cacheCredentials('', payload.new_password);
      }

      setSuccess('Identifiants mis à jour avec succès !');
      setTimeout(() => {
        onSuccess?.();
        onClose();
      }, 1200);
    } catch (err: any) {
      setError(err.message || 'Erreur lors de la mise à jour des identifiants');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[260] flex items-center justify-center bg-surface-container-lowest/80 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-credentials-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="bg-surface-container rounded-xl shadow-2xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 animate-in fade-in zoom-in-95 duration-150 outline-none"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-low/50 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/15 text-primary flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h3 id="auth-credentials-title" className="text-sm font-black text-on-surface">
                {mode === 'SETUP' ? 'Configuration de Sécurité' : 'Paramètres de Sécurité'}
              </h3>
              <p className="text-xs text-on-surface-variant">
                {mode === 'SETUP'
                  ? 'Configurer le code PIN caisse (4 chiffres) et le mot de passe maître'
                  : 'Modifier votre code PIN caisse ou mot de passe maître'}
              </p>
            </div>
          </div>
          {dismissible && (
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto">
          {success ? (
            <div className="text-center py-6 space-y-3">
              <CheckCircle className="w-10 h-10 text-success mx-auto" />
              <h4 className="font-bold text-on-surface text-sm">{success}</h4>
            </div>
          ) : mode === 'SETUP' ? (
            <form onSubmit={handleSetupSubmit} className="space-y-4 text-xs">
              {error && (
                <div className="p-3 bg-error-container/20 border border-error/30 text-error rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label className="block font-bold text-on-surface mb-1">Nom de l'Entreprise / Boutique</label>
                <input
                  type="text"
                  required
                  value={shopName}
                  onChange={e => setShopName(e.target.value)}
                  className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-bold text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                />
              </div>

              <div className="p-3.5 bg-surface-container-low rounded-xl border border-surface-container-highest/60 space-y-3">
                <span className="font-black text-on-surface block uppercase tracking-wider text-pos-badge">
                  1. Code PIN Caisse (4 Chiffres)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-bold text-on-surface mb-1 text-xs">Code PIN (4 chiffres) *</label>
                    <input
                      type="password"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      required
                      placeholder="ex. 1234"
                      value={setupPin}
                      onChange={e => setSetupPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-mono text-center tracking-widest text-sm font-black text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-on-surface mb-1 text-xs">Confirmer le PIN *</label>
                    <input
                      type="password"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      required
                      placeholder="ex. 1234"
                      value={confirmSetupPin}
                      onChange={e => setConfirmSetupPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-mono text-center tracking-widest text-sm font-black text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3.5 bg-surface-container-low rounded-xl border border-surface-container-highest/60 space-y-3">
                <span className="font-black text-on-surface block uppercase tracking-wider text-pos-badge">
                  2. Mot de Passe Maître (Récupération & Admin)
                </span>
                <div className="space-y-2">
                  <div>
                    <label className="block font-bold text-on-surface mb-1 text-xs">Mot de passe maître *</label>
                    <input
                      type="password"
                      required
                      placeholder="Au moins 4 caractères"
                      value={setupPassword}
                      onChange={e => setSetupPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-bold text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-on-surface mb-1 text-xs">Confirmer le mot de passe maître *</label>
                    <input
                      type="password"
                      required
                      placeholder="Ressaisir le mot de passe maître"
                      value={confirmSetupPassword}
                      onChange={e => setConfirmSetupPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-bold text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                    />
                  </div>
                </div>
              </div>

              <div className="flex gap-2 pt-2 border-t border-surface-container-highest/60">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant font-bold rounded-xl"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5"
                >
                  {isSubmitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                  <span>Enregistrer les identifiants</span>
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleChangeSubmit} className="space-y-4 text-xs">
              {error && (
                <div className="p-3 bg-error-container/20 border border-error/30 text-error rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Current Credential */}
              <div>
                <label className="block font-bold text-on-surface mb-1">
                  Code PIN ou mot de passe maître actuel *
                </label>
                <input
                  type="password"
                  required
                  placeholder="Saisir le PIN ou mot de passe actuel pour autoriser"
                  value={currentSecret}
                  onChange={e => setCurrentSecret(e.target.value)}
                  className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-bold text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Toggle Change Type */}
              <div className="flex border-b border-surface-container-highest/60 gap-4 font-bold text-xs">
                <button
                  type="button"
                  onClick={() => setChangeType('PIN')}
                  className={`pb-2 border-b-2 transition-colors ${
                    changeType === 'PIN'
                      ? 'border-success text-primary'
                      : 'border-transparent text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Modifier le Code PIN
                </button>
                <button
                  type="button"
                  onClick={() => setChangeType('PASSWORD')}
                  className={`pb-2 border-b-2 transition-colors ${
                    changeType === 'PASSWORD'
                      ? 'border-success text-primary'
                      : 'border-transparent text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Modifier le Mot de Passe Maître
                </button>
              </div>

              {changeType === 'PIN' ? (
                <div className="grid grid-cols-2 gap-2 p-3 bg-surface-container-low rounded-xl border border-surface-container-highest/60">
                  <div>
                    <label className="block font-bold text-on-surface mb-1 text-xs">Nouveau code PIN (4 chiffres) *</label>
                    <input
                      type="password"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      required
                      placeholder="ex. 5678"
                      value={newPin}
                      onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-mono text-center tracking-widest text-sm font-black text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-on-surface mb-1 text-xs">Confirmer le nouveau PIN *</label>
                    <input
                      type="password"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      required
                      placeholder="ex. 5678"
                      value={confirmNewPin}
                      onChange={e => setConfirmNewPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-mono text-center tracking-widest text-sm font-black text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2 p-3 bg-surface-container-low rounded-xl border border-surface-container-highest/60">
                  <div>
                    <label className="block font-bold text-on-surface mb-1 text-xs">Nouveau mot de passe maître *</label>
                    <input
                      type="password"
                      required
                      placeholder="Au moins 4 caractères"
                      value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-bold text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-on-surface mb-1 text-xs">Confirmer le nouveau mot de passe *</label>
                    <input
                      type="password"
                      required
                      placeholder="Ressaisir le nouveau mot de passe"
                      value={confirmNewPassword}
                      onChange={e => setConfirmNewPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-surface-container-highest/60 rounded-xl font-bold text-on-surface bg-surface-container-lowest placeholder:text-on-surface-variant/70 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
                    />
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-2 border-t border-surface-container-highest/60">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant font-bold rounded-xl"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5"
                >
                  {isSubmitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                  <span>Mettre à jour les identifiants</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
