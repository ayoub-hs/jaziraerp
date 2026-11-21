import React, { useEffect, useState } from 'react';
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
}

export const AuthCredentialsModal: React.FC<AuthCredentialsModalProps> = ({
  isOpen,
  mode,
  onClose,
  onSuccess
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/50 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">
                {mode === 'SETUP' ? 'Configuration de Sécurité' : 'Paramètres de Sécurité'}
              </h3>
              <p className="text-xs text-slate-500">
                {mode === 'SETUP'
                  ? 'Configurer le code PIN caisse (4 chiffres) et le mot de passe maître'
                  : 'Modifier votre code PIN caisse ou mot de passe maître'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto">
          {success ? (
            <div className="text-center py-6 space-y-3">
              <CheckCircle className="w-10 h-10 text-emerald-500 mx-auto" />
              <h4 className="font-bold text-slate-800 text-sm">{success}</h4>
            </div>
          ) : mode === 'SETUP' ? (
            <form onSubmit={handleSetupSubmit} className="space-y-4 text-xs">
              {error && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-900 mb-1">Nom de l'Entreprise / Boutique</label>
                <input
                  type="text"
                  required
                  value={shopName}
                  onChange={e => setShopName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>

              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-3">
                <span className="font-black text-slate-900 block uppercase tracking-wider text-pos-badge">
                  1. Code PIN Caisse (4 Chiffres)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-xs">Code PIN (4 chiffres) *</label>
                    <input
                      type="password"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      required
                      placeholder="ex. 1234"
                      value={setupPin}
                      onChange={e => setSetupPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-center tracking-widest text-sm font-black text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-xs">Confirmer le PIN *</label>
                    <input
                      type="password"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      required
                      placeholder="ex. 1234"
                      value={confirmSetupPin}
                      onChange={e => setConfirmSetupPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-center tracking-widest text-sm font-black text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-3">
                <span className="font-black text-slate-900 block uppercase tracking-wider text-pos-badge">
                  2. Mot de Passe Maître (Récupération & Admin)
                </span>
                <div className="space-y-2">
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-xs">Mot de passe maître *</label>
                    <input
                      type="password"
                      required
                      placeholder="Au moins 4 caractères"
                      value={setupPassword}
                      onChange={e => setSetupPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-xs">Confirmer le mot de passe maître *</label>
                    <input
                      type="password"
                      required
                      placeholder="Ressaisir le mot de passe maître"
                      value={confirmSetupPassword}
                      onChange={e => setConfirmSetupPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                  </div>
                </div>
              </div>

              <div className="flex gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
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
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Current Credential */}
              <div>
                <label className="block font-bold text-slate-900 mb-1">
                  Code PIN ou mot de passe maître actuel *
                </label>
                <input
                  type="password"
                  required
                  placeholder="Saisir le PIN ou mot de passe actuel pour autoriser"
                  value={currentSecret}
                  onChange={e => setCurrentSecret(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>

              {/* Toggle Change Type */}
              <div className="flex border-b border-slate-200 gap-4 font-bold text-xs">
                <button
                  type="button"
                  onClick={() => setChangeType('PIN')}
                  className={`pb-2 border-b-2 transition-colors ${
                    changeType === 'PIN'
                      ? 'border-emerald-600 text-emerald-600'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Modifier le Code PIN
                </button>
                <button
                  type="button"
                  onClick={() => setChangeType('PASSWORD')}
                  className={`pb-2 border-b-2 transition-colors ${
                    changeType === 'PASSWORD'
                      ? 'border-emerald-600 text-emerald-600'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Modifier le Mot de Passe Maître
                </button>
              </div>

              {changeType === 'PIN' ? (
                <div className="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-xs">Nouveau code PIN (4 chiffres) *</label>
                    <input
                      type="password"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      required
                      placeholder="ex. 5678"
                      value={newPin}
                      onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-center tracking-widest text-sm font-black text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-xs">Confirmer le nouveau PIN *</label>
                    <input
                      type="password"
                      maxLength={4}
                      pattern="[0-9]{4}"
                      required
                      placeholder="ex. 5678"
                      value={confirmNewPin}
                      onChange={e => setConfirmNewPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-center tracking-widest text-sm font-black text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2 p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-xs">Nouveau mot de passe maître *</label>
                    <input
                      type="password"
                      required
                      placeholder="Au moins 4 caractères"
                      value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-xs">Confirmer le nouveau mot de passe *</label>
                    <input
                      type="password"
                      required
                      placeholder="Ressaisir le nouveau mot de passe"
                      value={confirmNewPassword}
                      onChange={e => setConfirmNewPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold text-slate-950 bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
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
