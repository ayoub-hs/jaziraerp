// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { DesktopPos } from './DesktopPos.js';
import type { Product, RegisterSession } from '../../types/index.js';

const session: RegisterSession = {
  id: 'sess-focus',
  session_number: 'SES-20261123-0001',
  counter_name: 'Caisse 01',
  opened_at: '2026-11-23T08:00:00Z',
  opening_cash: 0,
  status: 'OPEN'
};

const product: Product = {
  id: 'prod-focus',
  family_id: null,
  category: 'Test',
  name: 'Produit Focus',
  size_label: '1L',
  barcode: '619999000111',
  stock_quantity: 10,
  low_stock_threshold: 2,
  cost_reference: 1,
  retail_price: 2.5,
  wholesale_price: 2,
  active: 1
};

describe('Desktop POS search focus', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ pos_delivery_enabled: '0', default_delivery_fee: '7.000' })
    })) as any;
  });

  it('focuses search on mount', async () => {
    render(
      <DesktopPos
        products={[product]}
        families={[]}
        customers={[]}
        containerTypes={[]}
        activeSession={session}
        onRefreshData={vi.fn()}
        onPopDrawer={vi.fn()}
        onProcessSale={vi.fn()}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    const input = screen.getByPlaceholderText(/Rechercher ou scanner/i) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('returns focus to search after adding a product', async () => {
    render(
      <DesktopPos
        products={[product]}
        families={[]}
        customers={[]}
        containerTypes={[]}
        activeSession={session}
        onRefreshData={vi.fn()}
        onPopDrawer={vi.fn()}
        onProcessSale={vi.fn()}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    const input = screen.getByPlaceholderText(/Rechercher ou scanner/i) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));

    input.blur();
    fireEvent.change(input, { target: { value: product.barcode! } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(document.activeElement).toBe(input));
  });
});
