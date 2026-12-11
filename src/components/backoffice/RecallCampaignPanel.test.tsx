// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecallCampaignPanel } from './RecallCampaignPanel.js';

const campaign = {
  id: 'rc-1',
  campaign_number: 'RCL-20261211-0001',
  target_type: 'LOT',
  target_id: 'lot-1',
  target_label: 'SKU-LOT · Yaourt · lot LOT-A',
  reason: 'Chaîne du froid',
  status: 'ACTIVE',
  notes: null,
  created_by: 'Admin',
  created_at: '2026-12-11T10:00:00.000Z',
  closed_at: null,
  target_count: 1,
  pending_count: 1,
  returned_count: 0,
  counts: { PENDING: 1 },
  targets: [{
    id: 't-1',
    customer_name: 'Cliente Rappel',
    customer_phone: '+216 20 111 222',
    sale_id: 'sale-1',
    quantity: 2,
    contact_status: 'PENDING',
    notes: null
  }]
};

function json(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    blob: async () => new Blob(['csv'])
  } as Response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('RecallCampaignPanel', () => {
  it('lists campaigns and creates a lot recall', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/inventory/recalls' && !options?.method) return json([campaign]);
      if (url === '/api/inventory/recalls' && options?.method === 'POST') {
        return json(campaign, 201);
      }
      if (url === '/api/inventory/recalls/rc-1' && !options?.method) return json(campaign);
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<RecallCampaignPanel isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('RCL-20261211-0001')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Code du lot'), { target: { value: 'LOT-A' } });
    fireEvent.change(screen.getByLabelText('Motif du rappel'), { target: { value: 'Chaîne du froid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer la campagne' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url === '/api/inventory/recalls' && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      expect(JSON.parse((post as any)[1].body)).toEqual({
        target_type: 'LOT',
        target_code: 'LOT-A',
        sku_code: null,
        reason: 'Chaîne du froid',
        notes: null
      });
    });
    await waitFor(() => expect(screen.getByText('Cliente Rappel')).toBeTruthy());
    expect(screen.getByText('+216 20 111 222')).toBeTruthy();
  });

  it('updates a target contact status', async () => {
    let current: any = { ...campaign };
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/inventory/recalls' && !options?.method) return json([campaign]);
      if (url === '/api/inventory/recalls/rc-1' && !options?.method) return json(current);
      if (url === '/api/inventory/recalls/rc-1/targets/t-1' && options?.method === 'PUT') {
        current = {
          ...campaign,
          counts: { CONTACTED: 1 },
          targets: [{ ...campaign.targets[0], contact_status: 'CONTACTED' }]
        };
        return json(current);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<RecallCampaignPanel isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('RCL-20261211-0001')).toBeTruthy());
    fireEvent.click(screen.getByText('RCL-20261211-0001'));
    await waitFor(() => expect(screen.getByText('Cliente Rappel')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Statut de contact Cliente Rappel'), {
      target: { value: 'CONTACTED' }
    });
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(
        ([url, options]: any[]) =>
          url === '/api/inventory/recalls/rc-1/targets/t-1' && options?.method === 'PUT'
      );
      expect(put).toBeTruthy();
      expect(JSON.parse((put as any)[1].body)).toEqual({ contact_status: 'CONTACTED' });
    });
    await waitFor(() => expect(screen.getAllByText('Contacté')).toHaveLength(2));
  });
});
