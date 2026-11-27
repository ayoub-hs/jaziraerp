// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { UpdateBanner } from './UpdateBanner.js';
import { CLIENT_BUILD_ID } from '../../version.js';

describe('UpdateBanner PWA waiting flow', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ version: '1.0.0', build_id: CLIENT_BUILD_ID })
    } as any)));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the waiting service-worker update and uses its reload callback', async () => {
    const reload = vi.fn();
    render(<UpdateBanner />);

    act(() => {
      window.dispatchEvent(new CustomEvent('pwa-update-available', { detail: { reload } }));
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('mise à jour du service worker');
    fireEvent.click(screen.getByRole('button', { name: 'Recharger' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
