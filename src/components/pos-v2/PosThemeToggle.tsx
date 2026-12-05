import React, { useState } from 'react';
import { Check, Palette, X } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { DEFAULT_POS_THEME, POS_THEMES, posThemeDefinition, type PosTheme } from '../../services/posTheme.js';

interface PosThemeToggleProps {
  theme: PosTheme;
  onSelect: (theme: PosTheme) => void;
  variant?: 'icon' | 'menu';
}

export const PosThemeToggle: React.FC<PosThemeToggleProps> = ({ theme, onSelect, variant = 'icon' }) => {
  const [open, setOpen] = useState(false);
  const current = posThemeDefinition(theme);
  useModalScanPause(open);
  const dialogRef = useDialogA11y<HTMLDivElement>(open, () => setOpen(false));

  const choose = (next: PosTheme) => {
    onSelect(next);
    setOpen(false);
  };

  const trigger = variant === 'menu' ? (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`Thème de la caisse : ${current.label}. Choisir un thème.`}
      className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-surface-container-high px-2 text-xs font-bold"
    >
      <Palette className="h-4 w-4 shrink-0" />
      Thème : {current.label}
    </button>
  ) : (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`Thème de la caisse : ${current.label}. Choisir un thème.`}
      title={`Thème : ${current.label}`}
      className="hidden sm:flex min-w-[36px] min-h-[36px] rounded-lg bg-surface-container items-center justify-center text-on-surface-variant transition-colors"
    >
      <Palette className="h-4 w-4" />
    </button>
  );

  return (
    <>
      {trigger}
      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pos-theme-title"
            data-testid="pos-theme-dialog"
            className="w-full max-h-[90dvh] overflow-y-auto rounded-t-2xl border border-surface-container-highest/60 bg-surface-container p-4 space-y-3 sm:max-w-md sm:rounded-2xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 id="pos-theme-title" className="font-headline font-bold text-base flex items-center gap-2">
                  <Palette className="h-5 w-5 text-primary" /> Thème de la caisse
                </h2>
                <p className="text-[11px] text-on-surface-variant">
                  Le choix reste sur cet appareil. La caisse et le back-office gardent leurs thèmes séparés.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Fermer"
                className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div role="radiogroup" aria-label="Thèmes de la caisse" className="space-y-2">
              {POS_THEMES.map(option => {
                const selected = option.id === theme;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => choose(option.id)}
                    className={`flex w-full min-h-[64px] items-center gap-3 rounded-xl border p-2.5 text-left ${
                      selected
                        ? 'border-primary/60 bg-primary/10'
                        : 'border-surface-container-highest/70 bg-surface-container-low hover:border-primary/40'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-black/20"
                      style={{ backgroundColor: option.surface }}
                    >
                      <span className="h-4 w-4 rounded-full border border-black/10" style={{ backgroundColor: option.accent }} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="text-sm font-bold">{option.label}</span>
                        {option.id === DEFAULT_POS_THEME && (
                          <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-primary">Défaut</span>
                        )}
                      </span>
                      <span className="block text-[11px] text-on-surface-variant">{option.description}</span>
                    </span>
                    {selected && <Check className="h-5 w-5 shrink-0 text-primary" />}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setOpen(false)}
              className="w-full min-h-[44px] rounded-xl bg-surface-container-high font-bold text-xs"
            >
              Fermer
            </button>
          </div>
        </div>
      )}
    </>
  );
};
