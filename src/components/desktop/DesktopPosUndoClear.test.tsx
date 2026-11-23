// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { DesktopPos } from './DesktopPos.js';
import type { Product, RegisterSession } from '../../types/index.js';

const session: RegisterSession = {
  id: 'sess-undo',
  session_number: 'SES-20261123-0002',
  counter_name: 'Caisse 01',
  opened_at: '2026-11-23T08:00:00Z',
  opening_cash: 0,
  status: 'OPEN'
};

const product: Product = {
  id: 'prod-undo',
  family_id: null,
  category: 'Test',
  name: 'Produit Undo',
  size_label: '1L',
  barcode: '619999000222',
  stock_quantity: 10,
  low_stock_threshold: 2,
  cost_reference: 1,
  retail_price: 2.5,
  wholesale_price: 2,
  active: 1
};

function renderPos() {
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
}

describe('Desktop POS clear-cart undo', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ pos_delivery_enabled: '0', default_delivery_fee: '7.000' })
    })) as any;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('clears immediately with an undo toast instead of window.confirm', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => true);
    renderPos();

    const input = screen.getByPlaceholderText(/Rechercher ou scanner/i);
    fireEvent.change(input, { target: { value: product.barcode! } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(document.querySelectorAll('.cart-row')).toHaveLength(1));

    fireEvent.click(screen.getByTitle('Vider le panier'));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(document.querySelectorAll('.cart-row')).toHaveLength(0);
    expect(screen.getByText('Panier vidé')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(document.querySelectorAll('.cart-row')).toHaveLength(1));
  });
});
