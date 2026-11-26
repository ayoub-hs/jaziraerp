// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { SecuritySetupGate } from './SecuritySetupGate.js';

describe('SecuritySetupGate', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the non-dismissible setup modal on a fresh database', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ configured: false, locked: true, shop_name: 'Mon Entreprise' })
    }));

    render(<SecuritySetupGate><div>POS</div></SecuritySetupGate>);

    await waitFor(() => expect(screen.getByRole('dialog', { name: /Configuration de Sécurité/i })).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Fermer' })).toBeNull();
    expect(screen.getByDisplayValue('Mon Entreprise')).toBeTruthy();
  });

  it('renders the application once security is configured', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ configured: true, locked: false, shop_name: 'Mon Entreprise' })
    }));

    render(<SecuritySetupGate><div>POS</div></SecuritySetupGate>);

    await waitFor(() => expect(screen.getByText('POS')).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
