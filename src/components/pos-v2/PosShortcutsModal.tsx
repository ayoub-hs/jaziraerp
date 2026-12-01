import React from 'react';
import { Keyboard, X } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface PosShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHORTCUTS: ReadonlyArray<{ keys: readonly string[]; label: string }> = [
  { keys: ['F1', '/'], label: 'Rechercher ou scanner un article' },
  { keys: ['F2'], label: 'Ajouter un article libre' },
  { keys: ['F3'], label: 'Consulter un prix' },
  { keys: ['F4'], label: 'Choisir un client' },
  { keys: ['Ctrl', 'Entrée'], label: 'Ouvrir l’encaissement' },
  { keys: ['Ctrl', 'Maj', 'Entrée'], label: 'Encaissement rapide en espèces exactes' },
  { keys: ['?'], label: 'Afficher cette aide' }
];

/** Keyboard help for the POS. Opened with `?` or the header keyboard button. */
export const PosShortcutsModal: React.FC<PosShortcutsModalProps> = ({ isOpen, onClose }) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-shortcuts-title"
        data-dialog="pos-shortcuts"
        className="w-full sm:max-w-md max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 id="pos-shortcuts-title" className="font-headline font-bold text-base flex items-center gap-2">
            <Keyboard className="w-5 h-5 text-primary" aria-hidden="true" /> Raccourcis clavier
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <ul className="divide-y divide-surface-container-highest/40">
          {SHORTCUTS.map(shortcut => (
            <li key={shortcut.label} className="flex items-center justify-between gap-3 py-2.5">
              <span className="text-xs font-bold text-on-surface">{shortcut.label}</span>
              <span className="flex shrink-0 items-center gap-1">
                {shortcut.keys.map(key => (
                  <kbd
                    key={key}
                    className="rounded-md border border-surface-container-highest/60 bg-surface-container-lowest px-1.5 py-0.5 font-mono text-[11px] font-bold text-on-surface-variant"
                  >
                    {key}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>

        <p className="text-[11px] text-on-surface-variant">
          Les raccourcis sont inactifs pendant qu’une fenêtre est ouverte. Sur tablette, utilisez les boutons et le menu Outils.
        </p>
      </div>
    </div>
  );
};
