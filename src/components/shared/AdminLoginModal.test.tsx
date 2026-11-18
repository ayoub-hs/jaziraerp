// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminLoginModal } from './AdminLoginModal.js';

describe('AdminLoginModal', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('logs in with the master password, stores the bearer token, and completes', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        token: 'admin-token-123',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        session: { role: 'ADMIN', cashier_id: null, name: 'Administrateur' }
      })
    }) as any;

    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(<AdminLoginModal isOpen={true} onClose={onClose} onSuccess={onSuccess} />);

    fireEvent.change(screen.getByLabelText(/Mot de passe principal/i), {
      target: { value: 'secret123' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Se connecter/i }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('aljazira_admin_token')).toBe('admin-token-123');
    expect(onSuccess.mock.calls[0][0]).toMatchObject({ role: 'ADMIN', name: 'Administrateur' });
  });

  it('shows the server error and does not complete on a bad password', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Mot de passe administrateur incorrect.' })
    }) as any;

    const onSuccess = vi.fn();
    render(<AdminLoginModal isOpen={true} onClose={vi.fn()} onSuccess={onSuccess} />);

    fireEvent.change(screen.getByLabelText(/Mot de passe principal/i), {
      target: { value: 'wrong' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Se connecter/i }));

    await waitFor(() => {
      expect(screen.getByText('Mot de passe administrateur incorrect.')).toBeTruthy();
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect(localStorage.getItem('aljazira_admin_token')).toBeNull();
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <AdminLoginModal isOpen={false} onClose={vi.fn()} onSuccess={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });
});
