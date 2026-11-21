// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { PurchaseDetailModal } from './PurchaseDetailModal.js';

function setModules(modules: string[]) {
  localStorage.setItem('aljazira_shop_info', JSON.stringify({
    shop_name: 'Mon Entreprise',
    modules_configured: '1',
    enabled_modules: JSON.stringify(modules)
  }));
}

const purchase = {
  id: 'p1',
  purchase_number: 'ACH-202610-001',
  supplier_id: 's1',
  supplier_name: 'Fournisseur Test',
  date: '2026-11-20',
  total_amount: 1200,
  payment_status: 'CREDIT',
  debt_remaining: 600,
  created_at: '2026-11-20T10:00:00.000Z',
  items: []
};

describe('PurchaseDetailModal TEJ action', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => purchase
    }) as any;
  });

  it('hides the Certificat RS action when TEJ is disabled', async () => {
    setModules([]);
    render(<PurchaseDetailModal isOpen purchaseId="p1" onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/ACH-202610-001/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: /Certificat RS/i })).toBeNull();
  });

  it('shows the Certificat RS action when TEJ is enabled', async () => {
    setModules(['tej_withholding']);
    render(<PurchaseDetailModal isOpen purchaseId="p1" onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/ACH-202610-001/)).toBeTruthy());
    expect(screen.getByRole('button', { name: /Certificat RS/i })).toBeTruthy();
  });
});
