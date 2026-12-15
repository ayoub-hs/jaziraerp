// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PosRegisterModal } from './PosRegisterModal.js';
import type { PosSession } from './posTypes.js';

const SESSION: PosSession = {
  id: 'sess-desktop',
  session_number: 'SESS-20261201-001',
  counter_name: 'Countertop',
  status: 'OPEN',
  opened_at: '2026-12-01T08:00:00.000Z',
  opening_cash: 0,
  cashier_name: 'Administrateur'
};

const COUNTERS = [
  { id: 'counter-countertop', name: 'Countertop', is_active: 1 },
  { id: 'counter-mobile', name: 'Mobile Register', is_active: 1 }
];

function openResponse(counterName: string): Response {
  return {
    ok: true,
    json: async () => ({
      id: 'sess-phone',
      session_number: 'SESS-20261201-002',
      counter_name: counterName,
      status: 'OPEN',
      opened_at: '2026-12-01T09:00:00.000Z',
      opening_cash: 0
    })
  } as unknown as Response;
}

describe('PosRegisterModal counter binding', () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('opens a separate counter from a device that already shows another session', async () => {
    const onSessionChanged = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/register/current')) {
        return { ok: true, json: async () => ({ active_session: null }) } as unknown as Response;
      }
      return openResponse('Mobile Register');
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(
      <PosRegisterModal
        isOpen
        session={SESSION}
        counters={COUNTERS}
        onClose={() => {}}
        onSessionChanged={onSessionChanged}
        onRefresh={async () => {}}
      />
    );

    expect(screen.getByText(/Countertop/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir une autre caisse sur ce poste' }));

    const counterInput = screen.getByLabelText('Comptoir') as HTMLInputElement;
    expect(counterInput.value).toBe('Mobile Register');

    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la caisse' }));

    await waitFor(() => expect(onSessionChanged).toHaveBeenCalledTimes(1));
    const openCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/api/register/open')) as any;
    expect(JSON.parse(openCall[1].body)).toMatchObject({ counter_name: 'Mobile Register' });
    expect(localStorage.getItem('jazira_pos_counter')).toBe('Mobile Register');
    expect(screen.queryByLabelText('Comptoir')).toBeNull();
  });

  it('rejoins an existing session on the counter instead of opening a duplicate', async () => {
    localStorage.setItem('jazira_pos_counter', 'Téléphone');
    const onSessionChanged = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('counter_name=T%C3%A9l%C3%A9phone');
      return {
        ok: true,
        json: async () => ({
          active_session: {
            id: 'sess-existing',
            session_number: 'SES-20261201-0099',
            counter_name: 'Téléphone',
            status: 'OPEN',
            opened_at: '2026-12-01T08:30:00.000Z',
            opening_cash: 50
          }
        })
      } as unknown as Response;
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(
      <PosRegisterModal
        isOpen
        session={null}
        counters={COUNTERS}
        onClose={() => {}}
        onSessionChanged={onSessionChanged}
        onRefresh={async () => {}}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la caisse' }));

    await waitFor(() => expect(onSessionChanged).toHaveBeenCalledWith(expect.objectContaining({ id: 'sess-existing' })));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Session SES-20261201-0099 reprise/)).toBeTruthy();
  });

  it('asks for confirmation before closing with an active or held cart', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) } as unknown as Response));
    vi.stubGlobal('fetch', fetchMock as any);
    render(
      <PosRegisterModal
        isOpen
        session={SESSION}
        counters={COUNTERS}
        activeCartCount={2}
        heldCartCount={1}
        onClose={() => {}}
        onSessionChanged={() => {}}
        onRefresh={async () => {}}
      />
    );

    fireEvent.change(screen.getByLabelText('Espèces comptées'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: /Clôturer la caisse/ }));
    expect(screen.getByText(/Le panier en cours \(2 lignes\)/)).toBeTruthy();
    expect(screen.getByText(/1 panier en attente/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Confirmer la clôture/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it('T4: asks for a manager PIN after APPROVAL_REQUIRED and retries the same movement with the grant', async () => {
    const movementBodies: any[] = [];
    let approveBody: any = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: any) => {
      const url = String(input);
      if (url.includes('/api/auth/approve')) {
        approveBody = JSON.parse(init.body);
        return {
          ok: true,
          json: async () => ({ approval_token: 'a'.repeat(64), approver_name: 'Manager', approver_role: 'MANAGER' })
        } as unknown as Response;
      }
      if (url.includes('/api/register/movement')) {
        const body = JSON.parse(init.body);
        movementBodies.push(body);
        if (!body.approval_token) {
          return {
            ok: false, status: 403,
            json: async () => ({
              error: 'Approbation requise', code: 'APPROVAL_REQUIRED',
              entity_hash: 'cash-out:sess-desktop:cash1:CASH_OUT:150.000:req-1', threshold: 100
            })
          } as unknown as Response;
        }
        return { ok: true, json: async () => ({ movement: { id: 'mov-1' }, live_cash_status: {} }) } as unknown as Response;
      }
      return { ok: true, json: async () => ({}) } as unknown as Response;
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(
      <PosRegisterModal
        isOpen
        session={SESSION}
        counters={COUNTERS}
        onClose={() => {}}
        onSessionChanged={() => {}}
        onRefresh={async () => {}}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sortie' }));
    fireEvent.change(screen.getByLabelText('Montant du mouvement'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Motif du mouvement'), { target: { value: 'Achat important' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le mouvement' }));

    const pinInput = await screen.findByLabelText('PIN responsable pour la sortie');
    fireEvent.change(pinInput, { target: { value: '7777' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approuver et enregistrer la sortie' }));

    await waitFor(() => expect(movementBodies).toHaveLength(2));
    expect(approveBody.scope).toBe('CASH_OUT');
    expect(approveBody.entity_hash).toBe('cash-out:sess-desktop:cash1:CASH_OUT:150.000:req-1');
    expect(movementBodies[1].approval_token).toBe('a'.repeat(64));
    expect(movementBodies[1].client_request_id).toBe(movementBodies[0].client_request_id);
    expect(movementBodies[0].client_request_id).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/après approbation/)).toBeTruthy());
  });

  it('prefills the counter remembered by this device when no session is attached', () => {
    localStorage.setItem('jazira_pos_counter', 'Téléphone');
    render(
      <PosRegisterModal
        isOpen
        session={null}
        counters={COUNTERS}
        onClose={() => {}}
        onSessionChanged={() => {}}
        onRefresh={async () => {}}
      />
    );

    expect((screen.getByLabelText('Comptoir') as HTMLInputElement).value).toBe('Téléphone');
    expect(screen.queryByRole('button', { name: 'Ouvrir une autre caisse sur ce poste' })).toBeNull();
  });
});
