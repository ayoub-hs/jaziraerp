export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

const STORAGE_KEY = 'jazira_theme';
const EVENT_NAME = 'jazira-theme-changed';
const MEDIA_QUERY = '(prefers-color-scheme: dark)';

export const THEME_COLORS: Record<ResolvedTheme, { surface: string; themeColor: string }> = {
  dark: { surface: '#0b1326', themeColor: '#0b1326' },
  light: { surface: '#f6f8fb', themeColor: '#f6f8fb' }
};

export interface ThemeSnapshot {
  mode: ThemeMode;
  resolved: ResolvedTheme;
}

let systemListenerInstalled = false;

export function normalizeThemeMode(value: unknown): ThemeMode {
  return value === 'light' || value === 'system' || value === 'dark' ? value : 'dark';
}

export function getStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    return normalizeThemeMode(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

export function resolveTheme(mode: ThemeMode = getStoredThemeMode()): ResolvedTheme {
  if (mode === 'system' && typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia(MEDIA_QUERY).matches ? 'dark' : 'light';
  }
  return mode === 'light' ? 'light' : 'dark';
}

function currentSnapshot(): ThemeSnapshot {
  const mode = getStoredThemeMode();
  return { mode, resolved: resolveTheme(mode) };
}

function notify(snapshot: ThemeSnapshot): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ThemeSnapshot>(EVENT_NAME, { detail: snapshot }));
}

export function applyTheme(mode: ThemeMode = getStoredThemeMode()): ThemeSnapshot {
  const resolved = resolveTheme(mode);
  const snapshot: ThemeSnapshot = { mode, resolved };

  if (typeof document === 'undefined') return snapshot;

  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[resolved].themeColor);

  notify(snapshot);
  return snapshot;
}

export function setThemeMode(mode: ThemeMode): ThemeSnapshot {
  const normalized = normalizeThemeMode(mode);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      // Private browsing can reject writes; the in-memory DOM theme still applies.
    }
  }
  return applyTheme(normalized);
}

export function getThemeSnapshot(): ThemeSnapshot {
  return currentSnapshot();
}

export function subscribeTheme(callback: (snapshot: ThemeSnapshot) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const onChange = (event: Event) => {
    const detail = (event as CustomEvent<ThemeSnapshot>).detail;
    callback(detail || currentSnapshot());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      callback(applyTheme());
    }
  };

  window.addEventListener(EVENT_NAME, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT_NAME, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** Applies the stored theme and keeps `system` mode in sync with the OS. */
export function initTheme(): ThemeSnapshot {
  const snapshot = applyTheme();

  if (typeof window !== 'undefined' && !systemListenerInstalled && window.matchMedia) {
    const media = window.matchMedia(MEDIA_QUERY);
    const onSystemChange = () => {
      if (getStoredThemeMode() === 'system') applyTheme('system');
    };
    media.addEventListener('change', onSystemChange);
    systemListenerInstalled = true;
  }

  return snapshot;
}
