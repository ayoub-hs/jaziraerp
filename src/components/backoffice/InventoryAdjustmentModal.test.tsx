// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InventoryAdjustmentModal } from './InventoryAdjustmentModal.js';

const model = {
  id: 'model-yogurt',
  name: 'Yaourt fraise',
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  active: 1,
  skus: [{
    id: 'sku-yogurt',
    code: 'SKU-YOGURT',
    name: 'Yaourt fraise',
    base_uom: 'pc',
    track_stock: 1,
    is_sellable: 1,
    retail_price: 5,
    wholesale_price: 4,
    cost_reference: 2,
    stock_quantity: 20,
    active: 1,
    uoms: [],
    barcodes: []
  }]
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('InventoryAdjustmentModal', () => {
  it('submits the structured shrinkage reason with the adjustment', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.startsWith('/api/catalog-v2/products')) return json([model]);
      if (url === '/api/inventory/adjust' && options?.method === 'POST') {
        return json({ success: true, new_stock: 17 });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<InventoryAdjustmentModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} />);
    const skuInput = screen.getByRole('combobox', { name: /article/i });
    fireEvent.focus(skuInput);
    const option = await screen.findByRole('option', { name: /Yaourt fraise/ });
    fireEvent.click(option);

    fireEvent.change(screen.getByLabelText('Motif de la perte'), { target: { value: 'DAMAGED' } });
    fireEvent.change(screen.getByPlaceholderText(/Sac déchiré/), { target: { value: 'Carton écrasé' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer l'Ajustement/ }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url === '/api/inventory/adjust' && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      expect(JSON.parse((post as any)[1].body)).toMatchObject({
        item_id: 'sku-yogurt',
        quantity_delta: -1,
        reason_code: 'DAMAGED',
        reason: 'Carton écrasé'
      });
    });
  });
});
