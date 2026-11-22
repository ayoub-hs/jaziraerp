import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  HelpCircle,
  Image as ImageIcon,
  Package,
  RefreshCw,
  RotateCcw,
  Usb,
  Wrench
} from 'lucide-react';
import type { PosCapabilities } from '../../hooks/pos/usePosCapabilities.js';

interface PosToolsMenuProps {
  capabilities: PosCapabilities;
  onOpenCamera: () => void;
  onOpenPriceLookup: () => void;
  onOpenCopies: () => void;
  onOpenPacks: () => void;
  onOpenRefunds: () => void;
  onOpenHardware: () => void;
  onRefreshData?: () => void;
  showImages?: boolean;
  onToggleImages?: () => void;
  variant?: 'desktop' | 'mobile';
}

/**
 * Single home for core and module-specific secondary POS actions. Module
 * entries are omitted entirely, never rendered disabled.
 */
export const PosToolsMenu: React.FC<PosToolsMenuProps> = ({
  capabilities,
  onOpenCamera,
  onOpenPriceLookup,
  onOpenCopies,
  onOpenPacks,
  onOpenRefunds,
  onOpenHardware,
  onRefreshData,
  showImages,
  onToggleImages,
  variant = 'desktop'
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  const itemClass = 'w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors text-left';
  const shortcutClass = 'ml-auto text-pos-badge text-on-surface-variant';

  return (
    <div className="relative shrink-0" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex items-center gap-1 font-semibold px-2.5 py-2 rounded-xl text-xs border transition-colors shrink-0 ${
          open
            ? 'bg-surface-container-high text-on-surface border-surface-container-highest'
            : 'bg-surface-container hover:bg-surface-container-high text-on-surface border-surface-container-high'
        }`}
        title="Outils et périphériques"
      >
        <Wrench className="w-3.5 h-3.5 text-on-surface-variant" />
        <span className={variant === 'desktop' ? 'hidden xl:inline' : ''}>Outils</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 z-30 w-60 bg-surface-container-high border border-surface-container-highest rounded-xl shadow-2xl p-1.5 space-y-0.5"
        >
          <button type="button" role="menuitem" onClick={() => run(onOpenCamera)} className={itemClass}>
            <Camera className="w-4 h-4 text-on-surface-variant" />
            Caméra
            <span className={shortcutClass}>Scan</span>
          </button>
          <button type="button" role="menuitem" onClick={() => run(onOpenPriceLookup)} className={itemClass}>
            <HelpCircle className="w-4 h-4 text-secondary" />
            Vérifier prix & stock
            <span className={shortcutClass}>F3</span>
          </button>
          <button type="button" role="menuitem" onClick={() => run(onOpenPacks)} className={itemClass}>
            <Package className="w-4 h-4 text-primary" />
            Packs & lots
            <span className={shortcutClass}>F7</span>
          </button>
          <button type="button" role="menuitem" onClick={() => run(onOpenRefunds)} className={itemClass}>
            <RotateCcw className="w-4 h-4 text-tertiary" />
            Retours & remboursements
            <span className={shortcutClass}>F5</span>
          </button>
          {capabilities.bookshop && (
            <button type="button" role="menuitem" onClick={() => run(onOpenCopies)} className={itemClass}>
              <Copy className="w-4 h-4 text-tertiary" />
              Copies & tirages
              <span className={shortcutClass}>F6</span>
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => run(onOpenHardware)} className={itemClass}>
            <Usb className="w-4 h-4 text-secondary" />
            Périphériques
          </button>
          {onRefreshData && (
            <button type="button" role="menuitem" onClick={() => run(onRefreshData)} className={itemClass}>
              <RefreshCw className="w-4 h-4 text-on-surface-variant" />
              Rafraîchir le catalogue
            </button>
          )}

          {onToggleImages && (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={Boolean(showImages)}
              onClick={() => run(onToggleImages)}
              className={itemClass}
            >
              <ImageIcon className="w-4 h-4 text-on-surface-variant" />
              Photos produits
              {showImages && <Check className="w-3.5 h-3.5 ml-auto text-primary" />}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
