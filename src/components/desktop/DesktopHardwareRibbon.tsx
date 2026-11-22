import React from 'react';
import { Printer } from 'lucide-react';

const ScaleIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3v18" />
    <path d="M6 7l6-4 6 4" />
    <path d="M3 13l3-6 3 6a3 3 0 0 1-6 0z" />
    <path d="M15 13l3-6 3 6a3 3 0 0 1-6 0z" />
  </svg>
);

type InlinePaymentMode = 'CASH' | 'CARD' | 'CREDIT';

interface DesktopHardwareRibbonProps {
  isScaleStable: boolean;
  scaleNetWeight: number;
  scannerHardwareConnected: boolean;
  isScannerPaused: boolean;
  printerConnected: boolean;
  drawerConnected: boolean;
  onPopDrawer: () => void;
  onFocusSearch: () => void;
  onOpenQuickAdd: () => void;
  onOpenPriceLookup: () => void;
  onOpenCustomer: () => void;
  onSelectCash: () => void;
  onSelectCard: () => void;
  onValidate: () => void;
  inlinePaymentMode: InlinePaymentMode;
  cardEnabled: boolean;
  cartLength: number;
}

/** Top peripheral status and function-key ribbon of the desktop POS. */
export const DesktopHardwareRibbon: React.FC<DesktopHardwareRibbonProps> = ({
  isScaleStable,
  scaleNetWeight,
  scannerHardwareConnected,
  isScannerPaused,
  printerConnected,
  drawerConnected,
  onPopDrawer,
  onFocusSearch,
  onOpenQuickAdd,
  onOpenPriceLookup,
  onOpenCustomer,
  onSelectCash,
  onSelectCard,
  onValidate,
  inlinePaymentMode,
  cardEnabled,
  cartLength
}) => (
  <div className="px-3 py-1.5 bg-surface-container border-b border-surface-container-high flex items-center justify-between gap-2 shrink-0 select-none overflow-x-auto text-xs">
    {/* Left: Hardware Peripherals & Live Scale */}
    <div className="flex items-center gap-3 shrink-0">
      {/* Mettler Toledo CS300 Live Scale Indicator */}
      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-pos-caption shadow-xs">
        <ScaleIcon className="w-3.5 h-3.5 text-secondary shrink-0" />
        <span className="font-bold text-secondary">CS300</span>
        <span className="text-on-surface-variant/60">•</span>
        <span className="font-bold text-primary">{isScaleStable ? 'STABLE' : 'PESÉE'} : {scaleNetWeight.toFixed(3)} kg</span>
        <span className="text-pos-badge text-on-surface-variant hidden sm:inline">(Tare: 0.000)</span>
      </div>

      {/* Peripherals Status Badges */}
      <div className="flex items-center gap-2 text-pos-caption">
        {/* Scanner Status */}
        <div
          className={`flex items-center gap-1 px-2 py-0.5 rounded font-semibold border ${
            scannerHardwareConnected
              ? !isScannerPaused
                ? 'bg-primary/10 text-primary border-primary/30'
                : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
              : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
          }`}
          title={scannerHardwareConnected ? (!isScannerPaused ? 'Scanner USB branché' : 'Scanner en pause') : 'Scanner déconnecté'}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${scannerHardwareConnected && !isScannerPaused ? 'bg-primary animate-pulse' : 'bg-on-surface-variant/50'}`} />
          <span>SCAN: {scannerHardwareConnected ? (!isScannerPaused ? 'OK' : 'PAUSE') : 'DISPO'}</span>
        </div>

        {/* Printer 80mm Status */}
        <div
          className={`flex items-center gap-1 px-2 py-0.5 rounded font-semibold border ${
            printerConnected
              ? 'bg-secondary/10 text-secondary border-secondary/30'
              : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
          }`}
          title={printerConnected ? 'Imprimante thermique 80mm prête' : 'Imprimante non détectée'}
        >
          <Printer className="w-3 h-3 text-secondary" />
          <span>TICKET 80 mm</span>
        </div>

        {/* Cash Drawer Status */}
        <div
          onClick={onPopDrawer}
          className={`flex items-center gap-1 px-2 py-0.5 rounded font-semibold border cursor-pointer hover:bg-surface-container-highest transition-colors ${
            drawerConnected
              ? 'bg-primary/10 text-primary border-primary/30'
              : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
          }`}
          title="Cliquer pour éjecter le tiroir-caisse"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${drawerConnected ? 'bg-primary' : 'bg-on-surface-variant/50'}`} />
          <span>TIROIR</span>
        </div>
      </div>
    </div>

    {/* Right: Tactile Function Key Chips */}
    <div className="flex items-center gap-1 text-pos-caption shrink-0 font-medium">
      <button
        type="button"
        onClick={onFocusSearch}
        className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest transition-colors"
      >
        <strong className="text-primary font-mono">[F1]</strong> Vente
      </button>
      <button
        type="button"
        onClick={onOpenQuickAdd}
        className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest transition-colors"
      >
        <strong className="text-primary font-mono">[F2]</strong> Ajout
      </button>
      <button
        type="button"
        onClick={onOpenPriceLookup}
        className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest transition-colors"
      >
        <strong className="text-secondary font-mono">[F3]</strong> Vérif
      </button>
      <button
        type="button"
        onClick={onOpenCustomer}
        className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest transition-colors"
      >
        <strong className="text-primary font-mono">[F4]</strong> Client
      </button>
      <button
        type="button"
        onClick={onSelectCash}
        className={`px-2 py-0.5 rounded border transition-colors ${
          inlinePaymentMode === 'CASH'
            ? 'bg-primary/20 text-primary border-primary font-bold'
            : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest'
        }`}
      >
        <strong className="font-mono">[F8]</strong> Espèces
      </button>
      {cardEnabled && (
        <button
          type="button"
          onClick={onSelectCard}
          className={`px-2 py-0.5 rounded border transition-colors ${
            inlinePaymentMode === 'CARD'
              ? 'bg-secondary/20 text-secondary border-secondary font-bold'
              : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest'
          }`}
        >
          <strong className="font-mono">[F9]</strong> Carte
        </button>
      )}
      <button
        type="button"
        onClick={onValidate}
        disabled={cartLength === 0}
        className="px-2.5 py-0.5 rounded bg-primary-container text-on-primary-container hover:bg-primary border border-primary/40 font-bold transition-all shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <strong className="font-mono">[F12/↵]</strong> Valider
      </button>
    </div>
  </div>
);
