import { PosApp } from './PosApp.js';

/**
 * The single production POS mounted at `/`.
 *
 * The SKU-native v1 port lives in `PosApp`/`Pos*` modules; `PosV2` is kept as
 * the stable entry name used by `main.tsx` and the existing tests.
 */
export const PosV2 = PosApp;
export default PosApp;
