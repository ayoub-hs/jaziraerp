// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BundleComponentsModal } from './BundleComponentsModal.js';

const bundle = {
  id: 'bundle-1',
  code: 'SKU-PACK',
  name: 'Pack découverte',
  bundle_mode: 'VIRTUAL'
};

const components = [{
  component_sku_id: 'sku-savon',
  qty_base: 2,
  code: 'SKU-SAVON-1',
  name: 'Savon test',
  variant_label: '1 pc',
  base_uom: 'pc',
  track_stock: 1,
  stock_quantity: 10
}];

const componentModel = {
  id: 'model-savon',
  name: 'Savon test',
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  active: 1,
  skus: [{
    id: 'sku-savon',
    code: 'SKU-SAVON-1',
    name: 'Savon test',
    variant_label: '1 pc',
    base_uom: 'pc',
    track_stock: 1,
    is_sellable: 1,
    retail_price: 2,
    wholesale_price: 2,
    cost_reference: 1,
    stock_quantity: 10,
    active: 1,
    uoms: [],
    barcodes: []
  }]
};

const altModel = {
  id: 'model-alt',
  name: 'Savon alternatif',
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  active: 1,
  skus: [{
    id: 'sku-alt',
    code: 'SKU-ALT',
    name: 'Savon alternatif',
    variant_label: null,
    base_uom: 'pc',
    track_stock: 1,
    is_sellable: 1,
    retail_price: 2,
    wholesale_price: 2,
    cost_reference: 1,
    stock_quantity: 8,
    active: 1,
    uoms: [],
    barcodes: []
  }]
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BundleComponentsModal', () => {
  it('lists components and adds one with its quantity', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.endsWith('/api/catalog-v2/bundles/bundle-1/items') && !options?.method) {
        return json(components);
      }
      if (url.endsWith('/api/catalog-v2/bundles/bundle-1/items') && options?.method === 'POST') {
        return json({ bundle_sku_id: 'bundle-1', component_sku_id: 'sku-savon', qty_base: 2 }, 201);
      }
      if (url.startsWith('/api/catalog-v2/products')) {
        return json([componentModel]);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<BundleComponentsModal bundle={bundle} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('SKU-SAVON-1')).toBeTruthy());
    expect(screen.getByText('2')).toBeTruthy();

    const skuInput = screen.getByRole('combobox', { name: 'Article composant' });
    fireEvent.focus(skuInput);
    const listbox = await screen.findByRole('listbox', { name: 'Article composant' });
    const option = await within(listbox).findByRole('option', { name: /Savon test/ });
    fireEvent.click(option);
    fireEvent.change(screen.getByLabelText('Quantité du composant'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter le composant' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) =>
          String(url).endsWith('/api/catalog-v2/bundles/bundle-1/items') && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      expect(JSON.parse((post as any)[1].body)).toEqual({
        component_sku_id: 'sku-savon',
        qty_base: 3
      });
    });
  });

  it('adds a substitute for a bundle component', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.endsWith('/api/catalog-v2/bundles/bundle-1/items') && !options?.method) {
        return json([components[0]]);
      }
      if (url.endsWith('/api/catalog-v2/bundles/bundle-1/substitutes') && !options?.method) {
        return json([]);
      }
      if (url.endsWith('/api/catalog-v2/bundles/bundle-1/substitutes') && options?.method === 'POST') {
        return json({ id: 'sub-1', priority: 1 }, 201);
      }
      if (url.startsWith('/api/catalog-v2/products')) return json([componentModel, altModel]);
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<BundleComponentsModal bundle={bundle} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('SKU-SAVON-1')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Composant à substituer'), {
      target: { value: 'sku-savon' }
    });
    fireEvent.focus(screen.getByRole('combobox', { name: 'SKU substitut' }));
    const subListbox = await screen.findByRole('listbox', { name: 'SKU substitut' });
    const option = await within(subListbox).findByRole('option', { name: /Savon alternatif/ });
    fireEvent.click(option);
    await waitFor(() => {
      expect((screen.getByRole('button', { name: 'Ajouter le substitut' }) as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter le substitut' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) =>
          String(url).endsWith('/api/catalog-v2/bundles/bundle-1/substitutes') && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      expect(JSON.parse((post as any)[1].body)).toEqual({
        component_sku_id: 'sku-savon',
        substitute_sku_id: 'sku-alt',
        priority: 1
      });
    });
  });

  it('is read-only for an ASSEMBLED bundle', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json([
      { ...components[0], component_sku_id: 'sku-x', code: 'SKU-X' }
    ])) as any);

    render(
      <BundleComponentsModal
        bundle={{ ...bundle, bundle_mode: 'ASSEMBLED' }}
        onClose={vi.fn()}
      />
    );
    await waitFor(() => expect(screen.getByText('SKU-X')).toBeTruthy());
    expect(screen.queryByLabelText('Article composant')).toBeNull();
    expect(screen.queryByLabelText('Retirer SKU-X')).toBeNull();
    expect(screen.getByText(/Bundle assemblé/)).toBeTruthy();
  });
});
