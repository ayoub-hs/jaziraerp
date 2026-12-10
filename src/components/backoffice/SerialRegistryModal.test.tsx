// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SerialRegistryModal } from './SerialRegistryModal.js';

const sku = { id: 'sku-phone', code: 'SKU-PHONE', name: 'Téléphone' };

const serials = [
  {
    id: 's1',
    sku_id: 'sku-phone',
    serial_number: '356789012345678',
    status: 'IN_STOCK',
    warranty_until: '2027-06-30',
    sold_at: null
  },
  {
    id: 's2',
    sku_id: 'sku-phone',
    serial_number: '356789012345679',
    status: 'SOLD',
    warranty_until: null,
    sold_at: '2026-12-01T10:00:00.000Z'
  }
];

afterEach(() => vi.unstubAllGlobals());

describe('SerialRegistryModal', () => {
  it('lists serials with their status and lets an admin add one', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.startsWith('/api/inventory/serials?') && !options?.method) {
        return { ok: true, status: 200, json: async () => serials };
      }
      if (url === '/api/inventory/serials' && options?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ id: 's3' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<SerialRegistryModal sku={sku} canEdit onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('356789012345678')).toBeTruthy());
    expect(screen.getByText('356789012345679')).toBeTruthy();
    expect(screen.getAllByText('En stock').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Vendu').length).toBeGreaterThan(0);
    expect(screen.getByText('2026-12-01')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Nouveau numéro de série'), {
      target: { value: ' 356789012345680 ' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Ajouter/ }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, options]: any[]) => options?.method === 'POST');
      expect(post).toBeTruthy();
      const body = JSON.parse((post as any)[1].body);
      expect(body).toMatchObject({
        sku_id: 'sku-phone',
        serial_number: '356789012345680',
        status: 'IN_STOCK'
      });
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Nouveau numéro de série')).toHaveProperty('value', '');
    });
  });

  it('changes an editable serial status through the API', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.startsWith('/api/inventory/serials?') && !options?.method) {
        return { ok: true, status: 200, json: async () => [serials[0]] };
      }
      if (url === '/api/inventory/serials/s1' && options?.method === 'PUT') {
        return { ok: true, status: 200, json: async () => ({ ...serials[0], status: 'IN_REPAIR' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<SerialRegistryModal sku={sku} canEdit onClose={vi.fn()} />);
    const select = await screen.findByLabelText('Statut de 356789012345678');
    fireEvent.change(select, { target: { value: 'IN_REPAIR' } });

    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, options]: any[]) => options?.method === 'PUT');
      expect(put).toBeTruthy();
      expect(JSON.parse((put as any)[1].body)).toEqual({ status: 'IN_REPAIR' });
    });
  });

  it('is read-only without the admin capability', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [serials[0]]
    })) as any);

    render(<SerialRegistryModal sku={sku} canEdit={false} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('356789012345678')).toBeTruthy());
    expect(screen.queryByLabelText('Nouveau numéro de série')).toBeNull();
    expect(screen.queryByLabelText('Statut de 356789012345678')).toBeNull();
  });
});
