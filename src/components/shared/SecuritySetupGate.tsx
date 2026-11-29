import React, { useEffect, useState } from 'react';
import { AuthCredentialsModal } from './AuthCredentialsModal.js';
import { getAdminSession } from '../../services/adminSession.js';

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
    const prefetchCatalogue = async () => {
      if (typeof window === 'undefined' || window.location.pathname.startsWith('/backoffice')) return;
      // A cold start has no token yet; a prefetched 401 must not be consumed
      // after the cashier logs in. Wait for an existing session.
      if (!getAdminSession()) return;
      try {
        // Dynamic import keeps Dexie/syncMeta out of the main bundle.
        const { startPosBootstrapPrefetch } = await import('../../services/posPrefetch.js');
        startPosBootstrapPrefetch();
      } catch {
        // A failed prefetch only costs a fresh request at POS mount.
      }
    };
    fetch('/api/auth/status')
      .then(res => res.ok ? res.json() : null)
      .then(async data => {
        if (!alive) return;
        if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
          performance.mark('pos-auth-status-end');
        }
        if (data && data.configured !== false) await prefetchCatalogue();
        if (!alive) return;
        setState(data && data.configured === false ? 'setup' : 'ready');
      })
      .catch(async () => {
        if (!alive) return;
        if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
          performance.mark('pos-auth-status-end');
        }
        await prefetchCatalogue();
        if (!alive) return;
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
