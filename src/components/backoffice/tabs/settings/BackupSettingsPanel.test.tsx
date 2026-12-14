// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BackupSettingsPanel } from './BackupSettingsPanel.js';

function installFetch(overrides: Record<string, any> = {}) {
  global.fetch = vi.fn().mockImplementation(async (url: string, opts?: any) => {
    const key = `${opts?.method || 'GET'} ${url}`;
    if (overrides[key]) return overrides[key];
    if (url === '/api/settings/storage' && !opts?.method) {
      return {
        ok: true,
        json: async () => ({ external_backup_path: '/mnt/usb/erp', auto_backup_on_z_report: '1' })
      };
    }
    if (url === '/api/health/ready') {
      return { ok: true, json: async () => ({ checks: { external_backup: 'stale' } }) };
    }
    if (url === '/api/settings/storage' && opts?.method === 'PUT') {
      return { ok: true, json: async () => ({}) };
    }
    if (url === '/api/backups/test-path') {
      return { ok: true, json: async () => ({ accessible: true, writable: true }) };
    }
    if (url === '/api/backups/external') {
      return { ok: true, json: async () => ({ backup: { filename: 'backup-external-1.sqlite' } }) };
    }
    return { ok: true, json: async () => ({}) };
  }) as any;
}

describe('BackupSettingsPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    installFetch();
  });

  it('loads the destination and shows the readiness status', async () => {
    render(<BackupSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('/mnt/usb/erp')).toBeTruthy();
      expect(screen.getByText('Copie externe ancienne')).toBeTruthy();
    });
    expect((screen.getByLabelText(/Déclencher automatiquement/i) as HTMLInputElement).checked).toBe(true);
  });

  it('tests the mount, saves the destination and creates a manual copy', async () => {
    render(<BackupSettingsPanel />);
    await waitFor(() => expect(screen.getByDisplayValue('/mnt/usb/erp')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Tester accès/i }));
    await waitFor(() => expect(screen.getByText(/Accès en écriture validé/i)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la destination/i }));
    await waitFor(() => expect(screen.getByText(/Paramètres de sauvegarde externe enregistrés/i)).toBeTruthy());

    const putCall = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings/storage' && opts?.method === 'PUT'
    );
    expect(JSON.parse(putCall[1].body)).toEqual({
      external_backup_path: '/mnt/usb/erp',
      auto_backup_on_z_report: '1',
      external_backup_skipped: '0'
    });

    fireEvent.click(screen.getByRole('button', { name: /Sauvegarder immédiatement/i }));
    await waitFor(() => expect(screen.getByText(/Sauvegarde réussie : backup-external-1.sqlite/i)).toBeTruthy());
  });

  it('loads and saves the explicit external-backup skip (T25)', async () => {
    installFetch({
      'GET /api/settings/storage': {
        ok: true,
        json: async () => ({ external_backup_path: '', auto_backup_on_z_report: '0', external_backup_skipped: '1' })
      }
    });
    render(<BackupSettingsPanel />);

    const skip = await screen.findByLabelText(/Ignorer explicitement la copie externe/i);
    await waitFor(() => expect((skip as HTMLInputElement).checked).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la destination/i }));
    await waitFor(() => expect(screen.getByText(/Paramètres de sauvegarde externe enregistrés/i)).toBeTruthy());

    const putCall = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings/storage' && opts?.method === 'PUT'
    );
    expect(JSON.parse(putCall[1].body)).toMatchObject({ external_backup_skipped: '1' });
  });

  it('warns when the configured destination is on the database filesystem (T25)', async () => {
    installFetch({
      'GET /api/settings/storage': {
        ok: true,
        json: async () => ({ external_backup_path: '/mnt/usb/erp', auto_backup_on_z_report: '1', external_backup_same_filesystem: true })
      }
    });
    render(<BackupSettingsPanel />);
    expect(await screen.findByText(/même système de fichiers que la base/i)).toBeTruthy();
  });
});
