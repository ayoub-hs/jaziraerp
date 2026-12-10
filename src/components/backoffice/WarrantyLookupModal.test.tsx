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
  it('finds a sold serial and moves it into repair then back', async () => {
    let status = 'SOLD';
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.startsWith('/api/inventory/serials/lookup')) {
        return json({ serial_number: match.serial_number, matches: [{ ...match, status }] });
      }
      if (url === '/api/inventory/serials/serial-1' && options?.method === 'PUT') {
        status = JSON.parse(options.body).status;
        return json({ ...match, status });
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
    expect(screen.getByText(/ACH-1/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Envoyer en réparation/ }));
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, options]: any[]) => options?.method === 'PUT');
      expect(put).toBeTruthy();
      expect(JSON.parse((put as any)[1].body)).toEqual({ status: 'IN_REPAIR' });
    });
    await waitFor(() => expect(screen.getByText(/Retour client \(vendu\)/)).toBeTruthy());
  });

  it('is read-only without the admin capability', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      serial_number: match.serial_number,
      matches: [match]
    })) as any);

    render(<WarrantyLookupModal isOpen canEdit={false} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Numéro de série / IMEI'), {
      target: { value: match.serial_number }
    });
    fireEvent.click(screen.getByRole('button', { name: /Rechercher/ }));
    await waitFor(() => expect(screen.getByText('Sous garantie')).toBeTruthy());
    expect(screen.queryByRole('button', { name: /Envoyer en réparation/ })).toBeNull();
  });
});
