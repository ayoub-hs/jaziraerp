import { useCallback, useEffect, useState } from 'react';
import {
  getPosTheme,
  nextPosTheme,
  setPosTheme as persistPosTheme,
  subscribePosTheme,
  type PosTheme
} from '../services/posTheme.js';

export interface UsePosThemeResult {
  theme: PosTheme;
  setTheme: (theme: PosTheme) => void;
  cycleTheme: () => void;
}

export function usePosTheme(): UsePosThemeResult {
  const [theme, setThemeState] = useState<PosTheme>(getPosTheme);

  useEffect(() => subscribePosTheme(setThemeState), []);

  const setTheme = useCallback((next: PosTheme) => {
    setThemeState(persistPosTheme(next));
  }, []);

  const cycleTheme = useCallback(() => {
    setThemeState(persistPosTheme(nextPosTheme(getPosTheme())));
  }, []);

  return { theme, setTheme, cycleTheme };
}
