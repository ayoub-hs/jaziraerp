import React from 'react';
import { PosApp } from './PosApp.js';
import { PosAuthGate } from './PosAuthGate.js';

if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
  performance.mark('pos-pos-chunk-evaluated');
}

/**
 * The single production POS mounted at `/`.
 *
 * The SKU-native v1 port lives in `PosApp`/`Pos*` modules; `PosV2` adds the
 * non-dismissible cashier gate and is the stable entry name used by `main.tsx`.
 */
export const PosV2: React.FC = () => (
  <PosAuthGate>
    <PosApp />
  </PosAuthGate>
);
export default PosV2;
