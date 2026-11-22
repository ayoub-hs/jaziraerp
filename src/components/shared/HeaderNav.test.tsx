// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';
import { Header } from './Header.js';

async function renderHeader(
  workspace: 'POS' | 'BACKOFFICE',
  onSelectWorkspace = vi.fn()
) {
  const noop = vi.fn();
  await act(async () => {
    render(
      <Header
        {...({
          workspace,
          onSelectWorkspace,
          activeSession: {
            id: 'sess-1',
            status: 'OPEN',
            counter_name: 'Caisse 1',
            session_number: 'S-001'
          },
          openSessions: [],
          syncState: 'ONLINE_SYNCED',
          pendingSyncCount: 0,
          onManualSync: noop,
          onOpenSessionModal: noop,
          onCloseSessionModal: noop,
          onOpenCashMovement: noop,
          onLockSession: noop,
          onSelectSession: noop
        } as any)}
      />
    );
  });
  return onSelectWorkspace;
}

describe('Header workspace navigation', () => {
  it('shows a "Retour à la caisse" button in BACKOFFICE that returns to the POS', async () => {
    const onSelect = await renderHeader('BACKOFFICE');
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Retour à la caisse'));
    });
    expect(onSelect).toHaveBeenCalledWith('POS');
  });

  it('does not show the back button outside BACKOFFICE', async () => {
    await renderHeader('POS');
    expect(screen.queryByLabelText('Retour à la caisse')).toBeNull();
  });

  it('uses one workspace button instead of desktop/mobile/backoffice tabs', async () => {
    const onSelect = await renderHeader('POS');
    expect(screen.queryByText(/Comptoir de Vente/i)).toBeNull();
    expect(screen.queryByText(/Caisse Mobile/i)).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /Back-office/i })[0]);
    expect(onSelect).toHaveBeenCalledWith('BACKOFFICE');
  });

  it('menu keeps session actions and no duplicate view list', async () => {
    await renderHeader('POS');
    fireEvent.click(screen.getAllByLabelText('Menu')[0]);

    expect(screen.queryByText('Aller à')).toBeNull();
    expect(screen.getAllByText('Mouvement de caisse').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Clôturer la caisse').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Verrouiller').length).toBeGreaterThan(0);
  });
});
