import { useEffect, useState } from 'react';
import { isModuleSurfaceActive, isModuleSurfaceReadOnly } from '../services/modules.js';
import { subscribeShopInfo } from '../services/shopInfo.js';

export interface ModuleSurfaceState {
  active: boolean;
  readOnly: boolean;
}

/**
 * Reactive view of a declared module surface. Keeps settings panels and
 * purchase modals in step with a module change made in another tab or device.
 */
export function useModuleSurface(surfaceId: string): ModuleSurfaceState {
  const read = (): ModuleSurfaceState => ({
    active: isModuleSurfaceActive(surfaceId),
    readOnly: isModuleSurfaceReadOnly(surfaceId)
  });
  const [state, setState] = useState<ModuleSurfaceState>(read);

  useEffect(() => {
    const update = () => setState(read());
    update();
    return subscribeShopInfo(update);
  }, [surfaceId]);

  return state;
}
