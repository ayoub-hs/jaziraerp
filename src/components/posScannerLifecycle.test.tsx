// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, cleanup, act } from '@testing-library/react';
import { DesktopPos } from './desktop/DesktopPos.js';
import { MobileRegister } from './mobile/MobileRegister.js';
import { scannerService } from '../services/hardware/scanner.js';

const noop = () => {};

function installFetchStub() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({})
    }))
  );
}

const sharedProps = {
  products: [],
  families: [],
  customers: [],
  containerTypes: [],
  activeSession: null,
  onOpenSessionModal: noop,
  onRefreshData: noop,
  onProcessSale: async () => null,
  onPrintReceipt: noop,
  onPrintInvoice: noop,
  onPrintDeliveryNote: noop
};

describe('POS scanner lifecycle', () => {
  beforeEach(() => {
    localStorage.clear();
    scannerService.stop();
    scannerService.resetPause();
    installFetchStub();
  });

  afterEach(() => {
    cleanup();
    scannerService.stop();
    scannerService.resetPause();
    vi.unstubAllGlobals();
  });

  it('keeps the desktop reader attached only while the desktop POS is mounted', async () => {
    let view: ReturnType<typeof render>;
    await act(async () => {
      view = render(<DesktopPos {...sharedProps} onPopDrawer={noop} />);
    });
    expect(scannerService.isAttached()).toBe(true);

    view!.unmount();
    expect(scannerService.isAttached()).toBe(false);
  });

  it('keeps the mobile reader attached only while the mobile register is mounted', async () => {
    let view: ReturnType<typeof render>;
    await act(async () => {
      view = render(<MobileRegister {...sharedProps} />);
    });
    expect(scannerService.isAttached()).toBe(true);

    view!.unmount();
    expect(scannerService.isAttached()).toBe(false);
  });
});
