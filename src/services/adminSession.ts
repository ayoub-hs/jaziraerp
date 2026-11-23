export type AdminRole = 'ADMIN' | 'CASHIER';

export interface AdminSessionInfo {
  session_id?: string;
  role: AdminRole;
  cashier_id: string | null;
  name: string;
  expires_at?: string;
}

const TOKEN_KEY = 'aljazira_admin_token';
const SESSION_KEY = 'aljazira_admin_session';
const FETCH_PATCH_FLAG = '__erpAdminAuthFetchInstalled';

export const ADMIN_LOGIN_REQUIRED_EVENT = 'erp:admin-login-required';

export function requestAdminLogin(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ADMIN_LOGIN_REQUIRED_EVENT));
}

type Listener = (session: AdminSessionInfo | null) => void;
const listeners = new Set<Listener>();

function emit(session: AdminSessionInfo | null): void {
  listeners.forEach(listener => {
    try {
      listener(session);
    } catch {
      // Listener errors must not break auth state.
    }
  });
}

export function getAdminToken(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getAdminSession(): AdminSessionInfo | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AdminSessionInfo;
    if (!parsed || (parsed.role !== 'ADMIN' && parsed.role !== 'CASHIER')) {
      clearAdminSession();
      return null;
    }
    if (parsed.expires_at && new Date(parsed.expires_at).getTime() <= Date.now()) {
      clearAdminSession();
      return null;
    }
    return parsed;
  } catch {
    clearAdminSession();
    return null;
  }
}

export function isAdminAuthenticated(): boolean {
  return getAdminSession()?.role === 'ADMIN';
}

/** A session tied to a real cashier profile, usable for POS attribution. */
export function getCashierSession(): AdminSessionInfo | null {
  const session = getAdminSession();
  return session && session.cashier_id ? session : null;
}

export function subscribeAdminSession(callback: Listener): () => void {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

function saveAdminSession(token: string, session: AdminSessionInfo): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // If storage is full/unavailable, the session still works for this page.
    }
  }
  emit(session);
}

/**
 * Adopts the ADMIN session returned by `POST /api/auth/setup`. First-run setup
 * must leave the browser authenticated so the module wizard can save from any
 * authorized client (LAN or loopback).
 */
export function adoptSetupSession(
  token: string,
  session: {
    session_id?: string;
    role?: string;
    cashier_id?: string | null;
    name?: string;
    expires_at?: string;
  }
): void {
  saveAdminSession(token, {
    session_id: session.session_id,
    role: session.role === 'CASHIER' ? 'CASHIER' : 'ADMIN',
    cashier_id: session.cashier_id ?? null,
    name: session.name || 'Administrateur',
    expires_at: session.expires_at
  });
}

export function clearAdminSession(): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
  emit(null);
}

async function requestSession(body: Record<string, unknown>): Promise<AdminSessionInfo> {
  const res = await fetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Connexion impossible.');
  }
  if (!data?.token || !data?.session) {
    throw new Error('Réponse de session invalide.');
  }

  const session: AdminSessionInfo = {
    session_id: data.session.session_id,
    role: data.session.role === 'ADMIN' ? 'ADMIN' : 'CASHIER',
    cashier_id: data.session.cashier_id ?? null,
    name: data.session.name || 'Utilisateur',
    expires_at: data.expires_at
  };

  saveAdminSession(String(data.token), session);
  return session;
}

export async function loginWithMasterPassword(password: string): Promise<AdminSessionInfo> {
  return requestSession({ master_password: password });
}

export async function loginWithCashierPin(
  pin: string,
  cashierId?: string
): Promise<AdminSessionInfo> {
  return requestSession({
    pin,
    ...(cashierId ? { cashier_id: cashierId } : {})
  });
}

export async function logoutAdmin(): Promise<void> {
  const token = getAdminToken();
  if (token) {
    try {
      await fetch('/api/auth/session', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch {
      // Local logout must still succeed when offline.
    }
  }
  clearAdminSession();
}

/**
 * Adds the bearer token to same-app /api requests. The server ignores it on
 * public routes and uses it for admin-gated routes and audit actors.
 *
 * Installed once from main.tsx; tests call the auth functions directly and are
 * not affected.
 */
export function installAdminAuthFetch(): void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  const w = window as any;
  if (w[FETCH_PATCH_FLAG]) return;
  w[FETCH_PATCH_FLAG] = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const token = getAdminToken();
    if (!token) return originalFetch(input, init);

    const url = typeof input === 'string'
      ? input
      : input instanceof URL
      ? input.toString()
      : input instanceof Request
      ? input.url
      : String(input);

    if (!url.includes('/api/')) return originalFetch(input, init);

    const headers = new Headers(
      init?.headers || (input instanceof Request ? input.headers : undefined)
    );
    if (!headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    return originalFetch(input, { ...init, headers });
  }) as typeof window.fetch;
}
