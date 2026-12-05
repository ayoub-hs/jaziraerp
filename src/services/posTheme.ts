export type PosTheme = 'lumina' | 'keycap';

export const POS_THEME_STORAGE_KEY = 'jazira_pos_theme';
export const POS_THEME_EVENT = 'jazira-pos-theme-changed';
export const DEFAULT_POS_THEME: PosTheme = 'lumina';

/** Anything that is not explicitly Keycap stays on the Lumina default. */
export function normalizePosTheme(value: unknown): PosTheme {
  return value === 'keycap' ? 'keycap' : 'lumina';
}

export function getPosTheme(): PosTheme {
  if (typeof window === 'undefined') return DEFAULT_POS_THEME;
  try {
    return normalizePosTheme(window.localStorage.getItem(POS_THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_POS_THEME;
  }
}

export function setPosTheme(theme: PosTheme): PosTheme {
  const normalized = normalizePosTheme(theme);
  if (typeof window === 'undefined') return normalized;

  try {
    window.localStorage.setItem(POS_THEME_STORAGE_KEY, normalized);
  } catch {
    // Private browsing can reject writes; the in-memory DOM theme still applies.
  }

  window.dispatchEvent(new CustomEvent<PosTheme>(POS_THEME_EVENT, { detail: normalized }));
  return normalized;
}

export function subscribePosTheme(callback: (theme: PosTheme) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const onThemeChange = (event: Event) => {
    const detail = (event as CustomEvent<PosTheme>).detail;
    callback(detail === 'keycap' || detail === 'lumina' ? detail : getPosTheme());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === POS_THEME_STORAGE_KEY || event.key === null) callback(getPosTheme());
  };

  window.addEventListener(POS_THEME_EVENT, onThemeChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(POS_THEME_EVENT, onThemeChange);
    window.removeEventListener('storage', onStorage);
  };
}
