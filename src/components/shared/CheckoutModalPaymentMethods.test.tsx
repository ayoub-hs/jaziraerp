// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CheckoutModal } from './CheckoutModal.js';
import type { CartItem, RegisterSession } from '../../types/index.js';

const item: CartItem = {
  cart_item_id: 'item-1',
  product_id: 'prod-1',
  name: 'Produit',
  unit_price: 10,
  quantity: 1,
  pack_multiplier: 1
};

const session: RegisterSession = {
  id: 'ses-1',
  session_number: 'SES-01',
  counter_name: 'Caisse 1',
  opened_at: '2026-11-21',
  opening_cash: 0,
  status: 'OPEN'
};

function renderCheckout() {
  return render(
    <CheckoutModal
      isOpen={true}
      onClose={vi.fn()}
      items={[item]}
      customer={null}
      activeSession={session}
      onCompleteSale={vi.fn()}
      onPrintReceipt={vi.fn()}
      onPrintInvoice={vi.fn()}
    />
  );
}

describe('CheckoutModal payment-method policy', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows cash only when every other tender is disabled', () => {
    localStorage.setItem('aljazira_shop_info', JSON.stringify({
      shop_name: 'Mon Entreprise',
      modules_configured: '1',
      enabled_modules: '[]',
      enabled_payment_methods: JSON.stringify(['CASH'])
    }));

    renderCheckout();

    expect(screen.getByRole('button', { name: /Espèces/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Chèque/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Carte CB/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Mixte/i })).toBeNull();
  });

  it('shows enabled tenders and split only when at least two methods exist', () => {
    localStorage.setItem('aljazira_shop_info', JSON.stringify({
      shop_name: 'Mon Entreprise',
      modules_configured: '1',
      enabled_modules: '[]',
      enabled_payment_methods: JSON.stringify(['CASH', 'CARD'])
    }));

    renderCheckout();

    expect(screen.getByRole('button', { name: /Carte CB/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Chèque/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Mixte/i })).toBeTruthy();
  });
});
