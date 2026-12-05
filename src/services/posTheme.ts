export type PosTheme = 'lumina' | 'calm' | 'warm' | 'daylight' | 'keycap';

export type PosThemeLayout = 'lumina' | 'keycap';

export interface PosThemeDefinition {
  id: PosTheme;
  label: string;
  description: string;
  layout: PosThemeLayout;
  /** Swatch colours for the picker; the real tokens live in src/index.css. */
  surface: string;
  accent: string;
}

export const POS_THEME_STORAGE_KEY = 'jazira_pos_theme';
export const POS_THEME_VERSION_KEY = 'jazira_pos_theme_version';
const POS_THEME_VERSION = '2';
export const POS_THEME_EVENT = 'jazira-pos-theme-changed';
export const DEFAULT_POS_THEME: PosTheme = 'calm';

export const POS_THEMES: readonly PosThemeDefinition[] = [
  {
    id: 'calm',
    label: 'Calm',
    description: 'Graphite · sombre doux',
    layout: 'lumina',
    surface: '#11151B',
    accent: '#7CCBB8'
  },
  {
    id: 'lumina',
    label: 'Lumina',
    description: 'Émeraude · sombre',
    layout: 'lumina',
    surface: '#0B1326',
    accent: '#4EDEA3'
  },
  {
    id: 'warm',
    label: 'Warm',
    description: 'Comptoir chaud',
    layout: 'lumina',
    surface: '#171412',
    accent: '#C9A66B'
  },
  {
    id: 'daylight',
    label: 'Daylight',
    description: 'Papier clair',
    layout: 'lumina',
    surface: '#F3F1EB',
    accent: '#2C6E63'
  },
  {
    id: 'keycap',
    label: 'Keycap',
    description: 'Tactile · clair/OLED',
    layout: 'keycap',
    surface: '#E5E4DF',
    accent: '#C2410C'
  }
] as const;

const POS_THEME_IDS = new Set<string>(POS_THEMES.map(theme => theme.id));

export function isPosTheme(value: unknown): value is PosTheme {
  return typeof value === 'string' && POS_THEME_IDS.has(value);
}

/** Anything that is not an explicitly shipped theme stays on the Calm default. */
export function normalizePosTheme(value: unknown): PosTheme {
  return isPosTheme(value) ? value : DEFAULT_POS_THEME;
}

export function posThemeLayout(theme: PosTheme): PosThemeLayout {
  return theme === 'keycap' ? 'keycap' : 'lumina';
}

export function posThemeDefinition(theme: PosTheme): PosThemeDefinition {
  return POS_THEMES.find(row => row.id === theme) ?? POS_THEMES[0];
}

/** Cycles through the shipped themes; used by keyboard/menu shortcuts only. */
export function nextPosTheme(theme: PosTheme): PosTheme {
  const index = POS_THEMES.findIndex(row => row.id === theme);
  return POS_THEMES[(index + 1 + POS_THEMES.length) % POS_THEMES.length].id;
}

/**
 * One-time move from the previous implicit Lumina default to Calm. A stored
 * Keycap/Warm/Daylight choice is preserved; after this migration an explicit
 * Lumina choice sticks because the version marker is set.
 */
function migrateStoredTheme(): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.localStorage.getItem(POS_THEME_VERSION_KEY) === POS_THEME_VERSION) return;
    const stored = window.localStorage.getItem(POS_THEME_STORAGE_KEY);
    if (stored === null || stored === 'lumina') {
      window.localStorage.setItem(POS_THEME_STORAGE_KEY, DEFAULT_POS_THEME);
    }
    window.localStorage.setItem(POS_THEME_VERSION_KEY, POS_THEME_VERSION);
  } catch {
    // Storage may be unavailable; the in-memory default still applies.
  }
}

export function getPosTheme(): PosTheme {
  if (typeof window === 'undefined') return DEFAULT_POS_THEME;
  try {
    migrateStoredTheme();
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
    window.localStorage.setItem(POS_THEME_VERSION_KEY, POS_THEME_VERSION);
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
    callback(isPosTheme(detail) ? detail : getPosTheme());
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
