import React from 'react';
import { Palette } from 'lucide-react';
import type { PosTheme } from '../../services/posTheme.js';

interface PosThemeToggleProps {
  theme: PosTheme;
  onToggle: () => void;
  variant?: 'icon' | 'menu';
}

const THEME_LABELS: Record<PosTheme, string> = {
  lumina: 'Lumina',
  keycap: 'Keycap'
};

export const PosThemeToggle: React.FC<PosThemeToggleProps> = ({ theme, onToggle, variant = 'icon' }) => {
  const currentLabel = THEME_LABELS[theme];
  const nextLabel = theme === 'keycap' ? THEME_LABELS.lumina : THEME_LABELS.keycap;
  const isKeycap = theme === 'keycap';

  if (variant === 'menu') {
    return (
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={isKeycap}
        aria-label={`Thème de la caisse : ${currentLabel}. Passer au thème ${nextLabel}.`}
        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-surface-container-high px-2 text-xs font-bold"
      >
        <Palette className="h-4 w-4 shrink-0" />
        Thème : {currentLabel}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isKeycap}
      aria-label={`Thème de la caisse : ${currentLabel}. Passer au thème ${nextLabel}.`}
      title={`Thème : ${currentLabel} → ${nextLabel}`}
      className={`hidden sm:flex min-w-[36px] min-h-[36px] rounded-lg bg-surface-container items-center justify-center transition-colors ${
        isKeycap ? 'text-primary' : 'text-on-surface-variant'
      }`}
    >
      <Palette className="h-4 w-4" />
    </button>
  );
};
