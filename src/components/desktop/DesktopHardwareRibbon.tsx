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

interface DesktopHardwareRibbonProps {
  isScaleStable: boolean;
  scaleNetWeight: number;
  scannerHardwareConnected: boolean;
  isScannerPaused: boolean;
  printerConnected: boolean;
  drawerConnected: boolean;
  onPopDrawer: () => void;
}

/** Compact hardware status ribbon of the desktop POS. */
export const DesktopHardwareRibbon: React.FC<DesktopHardwareRibbonProps> = ({
  isScaleStable,
  scaleNetWeight,
  scannerHardwareConnected,
  isScannerPaused,
  printerConnected,
  drawerConnected,
  onPopDrawer
}) => (
  <div className="px-3 py-1 bg-surface-container border-b border-surface-container-high flex items-center justify-between gap-2 shrink-0 select-none overflow-x-auto text-xs">
    {/* Left: Hardware Peripherals & Live Scale */}
    <div className="flex items-center gap-3 shrink-0">
      {/* Mettler Toledo CS300 Live Scale Indicator */}
      <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-pos-caption shadow-xs">
        <ScaleIcon className="w-3.5 h-3.5 text-secondary shrink-0" />
        <span className="font-bold text-secondary">CS300</span>
        <span className="text-on-surface-variant/60">•</span>
        <span className="font-bold text-primary">{isScaleStable ? 'STABLE' : 'PESÉE'} : {scaleNetWeight.toFixed(3)} kg</span>
      </div>

      {/* Peripherals Status Badges */}
      <div className="flex items-center gap-1.5 text-pos-caption">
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
        <button
          type="button"
          onClick={onPopDrawer}
          className={`flex items-center gap-1 px-2 py-0.5 rounded font-semibold border transition-colors ${
            drawerConnected
              ? 'bg-primary/10 text-primary border-primary/30'
              : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
          }`}
          title="Cliquer pour éjecter le tiroir-caisse"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${drawerConnected ? 'bg-primary' : 'bg-on-surface-variant/50'}`} />
          <span>TIROIR</span>
        </button>
      </div>
    </div>

    {/* Right: keyboard hint instead of duplicate action buttons */}
    <span className="hidden md:block text-pos-caption text-on-surface-variant shrink-0">
      F1 Recherche · F4 Client · F8 Espèces · F12 Valider
    </span>
  </div>
);
