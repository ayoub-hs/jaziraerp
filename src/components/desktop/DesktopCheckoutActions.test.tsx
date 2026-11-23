// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { DesktopCheckoutActions } from './DesktopCheckoutActions.js';

const session = {
  id: 'sess-1',
  session_number: 'SES-001',
  counter_name: 'Caisse 01',
  status: 'OPEN'
} as any;

function renderActions(isDirectSubmitting = false) {
  render(
    <DesktopCheckoutActions
      totalTTC={12.5}
      cartLength={2}
      activeSession={session}
      isDirectSubmitting={isDirectSubmitting}
      onFastCash={vi.fn()}
      onOpenCheckout={vi.fn()}
    />
  );
}

describe('DesktopCheckoutActions', () => {
  it('shows the two checkout paths', () => {
    renderActions();
    expect((screen.getByRole('button', { name: /Encaisser espèces/i }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: /Paiement détaillé/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('locks both paths while the direct sale is submitting', () => {
    renderActions(true);
    expect((screen.getByRole('button', { name: /Encaisser espèces/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Paiement détaillé/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});
