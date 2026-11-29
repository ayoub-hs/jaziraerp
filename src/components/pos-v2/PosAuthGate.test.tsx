// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { PosAuthGate } from './PosAuthGate.js';
import { clearAdminSession } from '../../services/adminSession.js';

describe('PosAuthGate', () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
    clearAdminSession();
  });

  it('shows only the login screen when no session is cached', () => {
    render(
      <PosAuthGate>
        <div data-testid="pos-shell">Caisse</div>
      </PosAuthGate>
    );
    expect(screen.getByRole('heading', { name: 'Connexion à la caisse' })).toBeTruthy();
    expect(screen.queryByTestId('pos-shell')).toBeNull();
  });

  it('mounts the POS shell from a valid device token after the bearer expired', () => {
    localStorage.setItem('aljazira_device_token', 'device-token');
    localStorage.setItem('aljazira_device_session', JSON.stringify({
      role: 'CASHIER',
      cashier_id: 'cashier-1',
      name: 'Caissier',
      expires_at: new Date(Date.now() + 60_000).toISOString()
    }));

    render(
      <PosAuthGate>
        <div data-testid="pos-shell">Caisse</div>
      </PosAuthGate>
    );
    expect(screen.getByTestId('pos-shell')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Connexion à la caisse' })).toBeNull();
  });

  it('mounts the POS shell when a valid cashier session is cached', () => {
    localStorage.setItem('aljazira_admin_token', 'token');
    localStorage.setItem('aljazira_admin_session', JSON.stringify({
      role: 'CASHIER',
      cashier_id: 'cashier-1',
      name: 'Caissier',
      expires_at: new Date(Date.now() + 60_000).toISOString()
    }));

    render(
      <PosAuthGate>
        <div data-testid="pos-shell">Caisse</div>
      </PosAuthGate>
    );
    expect(screen.getByTestId('pos-shell')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Connexion à la caisse' })).toBeNull();
  });
});
