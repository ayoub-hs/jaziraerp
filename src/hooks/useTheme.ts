import { useCallback, useEffect, useState } from 'react';
import {
  getThemeSnapshot,
  setThemeMode as persistThemeMode,
  subscribeTheme,
  type ResolvedTheme,
  type ThemeMode
} from '../services/theme.js';

export interface UseThemeResult {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
}

export function useTheme(): UseThemeResult {
  const [snapshot, setSnapshot] = useState(getThemeSnapshot);

  useEffect(() => subscribeTheme(setSnapshot), []);

  const setMode = useCallback((mode: ThemeMode) => {
    setSnapshot(persistThemeMode(mode));
  }, []);

  return { mode: snapshot.mode, resolved: snapshot.resolved, setMode };
}
