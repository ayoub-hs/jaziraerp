export const BACKOFFICE_TABS = [
  'DASHBOARD',
  'SALES',
  'ORDERS',
  'CATALOG',
  'MATERIALS',
  'PRODUCTION',
  'CUSTOMERS',
  'SUPPLIERS',
  'CONTAINERS',
  'COMMERCIAL_PAPER',
  'WITHHOLDING',
  'CASHIERS',
  'SESSIONS',
  'SECURITY',
  'ACCOUNTING',
  'REPORTS',
  'BACKUPS',
  'ARCHIVES',
  'SETTINGS'
] as const;

export type BackofficeTab = (typeof BACKOFFICE_TABS)[number];

export function isBackofficeTab(value: string): value is BackofficeTab {
  return (BACKOFFICE_TABS as readonly string[]).includes(value);
}

/** Canonical deep link for a back-office tab, e.g. COMMERCIAL_PAPER -> /backoffice/commercial-paper. */
export function backofficeTabPath(tab: BackofficeTab): string {
  return `/backoffice/${tab.toLowerCase().replace(/_/g, '-')}`;
}

export function readBackofficeTabFromPath(pathname: string): BackofficeTab | null {
  const match = /^\/backoffice\/([a-z0-9-]+)\/?$/i.exec(String(pathname || ''));
  if (!match) return null;
  const tab = match[1].toUpperCase().replace(/-/g, '_');
  return isBackofficeTab(tab) ? tab : null;
}

export function isBackofficePath(pathname: string): boolean {
  const value = String(pathname || '');
  return value === '/backoffice' || value.startsWith('/backoffice/');
}
