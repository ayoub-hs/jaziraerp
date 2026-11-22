import { useEffect, type DependencyList } from 'react';
import { scannerService } from '../../services/hardware/scanner.js';

export interface PosScannerHandlers {
  onScan: (barcode: string) => void;
  onInvalid: (event: { barcode: string; error: string }) => void;
}

/**
 * Scopes the keyboard-wedge listener to the mounted POS and keeps the scan
 * callbacks in sync with the catalog/customer/tab state they close over.
 */
export function usePosScanner(handlers: PosScannerHandlers, deps: DependencyList): void {
  useEffect(() => {
    scannerService.start();
    return () => scannerService.stop();
  }, []);

  useEffect(() => {
    const unsubscribeScan = scannerService.onScan(handlers.onScan);
    const unsubscribeInvalid = scannerService.onInvalidScan(handlers.onInvalid);
    return () => {
      unsubscribeScan();
      unsubscribeInvalid();
    };
    // The caller owns the state dependencies (products, customer, active tab).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
