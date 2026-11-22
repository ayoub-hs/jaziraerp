// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  applyTheme,
  getStoredThemeMode,
  initTheme,
  setThemeMode,
  subscribeTheme
} from './theme.js';

function installMatchMedia(matches: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const media = {
    matches,
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: vi.fn((_event: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    }),
    removeEventListener: vi.fn((_event: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    emit(next: boolean) {
      (media as any).matches = next;
      listeners.forEach(listener => listener({ matches: next } as MediaQueryListEvent));
    }
  };
  vi.stubGlobal('matchMedia', vi.fn(() => media));
  return media;
}

describe('theme service', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('data-theme');
    document.head.innerHTML = '<meta name="theme-color" content="#000000" />';
    installMatchMedia(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults to dark and applies the Lumina dark tokens', () => {
    const snapshot = applyTheme();
    expect(getStoredThemeMode()).toBe('dark');
    expect(snapshot.resolved).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#0b1326');
  });

  it('persists and applies light mode', () => {
    const snapshot = setThemeMode('light');
    expect(localStorage.getItem('jazira_theme')).toBe('light');
    expect(snapshot.resolved).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#f6f8fb');
  });

  it('resolves system mode from prefers-color-scheme', () => {
    installMatchMedia(true);
    setThemeMode('system');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    installMatchMedia(false);
    const snapshot = applyTheme('system');
    expect(snapshot.resolved).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('notifies subscribers when the theme changes', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeTheme(listener);
    setThemeMode('light');
    expect(listener).toHaveBeenCalledWith({ mode: 'light', resolved: 'light' });
    unsubscribe();
    setThemeMode('dark');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('initTheme installs a system listener once', () => {
    const media = installMatchMedia(false);
    initTheme();
    initTheme();
    expect(media.addEventListener).toHaveBeenCalledTimes(1);
  });
});
