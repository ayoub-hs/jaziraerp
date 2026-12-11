// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VariantMatrixModal } from './VariantMatrixModal.js';

const product = {
  id: 'prod-ts',
  name: 'T-shirt',
  item_type: 'VARIABLE',
  options: [
    { code: 'SIZE', name: 'Taille', values: [{ id: 'val-s', code: 'S', value: 'S' }, { id: 'val-m', code: 'M', value: 'M' }] },
    { code: 'COLOR', name: 'Couleur', values: [{ id: 'val-red', code: 'RED', value: 'Rouge' }, { id: 'val-blue', code: 'BLUE', value: 'Bleu' }] }
  ],
  skus: [
    { id: 'sku-s-red', code: 'SKU-S-RED', name: 'T-shirt S Rouge', variant_label: 'S / Rouge', retail_price: 10, wholesale_price: 8, stock_quantity: 5, active: 1, option_values: [{ option_code: 'SIZE', value_code: 'S' }, { option_code: 'COLOR', value_code: 'RED' }], barcodes: [{ barcode: '619000000001', is_primary: 1 }] },
    { id: 'sku-s-blue', code: 'SKU-S-BLUE', name: 'T-shirt S Bleu', variant_label: 'S / Bleu', retail_price: 10, wholesale_price: 8, stock_quantity: 3, active: 1, option_values: [{ option_code: 'SIZE', value_code: 'S' }, { option_code: 'COLOR', value_code: 'BLUE' }] },
    { id: 'sku-m-red', code: 'SKU-M-RED', name: 'T-shirt M Rouge', variant_label: 'M / Rouge', retail_price: 11, wholesale_price: 9, stock_quantity: 0, active: 1, option_values: [{ option_code: 'SIZE', value_code: 'M' }, { option_code: 'COLOR', value_code: 'RED' }] }
  ]
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('VariantMatrixModal', () => {
  it('renders the two-option grid and saves changed prices', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/catalog-v2/products/prod-ts' && !options?.method) return json(product);
      if (url === '/api/catalog-v2/products/prod-ts/variant-matrix' && options?.method === 'POST') {
        return json({ batch_id: 'b1', count: 1 });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);
    const onSaved = vi.fn();

    render(<VariantMatrixModal productId="prod-ts" productName="T-shirt" onClose={vi.fn()} onSaved={onSaved} />);
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Taille' })).toBeTruthy());
    expect(screen.getByText('Rouge')).toBeTruthy();
    expect(screen.getByText('Bleu')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Prix détail SKU-S-RED'), { target: { value: '12.5' } });
    fireEvent.change(screen.getByLabelText('Code-barres SKU-S-RED'), { target: { value: '619000000099' } });
    fireEvent.change(screen.getByLabelText('Image SKU-S-RED'), { target: { value: 'https://cdn.example.test/s-red.jpg' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer les prix/ }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(
      ([url, options]: any[]) => url === '/api/catalog-v2/products/prod-ts/variant-matrix' && options?.method === 'POST'
    );
    expect(JSON.parse((post as any)[1].body)).toEqual({
      updates: [{
        sku_id: 'sku-s-red',
        retail_price: 12.5,
        barcode: '619000000099',
        image_url: 'https://cdn.example.test/s-red.jpg'
      }]
    });
  });

  it('renames option values and sends one batch', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/catalog-v2/products/prod-ts' && !options?.method) return json(product);
      if (url === '/api/catalog-v2/products/prod-ts/options/values' && options?.method === 'PUT') {
        return json({ count: 1, values: [{ value_id: 'val-s', value: 'Small' }] });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<VariantMatrixModal productId="prod-ts" productName="T-shirt" onClose={vi.fn()} onSaved={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Taille' })).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Libellé Taille S'), { target: { value: 'Small' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer les libellés/ }));

    await waitFor(() => {
      const put = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url === '/api/catalog-v2/products/prod-ts/options/values' && options?.method === 'PUT'
      );
      expect(put).toBeTruthy();
      expect(JSON.parse((put as any)[1].body)).toEqual({
        values: [{ value_id: 'val-s', value: 'Small' }]
      });
    });
    await waitFor(() => expect(screen.getByText(/1 libellé\(s\) mis à jour/)).toBeTruthy());
  });

  it('edits a 3-option product through the flat variant table', async () => {
    const three = {
      ...product,
      options: [
        product.options[0],
        product.options[1],
        { code: 'FINISH', name: 'Finition', values: [{ id: 'val-mat', code: 'MAT', value: 'Mat' }] }
      ],
      skus: [{
        id: 'sku-three',
        code: 'SKU-THREE',
        name: 'T-shirt S Rouge Mat',
        variant_label: 'S / Rouge / Mat',
        retail_price: 20,
        wholesale_price: 15,
        stock_quantity: 4,
        active: 1,
        option_values: [
          { option_code: 'SIZE', value_code: 'S' },
          { option_code: 'COLOR', value_code: 'RED' },
          { option_code: 'FINISH', value_code: 'MAT' }
        ]
      }]
    };
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/catalog-v2/products/prod-ts' && !options?.method) return json(three);
      if (url === '/api/catalog-v2/products/prod-ts/variant-matrix' && options?.method === 'POST') {
        return json({ batch_id: 'b1', count: 1 });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);
    const onSaved = vi.fn();

    render(<VariantMatrixModal productId="prod-ts" productName="T-shirt" onClose={vi.fn()} onSaved={onSaved} />);
    await waitFor(() => expect(screen.getByText(/3 options/)).toBeTruthy());
    expect(screen.getByText('S / Rouge / Mat')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Prix détail SKU-THREE'), { target: { value: '22' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer les prix/ }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(
      ([url, options]: any[]) => url === '/api/catalog-v2/products/prod-ts/variant-matrix' && options?.method === 'POST'
    );
    expect(JSON.parse((post as any)[1].body)).toEqual({
      updates: [{ sku_id: 'sku-three', retail_price: 22 }]
    });
  });

});
