// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ShrinkagePanel } from './ShrinkagePanel.js';

const body = {
  from: '2026-12-01',
  to: '2026-12-10',
  summary: {
    count: 1,
    quantity: 3,
    value: 6,
    by_code: [{
      reason_code: 'DAMAGED',
      label: 'Casse / endommagé',
      quantity: 3,
      value: 6,
      count: 1
    }]
  },
  rows: [{
    id: 'adj-1',
    date: '2026-12-05',
    sku_id: 'sku-yogurt',
    sku_code: 'SKU-YOGURT',
    sku_name: 'Yaourt fraise',
    product_name: 'Yaourt fraise',
    quantity: 3,
    value: 6,
    reason_code: 'DAMAGED',
    reason_label: 'Casse / endommagé',
    reason: 'Carton écrasé'
  }]
};

afterEach(() => vi.unstubAllGlobals());

describe('ShrinkagePanel', () => {
  it('renders the loss summary, reason breakdown and rows', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => body
    })) as any);

    render(<ShrinkagePanel />);
    await waitFor(() => expect(screen.getByText('Carton écrasé')).toBeTruthy());
    expect(screen.getAllByText('6.000 DT').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Casse / endommagé').length).toBeGreaterThan(0);
    expect(screen.getByText('-3')).toBeTruthy();
    expect(screen.getByText('SKU-YOGURT')).toBeTruthy();
  });
});
