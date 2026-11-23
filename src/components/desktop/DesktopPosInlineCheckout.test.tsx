// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { DesktopPos } from './DesktopPos.js';
import type { Product, RegisterSession, Customer } from '../../types/index.js';
import { clearTaxCatalogCache, refreshTaxCatalog } from '../../services/taxCatalog.js';

describe('DesktopPos Inline Direct Checkout & Hypermarket Layout', () => {
  const dummyProducts: Product[] = [
    {
      id: 'prod-hyper-1',
      family_id: null,
      category: 'Droguerie',
      name: 'Lessive Liquide 3L',
      size_label: '3L',
      barcode: '619123456789',
      stock_quantity: 40,
      low_stock_threshold: 5,
      cost_reference: 8.000,
      retail_price: 15.000,
      wholesale_price: 12.000,
      active: 1
    },
    {
      id: 'prod-hyper-2',
      family_id: null,
      category: 'Alimentaire',
      name: 'Huile d Olive Vierge 1L',
      size_label: '1L',
      barcode: '619987654321',
      stock_quantity: 20,
      low_stock_threshold: 4,
      cost_reference: 18.000,
      retail_price: 25.000,
      wholesale_price: 22.000,
      active: 1
    }
  ];

  const dummySession: RegisterSession = {
    id: 'sess-pos-101',
    session_number: 'SES-20261108-0101',
    counter_name: 'Caisse 01',
    opened_at: '2026-11-08T08:00:00Z',
    opening_cash: 150.000,
    status: 'OPEN'
  };

  const sampleCustomer: Customer = {
    id: 'cust-direct-1',
    name: 'Mohamed Salah',
    phone: '98111222',
    type: 'RETAIL',
    reseller_discount_percent: 0,
    wallet_balance: 0
  };

  beforeEach(async () => {
    localStorage.clear();
    vi.restoreAllMocks();
    clearTaxCatalogCache();
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        default_sale_tax_profile_id: 'profile-19-pos-test',
        profiles: [
          {
            id: 'profile-19-pos-test',
            code: 'SALE_19',
            label: 'Ventes 19%',
            applies_to: 'SALE',
            active: 1,
            components: [
              {
                id: 'vat-19-pos-test',
                code: 'TVA_19',
                label: 'TVA 19%',
                kind: 'VAT',
                calc_type: 'PERCENT',
                rate: 19,
                fixed_amount: null,
                base: 'LINE_GROSS',
                price_includes: 1,
                in_vat_base: 0,
                active: 1
              }
            ]
          }
        ]
      })
    })) as any;
    await refreshTaxCatalog();
  });

  afterEach(() => {
    clearTaxCatalogCache();
    vi.restoreAllMocks();
  });

  it('offers only fast cash and detailed checkout for a non-empty cart', () => {
    localStorage.setItem('aljazira_shop_info', JSON.stringify({
      shop_name: 'Mon Entreprise',
      modules_configured: '1',
      enabled_modules: '[]'
    }));

    render(
      <DesktopPos
        products={dummyProducts}
        families={[]}
        customers={[]}
        containerTypes={[]}
        activeSession={dummySession}
        onRefreshData={vi.fn()}
        onPopDrawer={vi.fn()}
        onProcessSale={vi.fn()}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    // An empty ticket keeps the checkout actions hidden.
    expect(screen.queryByRole('button', { name: /Encaisser espèces/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Paiement détaillé/i })).toBeNull();

    const searchInput = screen.getByPlaceholderText(/Rechercher ou scanner/i);
    fireEvent.change(searchInput, { target: { value: '619123456789' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(screen.getByRole('button', { name: /Encaisser espèces/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Paiement détaillé/i })).toBeTruthy();
    expect(screen.queryByText(/Carte \[F9\]/i)).toBeNull();
    expect(screen.queryByText(/Crédit \[F10\]/i)).toBeNull();
    expect(screen.queryByText(/Chèque\/Traite/i)).toBeNull();
    expect(screen.queryByText(/Reçu:/i)).toBeNull();
  });

  it('does not sell when Space is pressed outside an input', async () => {
    const handleProcessSale = vi.fn().mockResolvedValue({
      sale_id: 'sale-space',
      receipt_number: 'REC-SPACE'
    });

    render(
      <DesktopPos
        products={dummyProducts}
        families={[]}
        customers={[]}
        containerTypes={[]}
        activeSession={dummySession}
        onRefreshData={vi.fn()}
        onPopDrawer={vi.fn()}
        onProcessSale={handleProcessSale}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    const searchInput = screen.getByPlaceholderText(/Rechercher ou scanner/i);
    fireEvent.change(searchInput, { target: { value: '619123456789' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    fireEvent.keyDown(window, { key: ' ' });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(handleProcessSale).not.toHaveBeenCalled();
  });

  it('runs the latest fast-cash handler through F12', async () => {
    const handleProcessSale = vi.fn().mockResolvedValue({
      sale_id: 'sale-f12',
      receipt_number: 'REC-F12'
    });

    render(
      <DesktopPos
        products={dummyProducts}
        families={[]}
        customers={[]}
        containerTypes={[]}
        activeSession={dummySession}
        onRefreshData={vi.fn()}
        onPopDrawer={vi.fn()}
        onProcessSale={handleProcessSale}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    const searchInput = screen.getByPlaceholderText(/Rechercher ou scanner/i);
    fireEvent.change(searchInput, { target: { value: '619123456789' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    fireEvent.keyDown(window, { key: 'F12' });
    await waitFor(() => expect(handleProcessSale).toHaveBeenCalledTimes(1));
  });

  it('keeps hardware status in one Périphériques panel instead of a ribbon', () => {
    render(
      <DesktopPos
        products={dummyProducts}
        families={[]}
        customers={[]}
        containerTypes={[]}
        activeSession={dummySession}
        onRefreshData={vi.fn()}
        onPopDrawer={vi.fn()}
        onProcessSale={vi.fn()}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    expect(screen.queryByText(/CS300/i)).toBeNull();
    expect(screen.queryByText(/TICKET 80 mm/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Outils/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Périphériques/ }));

    expect(screen.getByRole('dialog', { name: /Périphériques/ })).toBeTruthy();
    expect(screen.getByText('Scanner')).toBeTruthy();
    expect(screen.getByText('Imprimante')).toBeTruthy();
    expect(screen.getByText('Tiroir-caisse')).toBeTruthy();
  });

  it('performs exact fast-cash checkout with silent hardware printing and no receipt modal', async () => {
    const handleProcessSale = vi.fn().mockResolvedValue({
      sale_id: 'sale-hyper-001',
      receipt_number: 'REC-20261108-0001'
    });
    const handlePopDrawer = vi.fn();
    const handlePrintReceipt = vi.fn();

    render(
      <DesktopPos
        products={dummyProducts}
        families={[]}
        customers={[sampleCustomer]}
        containerTypes={[]}
        activeSession={dummySession}
        onRefreshData={vi.fn()}
        onPopDrawer={handlePopDrawer}
        onProcessSale={handleProcessSale}
        onPrintReceipt={handlePrintReceipt}
        onPrintInvoice={vi.fn()}
      />
    );

    const searchInput = screen.getByPlaceholderText(/Rechercher ou scanner/i) as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: '619123456789' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(screen.getAllByText(/Lessive Liquide 3L/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Sous-total HT :/i)).toBeTruthy();
    expect(screen.getByText(/TVA \(19%\) :/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Encaisser espèces/i }));

    await waitFor(() => {
      expect(handleProcessSale).toHaveBeenCalledTimes(1);
    });

    const callPayload = handleProcessSale.mock.calls[0][0];
    expect(callPayload.total_ttc).toBe(15.000);
    expect(callPayload.cash_paid).toBe(15.000);
    expect(callPayload.cash_tendered).toBe(15.000);
    expect(callPayload.card_paid ?? 0).toBe(0);

    expect(handlePopDrawer).toHaveBeenCalled();
    expect(handlePrintReceipt).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByText(/Vente #REC-20261108-0001 validée/i)).toBeTruthy();
      expect(screen.getByText(/Ticket imprimé/i)).toBeTruthy();
    });
    expect(screen.queryByText(/RENDU :/i)).toBeNull();
    expect(screen.getByText(/Le ticket est vide/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Ticket$/i }));
    expect(handlePrintReceipt).toHaveBeenCalledWith('sale-hyper-001');
  });

  it('opens the detailed CheckoutModal for card, credit, cheque and mixed tenders', async () => {
    render(
      <DesktopPos
        products={dummyProducts}
        families={[]}
        customers={[]}
        containerTypes={[]}
        activeSession={dummySession}
        onRefreshData={vi.fn()}
        onPopDrawer={vi.fn()}
        onProcessSale={vi.fn()}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    // Add item
    const searchInput = screen.getByPlaceholderText(/Rechercher ou scanner/i) as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: '619123456789' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    fireEvent.click(screen.getByRole('button', { name: /Paiement détaillé/i }));

    // CheckoutModal should now be open
    await waitFor(() => {
      expect(screen.getByText(/Encaisser la Vente/i)).toBeTruthy();
    });
  });
});
