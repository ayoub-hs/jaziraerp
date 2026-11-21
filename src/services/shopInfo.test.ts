// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getShopInfo, subscribeShopInfo } from './shopInfo.js';

describe('shopInfo cross-tab synchronization', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('notifies subscribers when another tab writes the shop-info cache', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeShopInfo(listener);

    localStorage.setItem('aljazira_shop_info', JSON.stringify({
      shop_name: 'Boutique Autre Onglet',
      modules_configured: '1',
      enabled_modules: '["bookshop"]'
    }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'aljazira_shop_info' }));

    expect(listener).toHaveBeenCalled();
    expect(listener.mock.calls.at(-1)?.[0]?.shop_name).toBe('Boutique Autre Onglet');
    expect(getShopInfo().enabled_modules).toBe('["bookshop"]');

    unsubscribe();
  });
});
