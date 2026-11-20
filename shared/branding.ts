/** Business-neutral defaults; the install's own shop name overrides these. */
export const DEFAULT_SHOP_NAME = 'Mon Entreprise';
export const APP_NAME = 'ERP & POS';
export const APP_SHORT_NAME = 'ERP';

export function shopInitial(name?: string | null): string {
  const trimmed = String(name ?? '').trim();
  return (trimmed.charAt(0) || APP_SHORT_NAME.charAt(0)).toUpperCase();
}
