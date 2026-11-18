// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WithholdingView } from './WithholdingView.js';

describe('WithholdingView TEJ export guard', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/withholding') {
        return { ok: true, json: async () => [] };
      }
      return { ok: false, json: async () => ({ error: `Unhandled ${url}` }) };
    }) as any;
  });

  it('labels the TEJ export as blocked and explains why when clicked', async () => {
    render(<WithholdingView customers={[]} suppliers={[]} />);

    await waitFor(() => {
      expect(screen.getAllByText(/Export TEJ temporairement désactivé/i).length).toBeGreaterThan(0);
    });

    const button = screen.getByRole('button', { name: /XML TEJ \(en attente\)/i });
    expect(button).toBeTruthy();
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByText(/Export TEJ désactivé : le format doit d'abord/i)).toBeTruthy();
    });
  });
});
