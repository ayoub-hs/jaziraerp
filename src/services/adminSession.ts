export type AdminRole = 'ADMIN' | 'MANAGER' | 'CASHIER';
import type { ApprovalReason } from '../../shared/approvalReasons.js';

export type ApprovalScope =
  | 'PRICE_OVERRIDE'
  | 'DISCOUNT'
  | 'REFUND_OVER_CASH'
  | 'REFUND_NO_RECEIPT'
  | 'VOID'
  | 'NO_SALE'
  | 'CREDIT_OVERRIDE'
  | 'STOCK_ADJUST'
  | 'EMPLOYEE_PURCHASE'
  | 'PRICE_FLOOR'
  | 'CASH_OUT'
  | 'WALLET_TOPUP'
  | 'OFFLINE_SALE_CORRECTION';

export interface ApprovalGrant {
  approval_token: string;
  approver_id?: string;
  approver_name: string;
  approver_role: 'ADMIN' | 'MANAGER';
  reason_code?: ApprovalReason | null;
  expires_at: string;
}

export interface AdminSessionInfo {
  session_id?: string;
  role: AdminRole;
  cashier_id: string | null;
  name: string;
  expires_at?: string;
}

const TOKEN_KEY = 'aljazira_admin_token';
const SESSION_KEY = 'aljazira_admin_session';
const DEVICE_TOKEN_KEY = 'aljazira_device_token';
const DEVICE_SESSION_KEY = 'aljazira_device_session';
const FETCH_PATCH_FLAG = '__erpAdminAuthFetchInstalled';

export const ADMIN_LOGIN_REQUIRED_EVENT = 'erp:admin-login-required';
export const SESSION_EXPIRED_EVENT = 'erp:session-expired';

export function requestSessionExpired(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
}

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

export function getDeviceToken(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(DEVICE_TOKEN_KEY);
  } catch {
    return null;
  }
}

function setDeviceToken(token: string | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (token) localStorage.setItem(DEVICE_TOKEN_KEY, token);
    else localStorage.removeItem(DEVICE_TOKEN_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function getDeviceSession(): AdminSessionInfo | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(DEVICE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AdminSessionInfo;
    if (!parsed || parsed.role !== 'CASHIER' || !parsed.cashier_id) return null;
    if (parsed.expires_at && new Date(parsed.expires_at).getTime() <= Date.now()) {
      localStorage.removeItem(DEVICE_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function setDeviceSession(session: AdminSessionInfo | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (session) localStorage.setItem(DEVICE_SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(DEVICE_SESSION_KEY);
  } catch {
    // Ignore storage errors.
  }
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
    if (!parsed || (parsed.role !== 'ADMIN' && parsed.role !== 'MANAGER' && parsed.role !== 'CASHIER')) {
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
  if (session && session.cashier_id) return session;
  // After the short bearer expires, a device token still authenticates the
  // cashier to the API; keep the local identity so the POS does not block.
  return getDeviceSession();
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
  setDeviceToken(null);
  setDeviceSession(null);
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
    role: data.session.role === 'ADMIN'
      ? 'ADMIN'
      : data.session.role === 'MANAGER'
        ? 'MANAGER'
        : 'CASHIER',
    cashier_id: data.session.cashier_id ?? null,
    name: data.session.name || 'Utilisateur',
    expires_at: data.expires_at
  };

  setDeviceToken(data.device_token ? String(data.device_token) : null);
  if (data.device_token && data.session.cashier_id) {
    setDeviceSession({ ...session, role: 'CASHIER', expires_at: data.device_expires_at || session.expires_at });
  } else {
    setDeviceSession(null);
  }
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
  const { getDeviceId } = await import('./deviceIdentity.js');
  return requestSession({
    pin,
    device_id: getDeviceId(),
    ...(cashierId ? { cashier_id: cashierId } : {})
  });
}

export interface ApprovalContext {
  device_id?: string;
  counter_name?: string;
  register_session_id?: string;
  reason_code?: ApprovalReason;
}

/**
 * Verifies a supervisor and returns a scoped, single-use token. This is not a
 * login: it never writes the token/session keys, so the cashier stays the
 * cashier and the server records the approver on the sale/refund.
 */
export async function requestApprovalGrant(
  secret: string,
  scope: ApprovalScope,
  entityHash: string,
  context: ApprovalContext = {}
): Promise<ApprovalGrant> {
  const { getDeviceId } = await import('./deviceIdentity.js');
  const deviceId = context.device_id || getDeviceId();
  let res: Response;
  try {
    res = await fetch('/api/auth/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret,
        scope,
        entity_hash: entityHash,
        device_id: deviceId,
        ...(context.counter_name ? { counter_name: context.counter_name } : {}),
        ...(context.register_session_id ? { register_session_id: context.register_session_id } : {}),
        ...(context.reason_code ? { reason_code: context.reason_code } : {})
      })
    });
  } catch {
    throw new Error('Approbation impossible : serveur injoignable. Une session responsable ou administrateur est requise hors-ligne.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.approval_token) {
    throw new Error(data.error || 'Approbation refusée.');
  }
  if (data.approver_role !== 'ADMIN' && data.approver_role !== 'MANAGER') {
    throw new Error('Approbation refusée.');
  }
  return {
    approval_token: String(data.approval_token),
    approver_id: data.approver_id ? String(data.approver_id) : undefined,
    approver_name: String(data.approver_name || 'Responsable'),
    approver_role: data.approver_role,
    reason_code: data.reason_code || null,
    expires_at: String(data.expires_at || '')
  };
}

export async function logoutAdmin(): Promise<void> {
  const token = getAdminToken();
  const device = getDeviceToken();
  if (token || device) {
    try {
      await fetch('/api/auth/session', {
        method: 'DELETE',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(device ? { 'X-Device-Token': device } : {})
        }
      });
    } catch {
      // Local logout must still succeed when offline.
    }
  }
  setDeviceToken(null);
  setDeviceSession(null);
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
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const token = getAdminToken();
    const device = getDeviceToken();
    if (!token && !device) return originalFetch(input, init);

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
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (device && !headers.has('X-Device-Token')) {
      headers.set('X-Device-Token', device);
    }

    const response = await originalFetch(input, { ...init, headers });
    // A 401 on a business request means the stored session is no longer valid.
    // Auth endpoints return 401 for a wrong PIN, which must not clear the
    // current cashier identity.
    if (
      response.status === 401
      && !/\/api\/auth\/(session|status|setup|unlock|approve|change)/.test(url)
    ) {
      requestSessionExpired();
    }
    return response;
  }) as typeof window.fetch;
}
