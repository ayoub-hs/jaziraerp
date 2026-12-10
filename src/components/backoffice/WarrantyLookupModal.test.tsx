// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WarrantyLookupModal } from './WarrantyLookupModal.js';

const match = {
  id: 'serial-1',
  sku_id: 'sku-phone',
  serial_number: '356789012345678',
  status: 'SOLD',
  warranty_until: '2027-06-30',
  warranty_status: 'IN_WARRANTY',
  sku_code: 'SKU-PHONE',
  sku_name: 'Téléphone',
  variant_label: null,
  product_name: 'Téléphone',
  receipt_number: 'REC-1',
  sale_date: '2026-12-01',
  customer_name: 'Amine Client',
  customer_phone: '+216 98 111 222',
  purchase_number: 'ACH-1',
  purchase_date: '2026-11-20',
  supplier_name: 'Fournisseur Test'
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('WarrantyLookupModal', () => {
  it('opens a repair ticket and advances its status', async () => {
    let serialStatus = 'SOLD';
    let repairs: any[] = [];
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.startsWith('/api/inventory/serials/lookup')) {
        return json({ serial_number: match.serial_number, matches: [{ ...match, status: serialStatus }] });
      }
      if (url.startsWith('/api/inventory/repairs?serial_id=')) {
        return json(repairs);
      }
      if (url === '/api/inventory/serials/serial-1/repairs' && options?.method === 'POST') {
        repairs = [{
          id: 'repair-1',
          ticket_number: 'SAV-20261210-0001',
          status: 'RECEIVED',
          fault: JSON.parse(options.body).fault
        }];
        serialStatus = 'IN_REPAIR';
        return json(repairs[0], 201);
      }
      if (url === '/api/inventory/repairs/repair-1/status' && options?.method === 'PUT') {
        repairs = [{ ...repairs[0], status: JSON.parse(options.body).status }];
        return json(repairs[0]);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<WarrantyLookupModal isOpen canEdit onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Numéro de série / IMEI'), {
      target: { value: '356789012345678' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Rechercher/ }));

    await waitFor(() => expect(screen.getByText('Sous garantie')).toBeTruthy());
    expect(screen.getByText('REC-1 · 01/12/2026')).toBeTruthy();
    expect(screen.getByText(/Amine Client/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Ouvrir un SAV/ }));
    fireEvent.change(screen.getByLabelText('Panne du SAV'), { target: { value: 'Écran fissuré' } });
    fireEvent.click(screen.getByRole('button', { name: /Créer le ticket SAV/ }));

    await waitFor(() => expect(screen.getByText('SAV-20261210-0001')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('Reçu')).toBeTruthy());
    const post = fetchMock.mock.calls.find(
      ([url, options]: any[]) => url === '/api/inventory/serials/serial-1/repairs' && options?.method === 'POST'
    );
    expect(JSON.parse((post as any)[1].body)).toMatchObject({ fault: 'Écran fissuré' });

    fireEvent.click(screen.getByRole('button', { name: /Prise en charge/ }));
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url === '/api/inventory/repairs/repair-1/status' && options?.method === 'PUT'
      );
      expect(JSON.parse((put as any)[1].body)).toEqual({ status: 'IN_REPAIR' });
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Prêt$/ })).toBeTruthy());
  });

  it('lists open SAV tickets and prints a deposit slip', async () => {
    const openRepair = {
      id: 'repair-2',
      ticket_number: 'SAV-20261210-0002',
      status: 'IN_REPAIR',
      fault: 'Batterie',
      received_at: '2026-12-09T09:00:00.000Z',
      serial_number: '356789012345999',
      warranty_until: '2027-06-30',
      sku_code: 'SKU-PHONE',
      sku_name: 'Téléphone',
      variant_label: null,
      product_name: 'Téléphone',
      customer_name: 'Amine Client',
      customer_phone: '+216 98 111 222',
      receipt_number: 'REC-9'
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('/api/inventory/repairs?open=1')) return json([openRepair]);
      return json({ serial_number: '', matches: [] });
    }) as any);
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(<WarrantyLookupModal isOpen canEdit onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('SAV en cours (1)')).toBeTruthy());
    expect(screen.getByText('SAV-20261210-0002')).toBeTruthy();
    expect(screen.getByText('En réparation')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Bon/ }));
    await waitFor(() => expect(screen.getAllByText('Bon de dépôt SAV').length).toBeGreaterThan(0));
    expect(screen.getByText('356789012345999')).toBeTruthy();
    expect(screen.getAllByText(/Batterie/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Imprimer/ }));
    expect(print).toHaveBeenCalledTimes(1);
    print.mockRestore();
  });

  it('is read-only without the admin capability', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('/api/inventory/repairs')) return json([]);
      return json({ serial_number: match.serial_number, matches: [match] });
    }) as any);

    render(<WarrantyLookupModal isOpen canEdit={false} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Numéro de série / IMEI'), {
      target: { value: match.serial_number }
    });
    fireEvent.click(screen.getByRole('button', { name: /Rechercher/ }));
    await waitFor(() => expect(screen.getByText('Sous garantie')).toBeTruthy());
    expect(screen.queryByRole('button', { name: /Ouvrir un SAV/ })).toBeNull();
  });
});
