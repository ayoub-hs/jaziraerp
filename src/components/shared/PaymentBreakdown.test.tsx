// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PaymentBreakdown, SettlementBadge, settlementView } from './PaymentBreakdown.js';

const ALL_TENDERS = {
  cash_paid: 3,
  cash_tendered: 4,
  change_given: 1,
  card_paid: 2,
  check_paid: 1,
  traite_paid: 1,
  transfer_paid: 1,
  wallet_paid: 1,
  credit_amount: 1,
  total_ttc: 10,
  total_due: 10,
  status: 'COMPLETED',
  settlement_status: 'PARTIALLY_PAID'
};

describe('PaymentBreakdown', () => {
  it('renders the canonical tender order, change and settlement lines', () => {
    render(<PaymentBreakdown sale={ALL_TENDERS} variant="full" />);
    for (const label of [
      'Espèces remises',
      'Espèces appliquées',
      'Carte',
      'Chèque',
      'Traite',
      'Virement',
      'Portefeuille',
      'Crédit',
      'Rendu',
      'Net encaissé',
      'Reste dû'
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText('Partiel')).toBeTruthy();
  });

  it('never derives PAID for a credit sale', () => {
    const view = settlementView({
      cash_paid: 0,
      credit_amount: 10,
      total_ttc: 10,
      total_due: 10,
      status: 'COMPLETED',
      settlement_status: 'PAID'
    });
    expect(view.status).toBe('CREDIT');
    render(<SettlementBadge sale={{ credit_amount: 10, total_ttc: 10, total_due: 10 }} />);
    expect(screen.getByText('À crédit')).toBeTruthy();
    expect(screen.queryByText('Payé')).toBeNull();
  });

  it('marks an uncleared cheque as receivable and a cleared one as paid', () => {
    expect(settlementView({
      check_paid: 10,
      total_ttc: 10,
      total_due: 10,
      status: 'COMPLETED',
      settlement_status: 'RECEIVABLE'
    }).status).toBe('RECEIVABLE');

    expect(settlementView({
      check_paid: 10,
      total_ttc: 10,
      total_due: 10,
      status: 'COMPLETED',
      settlement_status: 'PAID',
      amount_paid: 10,
      amount_receivable: 0
    }).status).toBe('PAID');
  });

  it('keeps a traite receivable until the server reports it settled', () => {
    const receivable = settlementView({
      traite_paid: 10,
      total_ttc: 10,
      total_due: 10,
      status: 'COMPLETED'
    });
    expect(receivable.status).toBe('RECEIVABLE');
    expect(receivable.amountReceivable).toBe(10);
  });

  it('T13: full variant hides zero tender lines and dedupes exact-cash tendered/applied', () => {
    render(<PaymentBreakdown sale={{
      cash_paid: 10, cash_tendered: 10, change_given: 0,
      total_ttc: 10, total_due: 10, status: 'COMPLETED', settlement_status: 'PAID'
    }} variant="full" />);
    expect(screen.getByText('Espèces remises')).toBeTruthy();
    expect(screen.queryByText('Espèces appliquées')).toBeNull();
    for (const label of ['Carte', 'Chèque', 'Traite', 'Virement', 'Portefeuille', 'Crédit', 'Rendu']) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.getByText('Net encaissé')).toBeTruthy();
    expect(screen.getByText('Reste dû')).toBeTruthy();
  });

  it('T13: split tenders each get exactly one line', () => {
    render(<PaymentBreakdown sale={{
      cash_paid: 3, cash_tendered: 4, change_given: 1, card_paid: 2,
      total_ttc: 5, total_due: 5, status: 'COMPLETED', settlement_status: 'PAID'
    }} variant="full" />);
    expect(screen.getByText('Espèces remises')).toBeTruthy();
    expect(screen.getByText('Espèces appliquées')).toBeTruthy();
    expect(screen.getByText('Carte')).toBeTruthy();
    expect(screen.queryByText('Chèque')).toBeNull();
    expect(screen.getByText('Rendu')).toBeTruthy();
  });
});
