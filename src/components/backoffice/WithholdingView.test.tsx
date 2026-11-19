// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WithholdingView } from './WithholdingView.js';

describe('WithholdingView TEJ export', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:tej-declaration')
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn()
    });
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/withholding') {
        return { ok: true, json: async () => [] };
      }
      if (url === '/api/withholding/declarations?limit=24') {
        return { ok: true, json: async () => [] };
      }
      if (url === '/api/withholding/declarations') {
        return {
          ok: true,
          json: async () => ({
            id: 'tej-decl-1',
            year: 2026,
            month: 11,
            acte_depot: 0,
            status: 'GENERATED',
            add_count: 1,
            modify_count: 0,
            cancel_count: 0
          })
        };
      }
      if (url === '/api/withholding/declarations/tej-decl-1/xml') {
        return {
          ok: true,
          blob: async () => new Blob(['<DeclarationsRS VersionSchema="1.0"/>'], { type: 'application/xml' })
        };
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
      expect(clickedHref).toContain('blob:tej-declaration');
    });
  });
});
