// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { SHIPPED_MODULES } from '../../shared/modules.js';
import { getEnabledModules } from './modules.js';
import { setCachedShopInfo } from './shopInfo.js';

describe('client module selection policy', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows the shipped set only before the first explicit configuration', () => {
    setCachedShopInfo({ modules_configured: '0', enabled_modules: '' });
    expect(getEnabledModules()).toEqual([...SHIPPED_MODULES]);
  });

  it('fails closed to core-only when a configured install has no module value', () => {
    setCachedShopInfo({ modules_configured: '1', enabled_modules: '' });
    expect(getEnabledModules()).toEqual([]);
  });

  it('fails closed to core-only when a configured install has corrupt JSON', () => {
    setCachedShopInfo({ modules_configured: '1', enabled_modules: '{bad' });
    expect(getEnabledModules()).toEqual([]);
  });

  it('keeps TEJ visible when withholding_agent is enabled and modules are missing', () => {
    setCachedShopInfo({
      modules_configured: '1',
      enabled_modules: '',
      withholding_agent: '1'
    });
    expect(getEnabledModules()).toEqual(['tej_withholding']);
  });

  it('keeps an explicit core-only selection core-only', () => {
    setCachedShopInfo({ modules_configured: '1', enabled_modules: '[]' });
    expect(getEnabledModules()).toEqual([]);
  });
});
