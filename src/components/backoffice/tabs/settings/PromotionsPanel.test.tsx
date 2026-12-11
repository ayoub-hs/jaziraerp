// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PromotionsPanel } from './PromotionsPanel.js';

const promotion = {
  id: 'promo-1',
  code: 'SAVE10',
  name: 'Dix pour cent',
  type: 'PERCENT',
  value: 10,
  min_subtotal: 20,
  starts_at: null,
  ends_at: '2026-12-31',
  max_uses: 100,
  used_count: 3,
  active: 1,
  redemption_count: 3,
  redeemed_value: 30
};

function json(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as Response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PromotionsPanel', () => {
  it('lists promotions and creates a code', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/promotions' && !options?.method) return json([promotion]);
      if (url === '/api/promotions' && options?.method === 'POST') {
        return json({ ...promotion, id: 'promo-2', code: 'RENTREE' }, 201);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PromotionsPanel />);
    await waitFor(() => expect(screen.getByText('SAVE10')).toBeTruthy());
    expect(screen.getByText(/minimum 20.000 DT/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Nouveau code/ }));
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'rentree' } });
    fireEvent.change(screen.getByLabelText('Valeur'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer le code' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url === '/api/promotions' && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      expect(JSON.parse((post as any)[1].body)).toMatchObject({
        code: 'RENTREE',
        type: 'PERCENT',
        value: 15,
        min_subtotal: 0,
        max_uses: null,
        active: true
      });
    });
    await waitFor(() => expect(screen.getByText('Code RENTREE créé.')).toBeTruthy());
  });

  it('deactivates an active code after confirmation', async () => {
    let active = 1;
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/promotions' && !options?.method) {
        return json([{ ...promotion, active }]);
      }
      if (url === '/api/promotions/promo-1' && options?.method === 'PUT') {
        active = JSON.parse(options.body).active;
        return json({ ...promotion, active });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<PromotionsPanel />);
    await waitFor(() => expect(screen.getByText('Actif')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Désactiver SAVE10' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/promotions/promo-1',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ active: 0 })
      })
    ));
    await waitFor(() => expect(screen.getByText('Code SAVE10 désactivé.')).toBeTruthy());
  });
});
