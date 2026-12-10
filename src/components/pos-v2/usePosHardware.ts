import { useCallback, useEffect, useState } from 'react';
import { webUsbPrinter, type UsbPrinterStatus } from '../../services/hardware/webusb.js';
import { webBluetoothPrinter, type BluetoothPrinterStatus } from '../../services/hardware/webbluetooth.js';
import { nativeSppPrinter, type SppPrinterStatus } from '../../services/hardware/nativeSpp.js';

export interface PosHardwareState {
  printerConnected: boolean;
  drawerConnected: boolean;
  scannerConnected: boolean;
  printerHardwareInfo: { connected: boolean; device_name?: string; driver_type?: string } | null;
  serialPortInfo: string | null;
  usbStatus: UsbPrinterStatus;
  btStatus: BluetoothPrinterStatus;
  sppStatus: SppPrinterStatus;
  busy: boolean;
  feedback: string | null;
  connectPrinter: () => Promise<void>;
  printTest: () => Promise<void>;
  kickDrawer: () => Promise<void>;
}

/** One polling owner for the POS hardware panel and drawer kick. */
export function usePosHardware(): PosHardwareState {
  const [printerConnected, setPrinterConnected] = useState(false);
  const [drawerConnected, setDrawerConnected] = useState(false);
  const [scannerConnected, setScannerConnected] = useState(false);
  const [printerHardwareInfo, setPrinterHardwareInfo] = useState<PosHardwareState['printerHardwareInfo']>(null);
  const [serialPortInfo, setSerialPortInfo] = useState<string | null>(null);
  const [usbStatus, setUsbStatus] = useState<UsbPrinterStatus>(webUsbPrinter.getStatus());
  const [btStatus, setBtStatus] = useState<BluetoothPrinterStatus>(webBluetoothPrinter.getStatus());
  const [sppStatus, setSppStatus] = useState<SppPrinterStatus>(nativeSppPrinter.getStatus());
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const unsubUsb = webUsbPrinter.subscribeStatus(setUsbStatus);
    const unsubBt = webBluetoothPrinter.subscribeStatus(setBtStatus);
    const unsubSpp = nativeSppPrinter.subscribeStatus(setSppStatus);
    return () => {
      unsubUsb();
      unsubBt();
      unsubSpp();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const read = async (url: string) => {
      const res = await fetch(url).catch(() => null);
      return res?.ok ? res.json().catch(() => null) : null;
    };
    const check = async () => {
      const [printer, drawer, scanner] = await Promise.all([
        read('/api/hardware/printer/status'),
        read('/api/hardware/drawer/status'),
        read('/api/hardware/scanner/status')
      ]);
      if (cancelled) return;
      setPrinterHardwareInfo(printer || { connected: false });
      setPrinterConnected(Boolean(printer?.connected));
      setDrawerConnected(Boolean(drawer?.detected));
      setSerialPortInfo(drawer?.port || null);
      setScannerConnected(Boolean(scanner?.connected));
    };
    void check();
    const interval = setInterval(() => void check(), 8000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const connected = printerConnected || usbStatus.isConnected || btStatus.isConnected || sppStatus.isConnected;

  const connectPrinter = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (usbStatus.isSupported && !usbStatus.isConnected) {
        await webUsbPrinter.requestAndConnect();
        setFeedback('Imprimante USB connectée.');
        return;
      }
      if (sppStatus.isSupported && !sppStatus.isConnected) {
        await nativeSppPrinter.autoConnect();
        setFeedback('Imprimante Bluetooth connectée.');
        return;
      }
      if (btStatus.isSupported && !btStatus.isConnected) {
        await webBluetoothPrinter.requestAndConnect();
        setFeedback('Imprimante Bluetooth connectée.');
        return;
      }
      setFeedback(connected ? 'Une imprimante est déjà connectée.' : 'Aucun pilote d’imprimante disponible sur cet appareil.');
    } catch (err: any) {
      if (err?.name !== 'NotFoundError' && !String(err?.message || '').includes('No device selected')) {
        setFeedback(err?.message || 'Échec de connexion à l’imprimante.');
      }
    } finally {
      setBusy(false);
    }
  }, [busy, connected, usbStatus, btStatus, sppStatus]);

  const printTest = useCallback(async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/hardware/printer/print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ test: true })
      });
      const data = await res.json().catch(() => ({}));
      setFeedback(res.ok ? 'Ticket de test envoyé.' : (data.error || 'Erreur d’impression.'));
    } catch (err: any) {
      setFeedback(err?.message || 'Erreur de communication imprimante.');
    } finally {
      setBusy(false);
    }
  }, []);

  const kickDrawer = useCallback(async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/hardware/drawer/kick', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) throw new Error(data.error || 'Impossible d’ouvrir le tiroir.');
      setFeedback('Tiroir-caisse ouvert.');
    } catch (err: any) {
      setFeedback(err?.message || 'Impossible d’ouvrir le tiroir.');
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    printerConnected,
    drawerConnected,
    scannerConnected,
    printerHardwareInfo,
    serialPortInfo,
    usbStatus,
    btStatus,
    sppStatus,
    busy,
    feedback,
    connectPrinter,
    printTest,
    kickDrawer
  };
}
