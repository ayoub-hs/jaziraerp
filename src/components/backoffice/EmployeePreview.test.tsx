// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { EmployeePreview } from './EmployeePreview.js';

describe('EmployeePreview', () => {
  beforeEach(() => {
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        capabilities: {
          manufacturing: true,
          containers: false,
          reseller: true,
          instruments: false,
          finance: true,
          tej_withholding: true,
          online_ordering: true,
          'services.copy_tiers': true,
          'pos.delivery': true,
          'pos.price_approval': true
        }
      })
    })) as any);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows enabled tools, hidden capabilities and admin-only actions', async () => {
    render(<EmployeePreview />);

    await waitFor(() => expect(screen.getByTestId('employee-preview')).toBeTruthy());
    expect(await screen.findByText('Services copie et impression')).toBeTruthy();
    expect(screen.getByText('Le bouton Services ouvre les tarifs copie, impression, plastification et reliure.')).toBeTruthy();

    expect(screen.getByText('Les trois moyens de paiement sont masqués et refusés par le serveur.')).toBeTruthy();
    expect(screen.getByText('Le bouton Consignes et la case de prêt sont masqués.')).toBeTruthy();
    expect(screen.getByText('Validation administrateur obligatoire avant d’encaisser.')).toBeTruthy();

    expect(screen.getAllByText('Masqué').length).toBe(2);
    expect(screen.getAllByText('Admin').length).toBe(2);
    expect(screen.getByText('Créer un client')).toBeTruthy();
  });

  it('reports an unavailable preview without crashing the dashboard', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })) as any);
    render(<EmployeePreview />);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Aperçu employé indisponible.')).toBeTruthy();
  });
});
