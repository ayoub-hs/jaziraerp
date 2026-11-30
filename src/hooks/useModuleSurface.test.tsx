// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { setCachedShopInfo } from '../services/shopInfo.js';
import { useModuleSurface } from './useModuleSurface.js';

function setModules(modules: string[]): void {
  setCachedShopInfo({
    modules_configured: '1',
    enabled_modules: JSON.stringify(modules)
  });
}

describe('useModuleSurface', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('reacts when the module selection changes in another surface', () => {
    setModules([]);
    const { result } = renderHook(() =>
      useModuleSurface('tej_withholding.purchase-certificate')
    );
    expect(result.current.active).toBe(false);

    act(() => setModules(['tej_withholding']));
    expect(result.current.active).toBe(true);
  });

  it('keeps preserved surfaces active while the module is off', () => {
    setModules([]);
    const { result } = renderHook(() => useModuleSurface('reseller.existing-pricing'));
    expect(result.current.active).toBe(true);
    expect(result.current.readOnly).toBe(false);
  });

  it('fails closed for an undeclared surface id', () => {
    setModules(['manufacturing']);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useModuleSurface('manufacturing.not-declared'));
    expect(result.current.active).toBe(false);
    expect(result.current.readOnly).toBe(true);
    expect(warn).toHaveBeenCalled();
  });
});
