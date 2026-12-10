// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BulkSkuModal } from './BulkSkuModal.js';

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('BulkSkuModal', () => {
  it('sends only the applied fields for the selected SKUs', async () => {
    const fetchMock = vi.fn(async () => json({ count: 2, sku_ids: ['s1', 's2'] }));
    vi.stubGlobal('fetch', fetchMock as any);
    const onApplied = vi.fn();

    render(<BulkSkuModal skuIds={['s1', 's2']} onClose={vi.fn()} onApplied={onApplied} />);
    expect(screen.getByText('Modifier 2 SKU')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Appliquer le suivi des lots'));
    fireEvent.click(screen.getByLabelText('Activer le suivi des lots'));
    fireEvent.click(screen.getByLabelText('Appliquer la politique de stock'));
    fireEvent.change(screen.getByLabelText('Politique de stock groupée'), { target: { value: 'BLOCK' } });
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));

    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    const call = fetchMock.mock.calls[0] as any[];
    expect(String(call[0])).toBe('/api/catalog-v2/skus/bulk-update');
    expect(JSON.parse(call[1].body)).toEqual({
      sku_ids: ['s1', 's2'],
      track_lots: 1,
      stock_policy: 'BLOCK'
    });
  });

  it('refuses to submit without a chosen field', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock as any);

    render(<BulkSkuModal skuIds={['s1']} onClose={vi.fn()} onApplied={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    await waitFor(() => expect(screen.getByText(/Choisissez au moins un champ/)).toBeTruthy());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
