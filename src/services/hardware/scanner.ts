/**
 * Global Keyboard Wedge Barcode Scanner Listener.
 * Handheld USB & Bluetooth barcode scanners act as keyboard input devices,
 * typing characters very rapidly (< 50ms per key) and terminating with 'Enter'.
 */

import { validateBarcode, type BarcodeValidationResult } from '../../utils/barcodeValidator.js';

export type BarcodeScanHandler = (barcode: string) => void;
export type BarcodeErrorHandler = (event: { barcode: string; error: string }) => void;

export class KeyboardWedgeScanner {
  private buffer: string = '';
  private lastKeyTime: number = 0;
  private listeners: BarcodeScanHandler[] = [];
  private invalidListeners: BarcodeErrorHandler[] = [];
  private isListening: boolean = false;
  private maxIntervalMs: number = 60; // Max ms between keystrokes for hardware scanner
  private minBarcodeLength: number = 3;
  private pauseCount: number = 0;

  constructor(maxIntervalMs: number = 60) {
    this.maxIntervalMs = maxIntervalMs;
    this.handleKeyDown = this.handleKeyDown.bind(this);
  }

  /**
   * Increment pause counter and drop active buffer. Returns an unpause function
   * for safe, idempotent cleanup when modals close or unmount.
   */
  public pause(): () => void {
    this.pauseCount++;
    this.buffer = '';
    let resumed = false;
    return () => {
      if (!resumed) {
        resumed = true;
        this.resume();
      }
    };
  }

  public resume(): void {
    this.pauseCount = Math.max(0, this.pauseCount - 1);
  }

  public isPaused(): boolean {
    return this.pauseCount > 0;
  }

  public getPauseCount(): number {
    return this.pauseCount;
  }

  public resetPause(): void {
    this.pauseCount = 0;
    this.buffer = '';
  }

  public start(): void {
    if (this.isListening || typeof window === 'undefined') return;
    window.addEventListener('keydown', this.handleKeyDown);
    this.isListening = true;
  }

  public stop(): void {
    if (!this.isListening || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.handleKeyDown);
    this.isListening = false;
    this.buffer = '';
  }

  /** True while the global keydown listener is attached. */
  public isAttached(): boolean {
    return this.isListening;
  }

  public onScan(callback: BarcodeScanHandler): () => void {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter(l => l !== callback);
    };
  }

  public onInvalidScan(callback: BarcodeErrorHandler): () => void {
    this.invalidListeners.push(callback);
    return () => {
      this.invalidListeners = this.invalidListeners.filter(l => l !== callback);
    };
  }

  public handleKeyDown(e: KeyboardEvent): void {
    if (this.isPaused()) {
      this.buffer = '';
      return;
    }

    const target = e.target as HTMLElement | null;
    const isInput = target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT'
    );

    // If focused on an input that isn't designated for barcode scanning, ignore manual typing
    if (isInput && !target.hasAttribute('data-scanner-input')) {
      return;
    }

    const now = Date.now();
    const diff = now - this.lastKeyTime;
    this.lastKeyTime = now;

    // If interval exceeded, reset buffer
    if (diff > this.maxIntervalMs && this.buffer.length > 0) {
      this.buffer = '';
    }

    if (e.key === 'Enter') {
      if (e.defaultPrevented) {
        this.buffer = '';
        return;
      }
      if (this.buffer.length >= this.minBarcodeLength) {
        const barcode = this.buffer.trim();
        this.buffer = '';
        const validation = validateBarcode(barcode);
        if (validation.isValid) {
          this.notify(barcode);
        } else {
          this.notifyInvalid(barcode, validation.error || 'Code-barres invalide');
        }
        e.preventDefault();
      }
      this.buffer = '';
      return;
    }

    // Only append printable single characters
    if (e.key.length === 1) {
      this.buffer += e.key;
    }
  }

  /**
   * Directly simulate barcode scan (useful for camera scanner and testing)
   */
  public triggerScan(barcode: string): void {
    if (this.isPaused()) {
      return;
    }
    if (barcode && barcode.length >= this.minBarcodeLength) {
      const clean = barcode.trim();
      const validation = validateBarcode(clean);
      if (validation.isValid) {
        this.notify(clean);
      } else {
        this.notifyInvalid(clean, validation.error || 'Code-barres invalide');
      }
    }
  }

  private notify(barcode: string): void {
    for (const listener of this.listeners) {
      try {
        listener(barcode);
      } catch (err) {
        console.warn('[Scanner] Error in listener callback:', err);
      }
    }
  }

  private notifyInvalid(barcode: string, error: string): void {
    for (const listener of this.invalidListeners) {
      try {
        listener({ barcode, error });
      } catch (err) {
        console.warn('[Scanner] Error in invalid listener callback:', err);
      }
    }
  }
}

export const scannerService = new KeyboardWedgeScanner();
