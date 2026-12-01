// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { SetupChecklist } from './SetupChecklist.js';

const HEALTH = {
  status: 'blocking',
  checks: [
    { id: 'identity', label: 'Identité de l’entreprise', status: 'ok', message: 'Nom et matricule fiscal renseignés.' },
    { id: 'catalog', label: 'Catalogue de vente', status: 'blocking', message: 'Aucun article vendable.' },
    { id: 'backup', label: 'Sauvegarde', status: 'warn', message: 'Aucune sauvegarde locale.' }
  ]
};

describe('SetupChecklist', () => {
  beforeEach(() => {
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => HEALTH
    })) as any);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows the setup progress and shortcuts to the fixing screen', async () => {
    render(<SetupChecklist />);

    await waitFor(() => expect(screen.getByTestId('setup-checklist')).toBeTruthy());
    expect(await screen.findByText('1/3 prêt(s)')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('33');
    expect(screen.getByText('Aucun article vendable.')).toBeTruthy();

    const catalogLink = screen.getByRole('link', { name: /Catalogue/ });
    expect(catalogLink.getAttribute('href')).toBe('/backoffice/catalog');
    const backupLink = screen.getByRole('link', { name: /Sauvegardes/ });
    expect(backupLink.getAttribute('href')).toBe('/backoffice/settings?section=backup');
    expect(screen.queryByRole('link', { name: /Entreprise/ })).toBeNull();
  });

  it('reports an unavailable check without crashing the dashboard', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })) as any);
    render(<SetupChecklist />);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Vérification de configuration indisponible.')).toBeTruthy();
  });
});
