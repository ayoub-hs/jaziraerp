import React, { useEffect, useState } from 'react';
import {
  SESSION_EXPIRED_EVENT,
  getAdminSession,
  subscribeAdminSession,
  type AdminSessionInfo
} from '../../services/adminSession.js';
import { AdminLoginModal } from '../shared/AdminLoginModal.js';
import { UpdateBanner } from '../shared/UpdateBanner.js';

interface BackofficeAuthGateProps {
  children: React.ReactNode;
}

/**
 * No back-office tab mounts before a session exists. A cashier session is
 * allowed into the shell, but Backoffice itself hides/denies ADMIN tabs. When
 * the bearer expires, the current content stays mounted behind a blocking
 * administrator login so an unsaved form is not discarded.
 */
export const BackofficeAuthGate: React.FC<BackofficeAuthGateProps> = ({ children }) => {
  const [session, setSession] = useState<AdminSessionInfo | null>(() => getAdminSession());
  const [expired, setExpired] = useState(false);

  useEffect(() => subscribeAdminSession(setSession), []);

  useEffect(() => {
    const onExpired = () => setExpired(true);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const login = (
    <AdminLoginModal
      isOpen
      onClose={() => {
        if (!expired) return;
        // Keep the blocking login until the expired session is renewed.
      }}
      onSuccess={next => {
        setSession(next);
        setExpired(false);
        // Reload the protected lists with the new token while keeping the
        // current route.
        window.location.reload();
      }}
    />
  );

  if (session && !expired) {
    return (
      <div className="h-dvh flex flex-col bg-surface text-on-surface">
        <UpdateBanner />
        <div className="flex-1 min-h-0 flex flex-col">{children}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface text-on-surface">
      {session && children}
      {!session && (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-sm text-center space-y-2">
            <h1 className="text-lg font-black">Back-office</h1>
            <p className="text-sm text-on-surface-variant">
              Connectez-vous avec le mot de passe administrateur pour continuer.
            </p>
          </div>
        </div>
      )}
      {login}
    </div>
  );
};
