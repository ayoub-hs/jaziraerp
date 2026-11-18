// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BusinessPresetWizard } from './BusinessPresetWizard.js';

describe('BusinessPresetWizard', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ shop_name: 'Test Shop' })
    }) as any;
  });

  it('offers presets, all modules, and core only', () => {
    render(<BusinessPresetWizard isOpen={true} onComplete={vi.fn()} />);

    expect(screen.getByText(/configurez votre ERP/i)).toBeTruthy();
    expect(screen.getByText('Boutique & Détail')).toBeTruthy();
    expect(screen.getByText('Librairie & Copie')).toBeTruthy();
    expect(screen.getByText('Fabrication & Chimie')).toBeTruthy();
    expect(screen.getByText('Grossiste & B2B')).toBeTruthy();
    expect(screen.getByText('Tout activer')).toBeTruthy();
    expect(screen.getByText('Caisse seulement')).toBeTruthy();
  });

  it('saves a preset atomically and completes', async () => {
    const onComplete = vi.fn();
    render(<BusinessPresetWizard isOpen={true} onComplete={onComplete} />);

    fireEvent.click(screen.getByText('Fabrication & Chimie'));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));

    const call = (global.fetch as any).mock.calls[0];
    expect(call[0]).toBe('/api/settings/shop');
    expect(call[1].method).toBe('PUT');

    const body = JSON.parse(call[1].body);
    expect(body.business_preset).toBe('MANUFACTURING');
    expect(body.modules_configured).toBe('1');
    expect(JSON.parse(body.enabled_modules)).toContain('manufacturing');
    expect(JSON.parse(body.enabled_modules)).toContain('management_reporting');
  });

  it('saves core-only with an empty module list and no preset', async () => {
    const onComplete = vi.fn();
    render(<BusinessPresetWizard isOpen={true} onComplete={onComplete} />);

    fireEvent.click(screen.getByText('Caisse seulement'));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));

    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body);
    expect(body.enabled_modules).toBe('[]');
    expect(body.business_preset).toBe('');
    expect(body.modules_configured).toBe('1');
  });

  it('shows an error and does not complete when the save fails', async () => {
    (global.fetch as any).mockResolvedValue({ ok: false, json: async () => ({}) });
    const onComplete = vi.fn();
    render(<BusinessPresetWizard isOpen={true} onComplete={onComplete} />);

    fireEvent.click(screen.getByText('Tout activer'));

    await waitFor(() => {
      expect(screen.getByText(/Impossible d'enregistrer la configuration/i)).toBeTruthy();
    });
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('renders nothing when closed', () => {
    const { container } = render(<BusinessPresetWizard isOpen={false} onComplete={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });
});
