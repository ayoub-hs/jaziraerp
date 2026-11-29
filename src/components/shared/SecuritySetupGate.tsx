import React, { useEffect, useState } from 'react';
import { AuthCredentialsModal } from './AuthCredentialsModal.js';

type GateState = 'loading' | 'setup' | 'ready';

/**
 * First-run gate: a fresh database has no ADMIN credentials, so the security
 * setup must be completed before PosV2 or the back-office can call protected
 * APIs. The modal is non-dismissible until setup succeeds.
 */
export const SecuritySetupGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<GateState>('loading');

  useEffect(() => {
    let alive = true;
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark('pos-auth-status-start');
    }
    fetch('/api/auth/status')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!alive) return;
        if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
          performance.mark('pos-auth-status-end');
        }
        setState(data && data.configured === false ? 'setup' : 'ready');
      })
      .catch(() => {
        if (!alive) return;
        if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
          performance.mark('pos-auth-status-end');
        }
        setState('ready');
      });
    return () => { alive = false; };
  }, []);

  if (state === 'loading') {
    return <div className="min-h-screen bg-surface p-8 text-sm text-on-surface-variant">Chargement…</div>;
  }

  return (
    <>
      {children}
      {state === 'setup' && (
        <AuthCredentialsModal
          isOpen
          mode="SETUP"
          dismissible={false}
          onClose={() => {}}
          onSuccess={() => window.location.reload()}
        />
      )}
    </>
  );
};
