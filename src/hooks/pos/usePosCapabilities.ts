import { useEffect, useState } from 'react';
import { getEnabledModules, type ERPModule } from '../../services/modules.js';
import { subscribeShopInfo } from '../../services/shopInfo.js';

export interface PosCapabilities {
  bookshop: boolean;
  manufacturing: boolean;
  reseller: boolean;
  commercialPaper: boolean;
}

function readCapabilities(): PosCapabilities {
  const modules = new Set<ERPModule>(getEnabledModules());
  return {
    bookshop: modules.has('bookshop'),
    manufacturing: modules.has('manufacturing'),
    reseller: modules.has('reseller'),
    commercialPaper: modules.has('commercial_paper')
  };
}

/**
 * Module flags for the POS shell. Presentational POS components receive these
 * booleans instead of reading module state themselves, so core-only installs
 * never render a module action by accident.
 */
export function usePosCapabilities(): PosCapabilities {
  const [capabilities, setCapabilities] = useState<PosCapabilities>(readCapabilities);

  useEffect(() => subscribeShopInfo(() => setCapabilities(readCapabilities())), []);

  return capabilities;
}
