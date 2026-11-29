import React, { useEffect, useState } from 'react';
import { AlertCircle, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import {
  SESSION_EXPIRED_EVENT,
  getAdminSession,
  getCashierSession,
  loginWithCashierPin,
  loginWithMasterPassword,
  subscribeAdminSession,
  type AdminSessionInfo
} from '../../services/adminSession.js';

interface PosAuthGateProps {
  children: React.ReactNode;
}

/**
 * The POS is never mounted before a cashier/admin session exists. The gate
 * deliberately does not load the catalogue: a cold start shows only this
 * screen. A session expiry keeps the mounted POS (and its draft) behind a
 * blocking re-login overlay.
 */
export const PosAuthGate: React.FC<PosAuthGateProps> = ({ children }) => {
  const [session, setSession] = useState<AdminSessionInfo | null>(
    () => getAdminSession() || getCashierSession()
  );
  const [expired, setExpired] = useState(false);
  const [mode, setMode] = useState<'PIN' | 'MASTER'>('PIN');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

  useEffect(() => subscribeAdminSession(next => {
    // A valid device token keeps the cashier identity after the short bearer
    // expires, so an offline reload can still mount the POS.
    setSession(next || getCashierSession());
  }), []);

  useEffect(() => {
    const onExpired = () => setExpired(true);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const value = secret.trim();
    if (!value) {
      setError(mode === 'PIN' ? 'Saisissez votre code PIN.' : 'Saisissez le mot de passe administrateur.');
      return;
    }
    if (offline) {
      setError('Connexion impossible hors-ligne : aucune session enregistrée sur cet appareil.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = mode === 'PIN'
        ? await loginWithCashierPin(value)
        : await loginWithMasterPassword(value);
      setSecret('');
      setSession(next);
      if (expired) {
        // Reload protected data with the new token. The POS draft is persisted.
        window.location.reload();
        return;
      }
      setExpired(false);
    } catch (err: any) {
      setError(err?.message || 'Connexion refusée.');
    } finally {
      setBusy(false);
    }
  };

  const loginCard = (
    <form
      onSubmit={submit}
      role={expired ? 'dialog' : undefined}
      aria-modal={expired ? true : undefined}
      aria-labelledby="pos-login-title"
      className="w-full max-w-sm rounded-2xl border border-surface-container-highest/60 bg-surface-container p-5 shadow-2xl space-y-4"
    >
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
          <ShieldCheck className="w-5 h-5" />
        </div>
        <div>
          <h1 id="pos-login-title" className="text-base font-black text-on-surface">Connexion à la caisse</h1>
          <p className="text-[11px] text-on-surface-variant">Une session caissier est requise avant d’ouvrir la caisse.</p>
        </div>
      </div>

      {offline && (
        <div role="alert" className="rounded-xl bg-warning/15 border border-warning/30 px-3 py-2 text-xs font-bold text-warning">
          Connexion impossible hors-ligne : aucune session enregistrée sur cet appareil.
        </div>
      )}

      <label className="block space-y-1">
        <span className="text-xs font-bold text-on-surface-variant">
          {mode === 'PIN' ? 'Code PIN caissier' : 'Mot de passe administrateur'}
        </span>
        <input
          autoFocus
          aria-label={mode === 'PIN' ? 'Code PIN caissier' : 'Mot de passe administrateur'}
          value={secret}
          onChange={event => setSecret(event.target.value)}
          type="password"
          inputMode={mode === 'PIN' ? 'numeric' : 'text'}
          autoComplete="current-password"
          disabled={busy || offline}
          className="w-full min-h-[48px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-lg text-on-surface disabled:opacity-50"
        />
      </label>

      {error && (
        <p role="alert" className="text-xs text-error font-bold flex items-center gap-1.5">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy || offline}
        className="w-full min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-black flex items-center justify-center gap-2 disabled:opacity-50"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
        {busy ? 'Connexion…' : 'Se connecter'}
      </button>

      <button
        type="button"
        onClick={() => {
          setMode(mode === 'PIN' ? 'MASTER' : 'PIN');
          setSecret('');
          setError(null);
        }}
        className="w-full min-h-[40px] text-xs font-bold text-primary hover:underline"
      >
        {mode === 'PIN' ? 'Utiliser le mot de passe administrateur' : 'Utiliser un code PIN caissier'}
      </button>
    </form>
  );

  if (session && !expired) return <>{children}</>;

  return (
    <>
      {session && children}
      <div className={session
        ? 'fixed inset-0 z-[300] bg-surface/95 backdrop-blur-sm text-on-surface flex items-center justify-center p-4'
        : 'min-h-screen bg-surface text-on-surface flex items-center justify-center p-4'}
      >
        {loginCard}
      </div>
    </>
  );
};
