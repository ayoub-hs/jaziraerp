// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WithholdingView } from './WithholdingView.js';

describe('WithholdingView TEJ export', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/withholding') {
        return { ok: true, json: async () => [] };
      }
      return { ok: false, json: async () => ({ error: `Unhandled ${url}` }) };
    }) as any;
  });

  it('offers the official TEJ draft export for the selected month', async () => {
    let clickedHref = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clickedHref = this.href;
    });
    render(<WithholdingView customers={[]} suppliers={[]} />);

    await waitFor(() => {
      expect(screen.getByText(/Déclaration TEJ — brouillon/i)).toBeTruthy();
    });

    const button = screen.getByRole('button', { name: /^XML TEJ$/i });
    expect(button).toBeTruthy();
    fireEvent.click(button);

    await waitFor(() => {
      expect(clickedHref).toContain('/api/withholding/export/tej-xml');
    });
  });
});
