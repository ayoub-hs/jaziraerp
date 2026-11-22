// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { BackofficeNav } from './BackofficeNav.js';

function props(overrides: Record<string, unknown> = {}) {
  return {
    shopName: 'Mon Entreprise',
    brandInitial: 'M',
    activeTab: 'CATALOG' as const,
    onSelectTab: vi.fn(),
    isAdmin: false,
    canManageOrders: false,
    adminName: undefined,
    onLogout: vi.fn(),
    onOpenAdminLogin: vi.fn(),
    ...overrides
  };
}

describe('BackofficeNav', () => {
  afterEach(() => cleanup());

  it('selects a tab and hides admin-only entries for non-admins', () => {
    const onSelectTab = vi.fn();
    render(<BackofficeNav {...props({ onSelectTab })} />);

    expect(screen.getByText('Catalogue & Articles')).toBeTruthy();
    expect(screen.getByText('Clients & Créances')).toBeTruthy();
    expect(screen.getByText('Fournisseurs & Achats')).toBeTruthy();
    expect(screen.queryByText('Caissiers')).toBeNull();
    expect(screen.queryByText('Paramètres')).toBeNull();
    expect(screen.queryByText('Commandes')).toBeNull();

    fireEvent.click(screen.getByText('Clients & Créances'));
    expect(onSelectTab).toHaveBeenCalledWith('CUSTOMERS');
  });

  it('shows the admin entries and routes the account button', () => {
    const onSelectTab = vi.fn();
    const onLogout = vi.fn();
    const onOpenAdminLogin = vi.fn();
    render(
      <BackofficeNav
        {...props({
          isAdmin: true,
          canManageOrders: true,
          adminName: 'Administrateur',
          onSelectTab,
          onLogout,
          onOpenAdminLogin
        })}
      />
    );

    expect(screen.getByText('Commandes')).toBeTruthy();
    expect(screen.getByText('Caissiers')).toBeTruthy();
    expect(screen.getByText('Paramètres')).toBeTruthy();

    fireEvent.click(screen.getByText('Admin · Administrateur'));
    expect(onLogout).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Ventes'));
    expect(onSelectTab).toHaveBeenCalledWith('SALES');
  });

  it('opens the admin login for non-admin sessions', () => {
    const onOpenAdminLogin = vi.fn();
    render(<BackofficeNav {...props({ onOpenAdminLogin })} />);
    fireEvent.click(screen.getByText('Connexion administrateur'));
    expect(onOpenAdminLogin).toHaveBeenCalledTimes(1);
  });
});
