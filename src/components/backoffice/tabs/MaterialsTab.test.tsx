// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MaterialsTab } from './MaterialsTab.js';
import type { RawMaterial } from '../../../types/index.js';

const material: RawMaterial = {
  id: 'mat-1',
  name: 'Soude Caustique',
  category: 'Chimie',
  unit: 'kg',
  stock_quantity: 12,
  low_stock_threshold: 20,
  latest_purchase_cost: 3.5,
  latest_supplier_name: 'Chimie Plus'
};

function props(overrides: Record<string, unknown> = {}) {
  return {
    materials: [material],
    suppliers: [],
    inventoryAdjustments: [{
      id: 'adj-1',
      date: '2026-11-21T10:00:00Z',
      item_type: 'RAW_MATERIAL',
      item_name: 'Soude Caustique',
      reason: 'Inventaire',
      quantity_delta: -2,
      unit_or_size: 'kg'
    }],
    stockMovements: [{
      id: 'mov-1',
      source: 'PURCHASE',
      date: '2026-11-21T11:00:00Z',
      item_name: 'Soude Caustique',
      reference: 'ACH-001',
      quantity_delta: 10,
      unit: 'kg'
    }],
    onRefreshData: vi.fn(),
    onRefresh: vi.fn(),
    onOpenCategories: vi.fn(),
    onOpenInventoryAdjustment: vi.fn(),
    ...overrides
  };
}

describe('MaterialsTab', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => cleanup());

  it('renders raw materials, low-stock count and both ledgers', () => {
    render(<MaterialsTab {...props()} />);

    expect(screen.getByText('Matières Premières & Emballages')).toBeTruthy();
    expect(screen.getAllByText('Soude Caustique').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('12').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Stock bas (1)')).toBeTruthy();
    expect(screen.getByText("Journal des Ajustements de Stock (1)")).toBeTruthy();
    expect(screen.getByText('Mouvements de Stock — Toutes Sources (1)')).toBeTruthy();
    expect(screen.getByText('ACH-001')).toBeTruthy();
    expect(screen.getByText('-2 kg')).toBeTruthy();
    expect(screen.getByText('+10 kg')).toBeTruthy();
  });

  it('filters materials and opens the edit modal', () => {
    render(<MaterialsTab {...props()} />);

    const search = screen.getByPlaceholderText(/Rechercher matière première/);
    fireEvent.change(search, { target: { value: 'introuvable' } });
    expect(screen.getByText('Aucun résultat pour cette recherche')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'soude' } });
    fireEvent.click(screen.getByRole('button', { name: /Modifier/ }));
    expect(screen.getByText('Modifier la Matière / Emballage')).toBeTruthy();
  });

  it('opens the shared categories and adjustment panels', () => {
    const onOpenCategories = vi.fn();
    const onOpenInventoryAdjustment = vi.fn();
    render(<MaterialsTab {...props({ onOpenCategories, onOpenInventoryAdjustment })} />);

    fireEvent.click(screen.getByRole('button', { name: /Gérer Catégories/ }));
    expect(onOpenCategories).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Ajustement de Stock/ }));
    expect(onOpenInventoryAdjustment).toHaveBeenCalledWith('RAW_MATERIAL');
  });
});
