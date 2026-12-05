// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DEFAULT_POS_THEME,
  POS_THEME_STORAGE_KEY,
  getPosTheme,
  normalizePosTheme,
  setPosTheme,
  subscribePosTheme
} from './posTheme.js';

describe('POS theme service', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to Lumina and normalizes unknown values', () => {
    expect(DEFAULT_POS_THEME).toBe('lumina');
    expect(getPosTheme()).toBe('lumina');
    expect(normalizePosTheme('keycap')).toBe('keycap');
    expect(normalizePosTheme('lumina')).toBe('lumina');
    expect(normalizePosTheme('dark')).toBe('lumina');
    expect(normalizePosTheme(null)).toBe('lumina');
  });

  it('persists and reads the Keycap variant', () => {
    expect(setPosTheme('keycap')).toBe('keycap');
    expect(localStorage.getItem(POS_THEME_STORAGE_KEY)).toBe('keycap');
    expect(getPosTheme()).toBe('keycap');
  });

  it('notifies subscribers on change and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribePosTheme(listener);

    setPosTheme('keycap');
    expect(listener).toHaveBeenCalledWith('keycap');

    unsubscribe();
    setPosTheme('lumina');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
