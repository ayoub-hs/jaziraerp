import React from 'react';
import { Bluetooth, CheckCircle2, Printer, ScanBarcode, Usb, Wallet, X, XCircle } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import type { PosHardwareState } from './usePosHardware.js';

interface PosHardwareModalProps {
  isOpen: boolean;
  onClose: () => void;
  hardware: PosHardwareState;
}

function StatusRow({ ok, label, detail }: { ok: boolean; label: string; detail?: string | null }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 px-3 py-2">
      <span className="flex items-center gap-2 text-sm font-bold">
        {ok ? <CheckCircle2 className="w-4 h-4 text-success" /> : <XCircle className="w-4 h-4 text-on-surface-variant" />}
        {label}
      </span>
      <span className="text-[11px] text-on-surface-variant font-mono truncate max-w-[55%]">{detail || (ok ? 'Connecté' : 'Non détecté')}</span>
    </div>
  );
}

export const PosHardwareModal: React.FC<PosHardwareModalProps> = ({ isOpen, onClose, hardware }) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  if (!isOpen) return null;
  const printerConnected = Boolean(hardware.printerHardwareInfo?.connected)
    || hardware.usbStatus.isConnected
    || hardware.btStatus.isConnected
    || hardware.sppStatus.isConnected;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pos-hardware-title" className="w-full sm:max-w-md max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="pos-hardware-title" className="font-headline font-bold text-base flex items-center gap-2"><Printer className="w-5 h-5 text-primary" /> Périphériques</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"><X className="w-5 h-5" /></button>
        </div>
        <div className="space-y-1.5">
          <StatusRow ok={printerConnected} label="Imprimante" detail={hardware.printerHardwareInfo?.device_name || (hardware.usbStatus.isConnected ? 'WebUSB' : hardware.sppStatus.isConnected ? 'Bluetooth SPP' : hardware.btStatus.isConnected ? 'WebBluetooth' : null)} />
          <StatusRow ok={hardware.drawerConnected} label="Tiroir-caisse" detail={hardware.serialPortInfo} />
          <StatusRow ok={hardware.scannerConnected} label="Scanner" detail={hardware.scannerConnected ? 'Lecteur détecté' : 'Clavier / caméra disponible'} />
        </div>
        {hardware.feedback && <p role="status" className="rounded-xl bg-primary/10 border border-primary/20 px-3 py-2 text-xs font-bold text-primary">{hardware.feedback}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => void hardware.connectPrinter()} disabled={hardware.busy} className="min-h-[44px] rounded-xl bg-surface-container-high font-bold text-xs flex items-center justify-center gap-1 disabled:opacity-50"><Usb className="w-4 h-4" /> Connecter</button>
          <button type="button" onClick={() => void hardware.printTest()} disabled={hardware.busy} className="min-h-[44px] rounded-xl bg-surface-container-high font-bold text-xs flex items-center justify-center gap-1 disabled:opacity-50"><Printer className="w-4 h-4" /> Test</button>
          <button type="button" onClick={() => void hardware.kickDrawer()} disabled={hardware.busy} className="min-h-[44px] rounded-xl bg-surface-container-high font-bold text-xs flex items-center justify-center gap-1 disabled:opacity-50"><Wallet className="w-4 h-4" /> Tiroir</button>
          <span className="min-h-[44px] rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-[10px] text-on-surface-variant flex items-center justify-center gap-1">
            <ScanBarcode className="w-4 h-4" /> Scanner actif
          </span>
        </div>
        <p className="text-[10px] text-on-surface-variant flex items-center gap-1">
          <Bluetooth className="w-3 h-3" /> L’impression utilise WebUSB, Bluetooth SPP ou WebBluetooth selon l’appareil.
        </p>
      </div>
    </div>
  );
};
