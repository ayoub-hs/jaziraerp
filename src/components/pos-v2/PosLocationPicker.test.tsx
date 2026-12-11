// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PosLocationPicker } from './PosLocationPicker.js';

const locations = [
  { id: 'loc-main', name: 'Magasin', type: 'STORE', active: 1 },
  { id: 'loc-van', name: 'Camion', type: 'VAN', active: 1 }
];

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
});

describe('PosLocationPicker', () => {
  it('lists active locations and returns the chosen one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(locations)));
    const onSelect = vi.fn();
    render(
      <PosLocationPicker
        isOpen
        onClose={vi.fn()}
        currentId="loc-main"
        pendingSync={0}
        onSelect={onSelect}
      />
    );

    await waitFor(() => expect(screen.getByRole('radio', { name: /Camion/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('radio', { name: /Camion/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Utiliser cet emplacement' }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'loc-van', name: 'Camion' }));
  });

  it('blocks the change while offline sales are pending', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(locations)));
    const onSelect = vi.fn();
    render(
      <PosLocationPicker
        isOpen
        onClose={vi.fn()}
        currentId="loc-main"
        pendingSync={2}
        onSelect={onSelect}
      />
    );

    await waitFor(() => expect(screen.getByRole('radio', { name: /Camion/ })).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('2 vente(s) en attente');
    expect((screen.getByRole('button', { name: 'Utiliser cet emplacement' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /Camion/ }));
    expect(onSelect).not.toHaveBeenCalled();
  });
});

  it('blocks the change offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(locations)));
    render(
      <PosLocationPicker
        isOpen
        onClose={vi.fn()}
        currentId="loc-main"
        pendingSync={0}
        offline
        onSelect={vi.fn()}
      />
    );
    await waitFor(() => expect(screen.getByRole('radio', { name: /Camion/ })).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('Hors-ligne');
    expect((screen.getByRole('button', { name: 'Utiliser cet emplacement' }) as HTMLButtonElement).disabled).toBe(true);
  });
