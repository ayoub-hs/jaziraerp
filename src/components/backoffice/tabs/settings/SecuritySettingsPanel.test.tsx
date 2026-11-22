// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SecuritySettingsPanel } from './SecuritySettingsPanel.js';
import { authService } from '../../../../services/authService.js';

describe('SecuritySettingsPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the unconfigured state and opens the setup modal', async () => {
    vi.spyOn(authService, 'isConfigured').mockReturnValue(false);
    vi.spyOn(authService, 'syncStatus').mockResolvedValue({
      configured: false,
      locked: false,
      shop_name: 'Mon Entreprise'
    });

    render(<SecuritySettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('Sécurité non configurée')).toBeTruthy();
      expect(screen.getByText('Configurer le code PIN')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('Configurer le code PIN'));
    await waitFor(() => expect(screen.getByText(/Configuration de Sécurité/i)).toBeTruthy());
  });

  it('shows the configured state', async () => {
    vi.spyOn(authService, 'isConfigured').mockReturnValue(true);
    vi.spyOn(authService, 'syncStatus').mockResolvedValue({
      configured: true,
      locked: false,
      shop_name: 'Mon Entreprise'
    });

    render(<SecuritySettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('Sécurité configurée')).toBeTruthy();
      expect(screen.getByText('Modifier le code PIN / MDP')).toBeTruthy();
    });
  });
});
