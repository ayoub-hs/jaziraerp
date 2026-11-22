import React from 'react';
import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { useTheme } from '../../../../hooks/useTheme.js';
import type { ThemeMode } from '../../../../services/theme.js';

const OPTIONS: Array<{
  mode: ThemeMode;
  label: string;
  description: string;
  icon: typeof Sun;
  preview: [string, string, string];
}> = [
  {
    mode: 'dark',
    label: 'Sombre',
    description: 'Lumina Midnight — thème par défaut de la caisse.',
    icon: Moon,
    preview: ['#0b1326', '#222a3d', '#4edea3']
  },
  {
    mode: 'light',
    label: 'Clair',
    description: 'Surfaces claires, accent émeraude, meilleure lisibilité en plein jour.',
    icon: Sun,
    preview: ['#f6f8fb', '#d9e2ec', '#0f8a5f']
  },
  {
    mode: 'system',
    label: 'Système',
    description: 'Suit automatiquement le thème clair/sombre du poste.',
    icon: Monitor,
    preview: ['#0b1326', '#f6f8fb', '#10b981']
  }
];

export const AppearanceSettingsPanel: React.FC = () => {
  const { mode, resolved, setMode } = useTheme();

  return (
    <section className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-5">
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
          <Palette className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-base font-black text-on-surface">Apparence</h2>
          <p className="text-xs text-on-surface-variant font-medium mt-0.5">
            Thème de l'interface pour ce terminal. La préférence est locale et ne modifie pas les autres caisses.
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {OPTIONS.map(option => {
          const Icon = option.icon;
          const selected = mode === option.mode;
          return (
            <button
              key={option.mode}
              type="button"
              onClick={() => setMode(option.mode)}
              aria-pressed={selected}
              className={`relative text-left rounded-2xl border p-4 transition-all btn-tactile ${
                selected
                  ? 'border-primary bg-primary/10 shadow-[0_0_20px_rgba(16,185,129,0.18)]'
                  : 'border-surface-container-highest/60 bg-surface-container-low hover:border-primary/40 hover:bg-surface-container'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                  selected ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface-variant'
                }`}>
                  <Icon className="w-4 h-4" />
                </div>
                {selected && <Check className="w-4 h-4 text-primary" />}
              </div>
              <div className="mt-3 text-sm font-bold text-on-surface">{option.label}</div>
              <div className="mt-1 text-pos-badge text-on-surface-variant leading-snug">{option.description}</div>
              <div className="mt-3 flex items-center gap-1.5" aria-hidden="true">
                {option.preview.map((color, index) => (
                  <span
                    key={index}
                    className="w-6 h-3 rounded-full border border-outline-variant/40"
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </button>
          );
        })}
      </div>
      <p className="text-pos-badge text-on-surface-variant/80">
        Thème actif : <strong className="text-on-surface">{resolved === 'dark' ? 'sombre' : 'clair'}</strong>
        {mode === 'system' ? ' (système)' : ''}. Vous pouvez changer de thème à tout moment.
      </p>
    </section>
  );
};
