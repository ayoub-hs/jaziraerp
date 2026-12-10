// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SkuEditModal } from './SkuEditModal.js';

const sku = {
  id: 'sku-1',
  code: 'SKU-1',
  name: 'Article test',
  base_uom: 'pc',
  track_stock: 1,
  track_lots: 0,
  track_serials: 0,
  min_stock: 2,
  stock_policy: 'ALLOW_NEGATIVE',
  retail_price: 5,
  wholesale_price: 4,
  cost_reference: 2,
  active: 1,
  is_sellable: 1,
  image_url: 'https://cdn.example.test/old.jpg'
};

afterEach(() => vi.unstubAllGlobals());

describe('SkuEditModal', () => {
  it('saves a same-origin or https image URL', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ...sku, image_url: '/uploads/article.jpg' })
    }));
    vi.stubGlobal('fetch', fetchMock as any);
    const onSaved = vi.fn();

    render(<SkuEditModal sku={sku} onClose={vi.fn()} onSaved={onSaved} />);
    const input = screen.getByLabelText(/Image du SKU/);
    expect((input as HTMLInputElement).value).toBe('https://cdn.example.test/old.jpg');

    fireEvent.change(input, { target: { value: '/uploads/article.jpg' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const call = (fetchMock.mock.calls[0] as any[]);
    expect(String(call[0])).toBe('/api/catalog-v2/skus/sku-1');
    expect(JSON.parse(call[1].body)).toMatchObject({ image_url: '/uploads/article.jpg' });
  });

  it('does not preview an unsafe image URL but still submits the field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => sku
    })) as any);

    const { container } = render(<SkuEditModal sku={sku} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Image du SKU/), { target: { value: 'javascript:alert(1)' } });
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('Aperçu')).toBeTruthy();
  });
});
