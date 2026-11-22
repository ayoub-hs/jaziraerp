// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { DesktopPos } from './DesktopPos.js';
import type { Product, RegisterSession } from '../../types/index.js';
import { cartDraftStorageKey } from '../../services/cartDraftService.js';

const product: Product = {
  id: 'prod-delivery-1',
  family_id: null,
  category: 'Droguerie',
  name: 'Lessive Livraison 3L',
  size_label: '3L',
  barcode: '619000111222',
  stock_quantity: 20,
  low_stock_threshold: 5,
  cost_reference: 8.000,
  retail_price: 15.000,
  wholesale_price: 12.000,
  active: 1
};

const session: RegisterSession = {
  id: 'sess-delivery-1',
  session_number: 'SES-20261122-0101',
  counter_name: 'Caisse 01',
  opened_at: '2026-11-22T08:00:00Z',
  opening_cash: 100.000,
  status: 'OPEN'
};

function installSettingsFetch(settings: Record<string, string>) {
  global.fetch = vi.fn(async (url: string) => ({
    ok: true,
    json: async () => (url === '/api/settings' ? settings : {})
  })) as any;
}

function renderPos() {
  return render(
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

function addProduct() {
  const searchInput = screen.getByPlaceholderText(/Rechercher ou scanner/i);
  fireEvent.change(searchInput, { target: { value: product.barcode! } });
  fireEvent.keyDown(searchInput, { key: 'Enter' });
}

describe('Desktop POS delivery setting', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('hides the per-sale delivery row when the shop setting is off (default)', async () => {
    installSettingsFetch({ pos_delivery_enabled: '0', default_delivery_fee: '7.000' });
    renderPos();
    addProduct();

    await waitFor(() => expect(screen.getByText(/Sous-total articles/i)).toBeTruthy());
    expect(screen.queryByRole('checkbox', { name: /Livraison/i })).toBeNull();
    expect(screen.queryByText(/Frais de livraison/i)).toBeNull();
  });

  it('shows the per-sale delivery row only when the shop setting is on', async () => {
    installSettingsFetch({ pos_delivery_enabled: '1', default_delivery_fee: '7.000' });
    renderPos();
    addProduct();

    const deliveryToggle = await screen.findByRole('checkbox', { name: /Livraison/i });
    expect(deliveryToggle).toBeTruthy();

    fireEvent.click(deliveryToggle);

    await waitFor(() => {
      expect(screen.getAllByText(/Frais de livraison/i).length).toBeGreaterThan(0);
    });
    expect(screen.getByDisplayValue('7')).toBeTruthy();
  });

  it('drops a delivery line restored from a draft when the setting is off', async () => {
    installSettingsFetch({ pos_delivery_enabled: '0', default_delivery_fee: '7.000' });

    const key = cartDraftStorageKey('DESKTOP_POS', session.id);
    localStorage.setItem(key, JSON.stringify({
      version: 1,
      view: 'DESKTOP_POS',
      session_id: session.id,
      updated_at: new Date().toISOString(),
      customer: null,
      sale_discount: 0,
      items: [
        {
          cart_item_id: 'line-product',
          product_id: product.id,
          name: product.name,
          size_label: product.size_label,
          barcode: product.barcode,
          quantity: 1,
          unit_price: product.retail_price,
          pack_multiplier: 1
        },
        {
          cart_item_id: 'line-delivery',
          product_id: 'quick-delivery-fee',
          name: 'Frais de livraison',
          size_label: '',
          barcode: '',
          quantity: 1,
          unit_price: 7.000,
          pack_multiplier: 1,
          is_quick_add: true
        }
      ]
    }));

    renderPos();

    await waitFor(() => {
      expect(screen.queryByText(/Frais de livraison/i)).toBeNull();
    });
    expect(screen.getAllByText(product.name).length).toBeGreaterThan(0);
  });
});
