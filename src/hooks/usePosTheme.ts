import { useCallback, useEffect, useState } from 'react';
import {
  getPosTheme,
  setPosTheme as persistPosTheme,
  subscribePosTheme,
  type PosTheme
} from '../services/posTheme.js';

export interface UsePosThemeResult {
  theme: PosTheme;
  setTheme: (theme: PosTheme) => void;
  toggleTheme: () => void;
}

export function usePosTheme(): UsePosThemeResult {
  const [theme, setThemeState] = useState<PosTheme>(getPosTheme);

  useEffect(() => subscribePosTheme(setThemeState), []);

  const setTheme = useCallback((next: PosTheme) => {
    setThemeState(persistPosTheme(next));
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState(persistPosTheme(getPosTheme() === 'keycap' ? 'lumina' : 'keycap'));
  }, []);

  return { theme, setTheme, toggleTheme };
}
