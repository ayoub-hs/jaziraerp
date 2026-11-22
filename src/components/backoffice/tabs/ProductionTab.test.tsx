// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ProductionTab } from './ProductionTab.js';
import type { Formulation, Product, ProductFamily } from '../../../types/index.js';

const family: ProductFamily = {
  id: 'fam-1',
  name: 'Javel',
  category: 'Entretien',
  type: 'MANUFACTURED',
  formulation_id: 'form-1',
  active: 1
};

const product: Product = {
  id: 'prod-1',
  family_id: 'fam-1',
  category: 'Entretien',
  name: 'Javel 5L',
  size_label: '5L',
  size_volume: 5,
  stock_quantity: 10,
  low_stock_threshold: 2,
  cost_reference: 1,
  retail_price: 5,
  wholesale_price: 4,
  active: 1
};

const formulation: Formulation = {
  id: 'form-1',
  name: 'Recette Javel',
  base_volume: 100,
  cost_per_liter: 0.75
};

function props(overrides: Record<string, unknown> = {}) {
  return {
    products: [product],
    families: [family],
    formulations: [formulation],
    materials: [],
    onRefreshData: vi.fn(),
    onRefresh: vi.fn(),
    onOpenBatchCost: vi.fn(),
    onOpenBatchDetail: vi.fn(),
    ...overrides
  };
}

describe('ProductionTab', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => cleanup());

  it('loads production history and renders the recipe/product choices', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url: any) => {
      const u = String(url);
      if (u === '/api/production/batches') {
        return Promise.resolve({
          ok: true,
          json: async () => [{
            id: 'batch-1',
            batch_number: 'LOT-001',
            date: '2026-11-21T10:00:00Z',
            formulation_name: 'Recette Javel',
            target_product_name: 'Javel 5L',
            units_produced: 20,
            cost_per_unit: 1.25,
            total_batch_cost: 25
          }]
        } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${u}`));
    });

    render(<ProductionTab {...props()} />);

    expect(screen.getByText('Assistant de Production par Lots')).toBeTruthy();
    expect(screen.getByText('Recette Javel')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('LOT-001')).toBeTruthy());
    expect(screen.getByText('Javel 5L')).toBeTruthy();
    expect(screen.getByText('25.000 DT')).toBeTruthy();
  });

  it('submits a batch and shows the success cost summary', async () => {
    const onRefreshData = vi.fn();
    const onRefresh = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockImplementation((url: any, opts: any) => {
      const u = String(url);
      if (u === '/api/production/batches' && !opts?.method) {
        return Promise.resolve({ ok: true, json: async () => [] } as any);
      }
      if (u === '/api/production/batches' && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ batch_number: 'LOT-002', total_batch_cost: 12.5, cost_per_unit: 1.25 })
        } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${u}`));
    });

    render(<ProductionTab {...props({ onRefreshData, onRefresh })} />);
    await waitFor(() => expect(screen.getByText('Remplissez le formulaire à gauche pour lancer une production.')).toBeTruthy());

    fireEvent.change(screen.getByLabelText(/Sélectionner la Recette/), { target: { value: 'form-1' } });
    fireEvent.change(screen.getByLabelText(/Article Produit à Réapprovisionner/), { target: { value: 'prod-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Lancer la Production du Lot/ }));

    await waitFor(() => expect(screen.getByText('Lot fabriqué avec succès !')).toBeTruthy());
    expect(screen.getByText('LOT-002')).toBeTruthy();
    expect(screen.getByText('12.500 DT')).toBeTruthy();
    expect(onRefreshData).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('opens the new recipe modal', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] } as any);
    render(<ProductionTab {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Nouvelle Recette/ }));
    expect(screen.getByText('Créer une Formule de Production')).toBeTruthy();
  });
});
