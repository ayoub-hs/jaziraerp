import { useCallback, useEffect, useState } from 'react';
import { webUsbPrinter, type UsbPrinterStatus } from '../../services/hardware/webusb.js';
import { webBluetoothPrinter, type BluetoothPrinterStatus } from '../../services/hardware/webbluetooth.js';
import { nativeSppPrinter, type SppPrinterStatus } from '../../services/hardware/nativeSpp.js';

export interface HardwareStatus {
  scannerConnected: boolean;
  printerConnected: boolean;
  drawerConnected: boolean;
  serialPortInfo: string | null;
  printerHardwareInfo: { connected: boolean; device_name?: string; driver_type?: string } | null;
  usbStatus: UsbPrinterStatus;
  btStatus: BluetoothPrinterStatus;
  sppStatus: SppPrinterStatus;
  printCooldown: boolean;
  drawerCooldown: boolean;
  drawerKicking: boolean;
  connectPrinter: () => Promise<void>;
  kickDrawer: () => Promise<void>;
}

/**
 * One hardware status/polling owner for the POS. The global header no longer
 * polls or connects peripherals; the POS opens a single Périphériques panel.
 */
export function useHardwareStatus(onPopDrawer?: () => void | Promise<void>): HardwareStatus {
  const [scannerConnected, setScannerConnected] = useState(false);
  const [printerConnected, setPrinterConnected] = useState(false);
  const [drawerConnected, setDrawerConnected] = useState(false);
  const [serialPortInfo, setSerialPortInfo] = useState<string | null>(null);
  const [printerHardwareInfo, setPrinterHardwareInfo] = useState<HardwareStatus['printerHardwareInfo']>(null);
  const [usbStatus, setUsbStatus] = useState<UsbPrinterStatus>(webUsbPrinter.getStatus());
  const [btStatus, setBtStatus] = useState<BluetoothPrinterStatus>(webBluetoothPrinter.getStatus());
  const [sppStatus, setSppStatus] = useState<SppPrinterStatus>(nativeSppPrinter.getStatus());
  const [printCooldown, setPrintCooldown] = useState(false);
  const [drawerCooldown, setDrawerCooldown] = useState(false);
  const [drawerKicking, setDrawerKicking] = useState(false);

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

    const readStatus = async (url: string) => {
      const res = await fetch(url);
      return res && typeof res.json === 'function' ? res.json() : null;
    };

    const checkHardware = async () => {
      const [printer, drawer, scanner] = await Promise.allSettled([
        readStatus('/api/hardware/printer/status'),
        readStatus('/api/hardware/drawer/status'),
        readStatus('/api/hardware/scanner/status')
      ]);

      if (cancelled) return;

      if (printer.status === 'fulfilled') {
        setPrinterHardwareInfo(printer.value);
        setPrinterConnected(Boolean(printer.value?.connected));
      } else {
        setPrinterHardwareInfo({ connected: false });
        setPrinterConnected(false);
      }

      if (drawer.status === 'fulfilled') {
        setDrawerConnected(Boolean(drawer.value?.detected));
        setSerialPortInfo(drawer.value?.port || null);
      } else {
        setDrawerConnected(false);
      }

      if (scanner.status === 'fulfilled') {
        setScannerConnected(Boolean(scanner.value?.connected));
      } else {
        setScannerConnected(false);
      }
    };

    void checkHardware();
    const interval = setInterval(() => void checkHardware(), 8000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const connectPrinter = useCallback(async () => {
    if (printCooldown) return;
    setPrintCooldown(true);
    setTimeout(() => setPrintCooldown(false), 1000);

    if (printerHardwareInfo?.connected) {
      try {
        const res = await fetch('/api/hardware/printer/print', { method: 'POST' });
        if (res.ok) {
          alert("Ticket de test envoyé à l'imprimante.");
        } else {
          const data = await res.json().catch(() => null);
          alert(data?.error || 'Erreur impression');
        }
      } catch (err: any) {
        alert(err?.message || 'Erreur de communication imprimante');
      }
      return;
    }

    if (usbStatus.isSupported && !usbStatus.isConnected) {
      try {
        await webUsbPrinter.requestAndConnect();
      } catch (err: any) {
        if (err?.name !== 'NotFoundError' && !err?.message?.includes('No device selected')) {
          alert(err.message || "Échec de connexion à l'imprimante USB");
        }
      }
      return;
    }

    if (sppStatus.isSupported && !sppStatus.isConnected) {
      try {
        await nativeSppPrinter.autoConnect();
        return;
      } catch (err: any) {
        if (err?.code !== 'NO_BONDED' && err?.code !== 'NOT_NATIVE') {
          alert(err.message || "Échec de connexion à l'imprimante Bluetooth");
          return;
        }
      }
    }

    if (btStatus.isSupported && !btStatus.isConnected) {
      try {
        await webBluetoothPrinter.requestAndConnect();
      } catch (err: any) {
        alert(err.message || "Échec de connexion à l'imprimante Bluetooth");
      }
    }
  }, [printCooldown, printerHardwareInfo, usbStatus, sppStatus, btStatus]);

  const kickDrawer = useCallback(async () => {
    if (drawerCooldown || !onPopDrawer) return;
    setDrawerCooldown(true);
    setDrawerKicking(true);
    try {
      await onPopDrawer();
    } finally {
      setTimeout(() => {
        setDrawerKicking(false);
        setDrawerCooldown(false);
      }, 1000);
    }
  }, [drawerCooldown, onPopDrawer]);

  return {
    scannerConnected,
    printerConnected,
    drawerConnected,
    serialPortInfo,
    printerHardwareInfo,
    usbStatus,
    btStatus,
    sppStatus,
    printCooldown,
    drawerCooldown,
    drawerKicking,
    connectPrinter,
    kickDrawer
  };
}
