// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { KeyboardWedgeScanner } from './scanner.js';

describe('Keyboard Wedge Barcode Scanner Service', () => {
  it('detects rapid keystrokes terminating in Enter as a barcode scan', () => {
    const scanner = new KeyboardWedgeScanner(50);
    const mockCallback = vi.fn();
    scanner.onScan(mockCallback);

    // Simulate hardware scanner sending "619000100101" within 10ms per stroke
    const barcode = '619000100101';
    for (const char of barcode) {
      scanner.handleKeyDown({
        key: char,
        target: { tagName: 'BODY' } as unknown as HTMLElement,
        preventDefault: vi.fn()
      } as unknown as KeyboardEvent);
    }

    // Terminating Enter
    scanner.handleKeyDown({
      key: 'Enter',
      target: { tagName: 'BODY' } as unknown as HTMLElement,
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent);

    expect(mockCallback).toHaveBeenCalledTimes(1);
    expect(mockCallback).toHaveBeenCalledWith('619000100101');
  });

  it('allows manual triggerScan programmatically (e.g. from Camera Scanner)', () => {
    const scanner = new KeyboardWedgeScanner();
    const mockCallback = vi.fn();
    scanner.onScan(mockCallback);

    scanner.triggerScan('619999888777');
    expect(mockCallback).toHaveBeenCalledWith('619999888777');
  });

  it('drops buffer and does NOT fire onScan if e.defaultPrevented is true on Enter (POS-01)', () => {
    const scanner = new KeyboardWedgeScanner(50);
    const mockCallback = vi.fn();
    scanner.onScan(mockCallback);

    // Simulate input with data-scanner-input where user/scanner types barcode
    const inputElement = {
      tagName: 'INPUT',
      hasAttribute: (attr: string) => attr === 'data-scanner-input'
    } as unknown as HTMLElement;

    const barcode = '619000100101';
    for (const char of barcode) {
      scanner.handleKeyDown({
        key: char,
        target: inputElement,
        defaultPrevented: false,
        preventDefault: vi.fn()
      } as unknown as KeyboardEvent);
    }

    // Input's onKeyDown handles Enter and calls e.preventDefault()
    scanner.handleKeyDown({
      key: 'Enter',
      target: inputElement,
      defaultPrevented: true,
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent);

    // Scanner should NOT fire onScan because input already handled it
    expect(mockCallback).not.toHaveBeenCalled();

    // Next scan outside an input should fire normally without old buffer residue
    for (const char of '619999999999') {
      scanner.handleKeyDown({
        key: char,
        target: { tagName: 'BODY' } as unknown as HTMLElement,
        defaultPrevented: false,
        preventDefault: vi.fn()
      } as unknown as KeyboardEvent);
    }
    scanner.handleKeyDown({
      key: 'Enter',
      target: { tagName: 'BODY' } as unknown as HTMLElement,
      defaultPrevented: false,
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent);

    expect(mockCallback).toHaveBeenCalledTimes(1);
    expect(mockCallback).toHaveBeenCalledWith('619999999999');
  });

  it('detaches the global keydown listener on stop and can restart', () => {
    const scanner = new KeyboardWedgeScanner(60);
    const received: string[] = [];
    scanner.onScan(code => received.push(code));

    const scan = (barcode: string) => {
      for (const char of barcode) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: char }));
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    };

    expect(scanner.isAttached()).toBe(false);
    scanner.start();
    expect(scanner.isAttached()).toBe(true);

    scan('619000100101');
    expect(received).toEqual(['619000100101']);

    // Unmounting the POS must detach the listener, not only unsubscribe callbacks.
    scanner.stop();
    expect(scanner.isAttached()).toBe(false);
    scan('619000100102');
    expect(received).toEqual(['619000100101']);

    scanner.start();
    expect(scanner.isAttached()).toBe(true);
    scan('619000100103');
    expect(received).toEqual(['619000100101', '619000100103']);
    scanner.stop();
  });

  it('manages pause/resume counter correctly and ignores scans while paused (Batch 2 Item A1)', () => {
    const scanner = new KeyboardWedgeScanner(50);
    const mockCallback = vi.fn();
    scanner.onScan(mockCallback);

    expect(scanner.isPaused()).toBe(false);
    expect(scanner.getPauseCount()).toBe(0);

    // Pause first modal
    const unpause1 = scanner.pause();
    expect(scanner.isPaused()).toBe(true);
    expect(scanner.getPauseCount()).toBe(1);

    // Pause second nested modal
    const unpause2 = scanner.pause();
    expect(scanner.isPaused()).toBe(true);
    expect(scanner.getPauseCount()).toBe(2);

    // Scans are ignored while paused (both key strokes and triggerScan)
    scanner.triggerScan('619000100101');
    expect(mockCallback).not.toHaveBeenCalled();

    for (const char of '619000100101') {
      scanner.handleKeyDown({
        key: char,
        target: { tagName: 'BODY' } as unknown as HTMLElement,
        defaultPrevented: false,
        preventDefault: vi.fn()
      } as unknown as KeyboardEvent);
    }
    scanner.handleKeyDown({
      key: 'Enter',
      target: { tagName: 'BODY' } as unknown as HTMLElement,
      defaultPrevented: false,
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent);

    expect(mockCallback).not.toHaveBeenCalled();

    // Close second modal
    unpause2();
    expect(scanner.isPaused()).toBe(true);
    expect(scanner.getPauseCount()).toBe(1);

    // Idempotent unpause does not decrement twice
    unpause2();
    expect(scanner.getPauseCount()).toBe(1);

    // Close first modal
    unpause1();
    expect(scanner.isPaused()).toBe(false);
    expect(scanner.getPauseCount()).toBe(0);

    // Resume when count is 0 does not go negative
    scanner.resume();
    expect(scanner.getPauseCount()).toBe(0);

    // Now scans succeed normally
    scanner.triggerScan('619000100101');
    expect(mockCallback).toHaveBeenCalledTimes(1);
    expect(mockCallback).toHaveBeenCalledWith('619000100101');
  });
});

