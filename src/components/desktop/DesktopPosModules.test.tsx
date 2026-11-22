// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { DesktopPos } from './DesktopPos.js';
import type { RegisterSession } from '../../types/index.js';

const dummySession: RegisterSession = {
  id: 'sess-modules',
  session_number: 'SES-20261122-0001',
  counter_name: 'Caisse 01',
  opened_at: '2026-11-22T08:00:00Z',
  opening_cash: 0,
  status: 'OPEN'
};

function renderPos() {
  render(
    <DesktopPos
      products={[]}
      families={[]}
      customers={[]}
      containerTypes={[]}
      activeSession={dummySession}
      onRefreshData={vi.fn()}
      onPopDrawer={vi.fn()}
      onProcessSale={vi.fn()}
      onPrintReceipt={vi.fn()}
      onPrintInvoice={vi.fn()}
    />
  );
}

describe('Desktop POS module surfaces', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) })) as any;
  });

  it('hides Consignes when manufacturing is off', () => {
    localStorage.setItem('aljazira_shop_info', JSON.stringify({
      shop_name: 'Mon Entreprise',
      modules_configured: '1',
      enabled_modules: '[]'
    }));

    renderPos();

    expect(screen.queryByRole('button', { name: /Consignes/i })).toBeNull();
  });

  it('shows Consignes only when manufacturing is enabled', () => {
    localStorage.setItem('aljazira_shop_info', JSON.stringify({
      shop_name: 'Mon Entreprise',
      modules_configured: '1',
      enabled_modules: JSON.stringify(['manufacturing'])
    }));

    renderPos();

    expect(screen.getByRole('button', { name: /Consignes/i })).toBeTruthy();
  });
});
