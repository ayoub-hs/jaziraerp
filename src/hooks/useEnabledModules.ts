import { useEffect, useState } from 'react';
import { getEnabledModules, type ERPModule } from '../services/modules.js';
import { subscribeShopInfo } from '../services/shopInfo.js';

/**
 * Reactive view of the module selection. `saveEnabledModules` refreshes the
 * shop-info cache, which notifies every subscriber and keeps conditional
 * settings sections (bookshop prices, delivery zones) in sync.
 */
export function useEnabledModules() {
  const [modules, setModules] = useState<ERPModule[]>(() => getEnabledModules());

  useEffect(() => {
    return subscribeShopInfo(() => setModules(getEnabledModules()));
  }, []);

  return [modules, setModules] as const;
}
