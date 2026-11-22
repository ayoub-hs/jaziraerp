// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ContainersTab } from './ContainersTab.js';
import type { ContainerType, Customer } from '../../../types/index.js';

const containerType: ContainerType = {
  id: 'ct-1',
  name: 'Bidon 5L',
  capacity_liters: 5,
  stock_quantity: 12,
  total_loaned_out: 3
};

const customer: Customer = {
  id: 'cust-1',
  name: 'Client Test',
  type: 'RETAIL',
  reseller_discount_percent: 0,
  wallet_balance: 0
};

describe('ContainersTab', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => cleanup());

  it('loads current loans and movement history for the selected tab', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url: any) => {
      const u = String(url);
      if (u === '/api/containers/loans') {
        return Promise.resolve({
          ok: true,
          json: async () => [{
            customer_id: 'cust-1',
            customer_name: 'Client Test',
            container_type_id: 'ct-1',
            container_type_name: 'Bidon 5L',
            quantity_owed: 2
          }]
        } as any);
      }
      if (u === '/api/containers/transactions') {
        return Promise.resolve({
          ok: true,
          json: async () => [{
            id: 'tx-1',
            date: '2026-11-21T10:00:00Z',
            customer_name: 'Client Test',
            container_type_name: 'Bidon 5L',
            action: 'GIVE',
            quantity: 2,
            notes: 'Livraison'
          }]
        } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${u}`));
    });

    render(
      <ContainersTab
        containerTypes={[containerType]}
        customers={[customer]}
        onRefreshData={vi.fn()}
      />
    );

    expect(screen.getByText('Suivi des Consignes & Emballages')).toBeTruthy();
    expect(screen.getByText('Bidon 5L')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText('Prêts de Contenants en Cours (1)')).toBeTruthy();
      expect(screen.getByText('Journal des Mouvements de Consignes (1)')).toBeTruthy();
    });

    expect(screen.getByText('PRÊT (GIVE)')).toBeTruthy();
    expect(screen.getByText('Livraison')).toBeTruthy();
  });

  it('opens the give/return modal from a card and the delete dialog from the trash button', async () => {
    const onRefreshData = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url: any, opts: any) => {
      const u = String(url);
      if (u === '/api/containers/loans' || u === '/api/containers/transactions') {
        return Promise.resolve({ ok: true, json: async () => [] } as any);
      }
      if (u === '/api/containers/types/ct-1' && opts?.method === 'DELETE') {
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${u}`));
    });

    render(
      <ContainersTab
        containerTypes={[containerType]}
        customers={[customer]}
        onRefreshData={onRefreshData}
      />
    );

    await waitFor(() => expect(screen.getByText('Prêts de Contenants en Cours (0)')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Prêter' }));
    expect(screen.getByText('Consignes — Prêt / Restitution')).toBeTruthy();

    fireEvent.click(screen.getByTitle('Supprimer le type de contenant'));
    expect(screen.getByText('Supprimer le Type de Contenant')).toBeTruthy();
    fireEvent.click(screen.getByText('Supprimer'));

    await waitFor(() => expect(onRefreshData).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledWith('/api/containers/types/ct-1', { method: 'DELETE' });
  });
});
