// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ProductionV2Tab } from './tabs/ProductionV2Tab.js';

const catalogue = [
  {
    id: 'model-dish',
    name: 'Vaisselle Citron',
    stock_role: 'FINISHED',
    skus: [
      { id: 'sku-dish-15l', code: 'DISH-15L', name: 'Vaisselle Citron', variant_label: '1.5L', base_uom: 'L', stock_quantity: 10, stock_role: 'FINISHED' }
    ]
  },
  {
    id: 'model-chemical',
    name: 'Tensioactif',
    stock_role: 'RAW_MATERIAL',
    skus: [
      { id: 'sku-chem', code: 'CHEM-1', name: 'Tensioactif', variant_label: null, base_uom: 'kg', stock_quantity: 50, stock_role: 'RAW_MATERIAL' }
    ]
  }
];

const boms = [
  {
    id: 'bom-dish',
    output_sku_id: 'sku-dish-15l',
    output_qty: 1,
    version: 2,
    active: 1,
    output_sku_code: 'DISH-15L',
    output_sku_name: 'Vaisselle Citron',
    output_variant_label: '1.5L'
  }
];

const batches = [
  {
    id: 'batch-new',
    bom_id: 'bom-dish',
    output_sku_id: 'sku-dish-15l',
    qty_planned: 10,
    qty_produced: 10,
    status: 'DONE',
    bom_version: 2,
    output_sku_code: 'DISH-15L',
    output_sku_name: 'Vaisselle Citron',
    output_variant_label: '1.5L',
    output_base_uom: 'L',
    created_at: '2026-10-21T10:00:00Z'
  }
];

function mockFetch(responses: Record<string, any> = {}) {
  return vi.fn(async (url: string, options?: any) => {
    const key = String(url);
    if (key.startsWith('/api/catalog-v2/products')) return { ok: true, json: async () => responses.catalogue ?? catalogue };
    if (key === '/api/production/boms' && options?.method === 'POST') {
      return responses.createBom ?? { ok: true, json: async () => ({ id: 'bom-new' }) };
    }
    if (key === '/api/production/boms') return { ok: true, json: async () => responses.boms ?? boms };
    if (key === '/api/production/batches' && options?.method === 'POST') {
      return responses.produce ?? { ok: true, json: async () => ({ id: 'batch-produced' }) };
    }
    if (key === '/api/production/batches') return { ok: true, json: async () => responses.batches ?? batches };
    return { ok: false, json: async () => ({ error: 'not found' }) };
  }) as any;
}

describe('Production v2 UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the v2 production history with output unit and BOM version', async () => {
    global.fetch = mockFetch();
    render(<ProductionV2Tab isAdmin />);
    expect((await screen.findAllByText(/Vaisselle Citron/)).length).toBeGreaterThan(0);
    expect(screen.getByText('v2')).toBeTruthy();
    expect(screen.getAllByText(/10 L/).length).toBeGreaterThanOrEqual(2);
  });

  it('shows an empty state when no production exists', async () => {
    global.fetch = mockFetch({ batches: [] });
    render(<ProductionV2Tab isAdmin />);
    expect(await screen.findByText(/Aucune production enregistrée/i)).toBeTruthy();
  });

  it('creates a versioned BOM from the selected output and components', async () => {
    const fetchMock = mockFetch();
    global.fetch = fetchMock;
    render(<ProductionV2Tab isAdmin />);
    await screen.findByText(/Nouvelle nomenclature/i);

    const outputInput = screen.getByRole('combobox', { name: 'SKU de sortie' });
    fireEvent.focus(outputInput);
    const outputList = await screen.findByRole('listbox', { name: 'SKU de sortie' });
    fireEvent.click(await within(outputList).findByRole('option', { name: /Vaisselle Citron/i }));

    const componentInput = screen.getByRole('combobox', { name: 'Composant 1' });
    fireEvent.focus(componentInput);
    const componentList = await screen.findByRole('listbox', { name: 'Composant 1' });
    fireEvent.click(await within(componentList).findByRole('option', { name: /Tensioactif/i }));

    expect((screen.getByRole('combobox', { name: 'SKU de sortie' }) as HTMLInputElement).value).toContain('Vaisselle Citron');
    expect((screen.getByRole('combobox', { name: 'Composant 1' }) as HTMLInputElement).value).toContain('Tensioactif');
    fireEvent.click(screen.getByRole('button', { name: /Créer la nomenclature/i }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find((call: any[]) => call[0] === '/api/production/boms' && call[1]?.method === 'POST');
      expect(post).toBeTruthy();
      const body = JSON.parse(post![1].body);
      expect(body.output_sku_id).toBe('sku-dish-15l');
      expect(body.lines[0].component_sku_id).toBe('sku-chem');
      expect(body.lines[0].qty_base).toBe(1);
    });
  });

  it('launches a production order from a BOM', async () => {
    const fetchMock = mockFetch();
    global.fetch = fetchMock;
    render(<ProductionV2Tab isAdmin />);
    await screen.findByText(/Lancer une production/i);

    // T31 added a location select after the BOM select: pick the BOM select
    // by its options rather than by position.
    const productionSelect = screen.getAllByRole('combobox')
      .find(el => el.tagName === 'SELECT' && [...(el as HTMLSelectElement).options].some(option => option.value === 'bom-dish')) as HTMLSelectElement;
    fireEvent.change(productionSelect, { target: { value: 'bom-dish' } });
    const qtyInput = screen.getByLabelText(/Quantité à produire/i) as HTMLInputElement;
    fireEvent.change(qtyInput, { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: /^Produire$/i }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find((call: any[]) => call[0] === '/api/production/batches' && call[1]?.method === 'POST');
      expect(post).toBeTruthy();
      expect(JSON.parse(post![1].body)).toEqual({ bom_id: 'bom-dish', qty_planned: 25, location_id: 'loc-main' });
    });
  });

  it('displays a server error when production fails', async () => {
    global.fetch = mockFetch({ produce: { ok: false, json: async () => ({ error: 'Stock composant insuffisant' }) } });
    render(<ProductionV2Tab isAdmin />);
    await screen.findByText(/Lancer une production/i);

    const productionSelect = screen.getAllByRole('combobox')
      .find(el => el.tagName === 'SELECT' && [...(el as HTMLSelectElement).options].some(option => option.value === 'bom-dish')) as HTMLSelectElement;
    fireEvent.change(productionSelect, { target: { value: 'bom-dish' } });
    fireEvent.click(screen.getByRole('button', { name: /^Produire$/i }));
    expect(await screen.findByText('Stock composant insuffisant')).toBeTruthy();
  });

  it('disables production actions for a non-admin', async () => {
    global.fetch = mockFetch();
    render(<ProductionV2Tab isAdmin={false} />);
    await screen.findByText(/Lancer une production/i);
    expect((screen.getByRole('button', { name: /^Produire$/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});
