import React from 'react';
import { Archive, Bluetooth, Printer, ScanBarcode, Usb, X } from 'lucide-react';
import type { HardwareStatus } from '../../hooks/pos/useHardwareStatus.js';

interface HardwareStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  hardware: HardwareStatus;
}

const StatusDot: React.FC<{ active: boolean }> = ({ active }) => (
  <span className={`inline-block w-2 h-2 rounded-full ${active ? 'bg-primary' : 'bg-on-surface-variant/40'}`} />
);

/** Single POS surface for scanner, printer and cash-drawer status and setup. */
export const HardwareStatusModal: React.FC<HardwareStatusModalProps> = ({ isOpen, onClose, hardware }) => {
  if (!isOpen) return null;

  const printerLabel = hardware.printerHardwareInfo?.connected
    ? 'Imprimante directe prête'
    : hardware.usbStatus.isConnected
    ? 'Imprimante USB connectée'
    : hardware.btStatus.isConnected || hardware.sppStatus.isConnected
    ? 'Imprimante Bluetooth connectée'
    : 'Aucune imprimante connectée';

  const printerActive = hardware.printerHardwareInfo?.connected
    || hardware.usbStatus.isConnected
    || hardware.btStatus.isConnected
    || hardware.sppStatus.isConnected;

  return (
    <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-md flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="hardware-modal-title"
        className="bg-surface-container rounded-2xl border border-surface-container-highest/60 shadow-2xl w-full max-w-sm p-5 space-y-4 text-on-surface"
      >
        <div className="flex items-center justify-between">
          <h2 id="hardware-modal-title" className="text-sm font-headline font-bold text-on-surface">
            Périphériques
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-low px-3 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <ScanBarcode className="w-4 h-4 text-primary shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold">Scanner</div>
                <div className="text-pos-caption text-on-surface-variant truncate">
                  {hardware.scannerConnected ? 'Lecteur USB détecté' : 'Saisie manuelle ou caméra'}
                </div>
              </div>
            </div>
            <StatusDot active={hardware.scannerConnected} />
          </div>

          <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-low px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {hardware.usbStatus.isConnected ? (
                  <Usb className="w-4 h-4 text-secondary shrink-0" />
                ) : (
                  <Printer className="w-4 h-4 text-secondary shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold">Imprimante</div>
                  <div className="text-pos-caption text-on-surface-variant truncate">
                    {printerLabel}
                  </div>
                </div>
              </div>
              <StatusDot active={printerActive} />
            </div>
            <button
              type="button"
              onClick={() => void hardware.connectPrinter()}
              disabled={hardware.printCooldown}
              className="w-full min-h-[40px] rounded-lg border border-surface-container-highest bg-surface-container-high hover:bg-surface-bright disabled:opacity-50 text-xs font-bold transition-colors flex items-center justify-center gap-1.5"
            >
              {hardware.printerHardwareInfo?.connected ? (
                <>
                  <Printer className="w-3.5 h-3.5 text-primary" />
                  Tester l'imprimante
                </>
              ) : hardware.usbStatus.isSupported ? (
                <>
                  <Usb className="w-3.5 h-3.5 text-secondary" />
                  Connecter l'imprimante USB
                </>
              ) : (
                <>
                  <Bluetooth className="w-3.5 h-3.5 text-secondary" />
                  Associer une imprimante
                </>
              )}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-low px-3 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Archive className="w-4 h-4 text-tertiary shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold">Tiroir-caisse</div>
                <div className="text-pos-caption text-on-surface-variant truncate">
                  {hardware.drawerConnected ? 'Tiroir détecté' : 'Non détecté'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void hardware.kickDrawer()}
              disabled={hardware.drawerCooldown}
              className="min-h-[36px] px-3 rounded-lg border border-surface-container-highest bg-surface-container-high hover:bg-surface-bright disabled:opacity-50 text-xs font-bold transition-colors"
            >
              {hardware.drawerKicking ? 'Ouvert' : 'Ouvrir'}
            </button>
          </div>
        </div>

        <p className="text-pos-caption text-on-surface-variant">
          Les statuts se rafraîchissent automatiquement toutes les 8 secondes.
        </p>
      </div>
    </div>
  );
};
