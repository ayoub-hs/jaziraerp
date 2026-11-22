// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { CatalogTab } from './CatalogTab.js';
import type { Product, ProductFamily } from '../../../types/index.js';

const family: ProductFamily = {
  id: 'fam-1',
  name: 'Entretien',
  category: 'Entretien',
  type: 'RESALE',
  active: 1
};

const javel: Product = {
  id: 'prod-1',
  family_id: 'fam-1',
  category: 'Entretien',
  name: 'Javel 5L',
  size_label: '5L',
  barcode: '619000000001',
  stock_quantity: 12,
  low_stock_threshold: 5,
  cost_reference: 2,
  retail_price: 5,
  wholesale_price: 4,
  active: 1
};

const savon: Product = {
  id: 'prod-2',
  family_id: 'fam-1',
  category: 'Entretien',
  name: 'Savon Liquide',
  size_label: '1L',
  barcode: '619000000002',
  stock_quantity: 2,
  low_stock_threshold: 5,
  cost_reference: 1,
  retail_price: 3,
  wholesale_price: 2,
  active: 0
};

function props(overrides: Record<string, unknown> = {}) {
  return {
    shopName: 'Mon Entreprise',
    products: [javel],
    families: [family],
    formulations: [],
    containerTypes: [],
    onRefreshData: vi.fn(),
    onOpenCategories: vi.fn(),
    onOpenBatchCost: vi.fn(),
    onOpenInventoryAdjustment: vi.fn(),
    ...overrides
  };
}

describe('CatalogTab', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => cleanup());

  it('renders stock KPIs and filters the product table', () => {
    render(<CatalogTab {...props()} />);

    expect(screen.getByText('Inventaire & Catalogue')).toBeTruthy();
    expect(screen.getByText('Javel 5L')).toBeTruthy();
    expect(screen.getByText('24.000 DT')).toBeTruthy();
    expect(screen.getByText('0 rupture(s)')).toBeTruthy();

    const search = screen.getByPlaceholderText(/Rechercher produit/);
    fireEvent.change(search, { target: { value: 'introuvable' } });
    expect(screen.getByText('Aucun résultat pour cette recherche')).toBeTruthy();
  });

  it('loads inactive SKUs only when the Inactifs filter is enabled', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url: any) => {
      const u = String(url);
      if (u === '/api/products?active=all') {
        return Promise.resolve({ ok: true, json: async () => [javel, savon] } as any);
      }
      if (u === '/api/products/families?active=all') {
        return Promise.resolve({ ok: true, json: async () => [family] } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${u}`));
    });

    render(<CatalogTab {...props()} />);
    expect(screen.queryByText('Savon Liquide')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Inactifs/ }));
    await waitFor(() => expect(screen.getByText('Savon Liquide')).toBeTruthy());
    expect(fetchSpy).toHaveBeenCalledWith('/api/products?active=all');
  });

  it('opens the shared category and cost panels from the header', () => {
    const onOpenCategories = vi.fn();
    const onOpenBatchCost = vi.fn();
    const onOpenInventoryAdjustment = vi.fn();
    render(<CatalogTab {...props({ onOpenCategories, onOpenBatchCost, onOpenInventoryAdjustment })} />);

    fireEvent.click(screen.getByRole('button', { name: /Catégories/ }));
    expect(onOpenCategories).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Tailles & Coûts/ }));
    expect(onOpenBatchCost).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Ajustement Stock/ }));
    expect(onOpenInventoryAdjustment).toHaveBeenCalledWith('PRODUCT');
  });
});
