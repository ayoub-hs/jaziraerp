// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ReportsTab } from './ReportsTab';

describe('ReportsTab Financial Modernization & Analytics', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders report navigation and quick date presets including 7 derniers jours and Cette année', async () => {
    const mockSalesData = {
      summary: {
        total_sales_count: 5,
        total_ttc: 500.0,
        total_cash: 400.0,
        total_wallet: 50.0,
        total_credit: 50.0
      },
      customer_sales: [
        {
          customer_id: 'cust-1',
          customer_name: 'Client Test Alpha',
          sale_count: 3,
          total_ttc: 350.0,
          net_ttc: 350.0
        }
      ]
    };

    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/reports/sales-by-customer')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockSalesData)
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({})
      });
    });

    global.fetch = fetchSpy;
    window.fetch = fetchSpy;

    render(<ReportsTab />);

    // Top Header
    expect(screen.getByText(/Rapports Financiers & Opérationnels/i)).toBeTruthy();

    // 4 Tabs
    expect(screen.getByText(/1\. Ventes par Client/i)).toBeTruthy();
    expect(screen.getByText(/2\. Ventes par Caisse/i)).toBeTruthy();
    expect(screen.getByText(/3\. Règlements Créances Clients/i)).toBeTruthy();
    expect(screen.getByText(/4\. Valorisation du Stock/i)).toBeTruthy();

    // Quick presets
    const btn7Days = screen.getByRole('button', { name: /7 derniers jours/i });
    const btnThisYear = screen.getByRole('button', { name: /Cette année/i });
    expect(btn7Days).toBeTruthy();
    expect(btnThisYear).toBeTruthy();

    // Clicking 7 derniers jours triggers fetch
    fireEvent.click(btn7Days);
    expect(fetchSpy).toHaveBeenCalled();

    // Liquidity rate badge is rendered
    await waitFor(() => {
      expect(screen.getByText(/90.0% Encaissé Immédiat/i)).toBeTruthy();
      expect(screen.getAllByText('Client Test Alpha').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('renders modern debt recovery charts and statistics when DEBT_PAYMENTS tab is active', async () => {
    const mockDebtData = {
      summary: {
        total_payments_count: 2,
        total_amount_paid: 120.0
      },
      payments: [
        {
          id: 'pay-1',
          customer_id: 'c-1',
          customer_name: 'Mohamed Ali',
          amount: 80.0,
          payment_method: 'ESPECES',
          date: '2026-10-25T10:00:00Z'
        },
        {
          id: 'pay-2',
          customer_id: 'c-2',
          customer_name: 'Société Jazira',
          amount: 40.0,
          payment_method: 'CHEQUE',
          date: '2026-10-25T11:00:00Z'
        }
      ]
    };

    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/reports/customer-debt-payments')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockDebtData)
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({})
      });
    });

    global.fetch = fetchSpy;
    window.fetch = fetchSpy;

    render(<ReportsTab />);

    // Click tab 3
    fireEvent.click(screen.getByText(/3\. Règlements Créances Clients/i));

    await waitFor(() => {
      // Efficacité de Recouvrement
      expect(screen.getByText(/Efficacité de Recouvrement/i)).toBeTruthy();
      // Ticket moyen per operation (120 / 2 = 60 DT)
      expect(screen.getByText(/Ticket Moyen Règlement/i)).toBeTruthy();
      expect(screen.getByText(/60.000 DT/i)).toBeTruthy();
      // Ranked Top clients
      expect(screen.getByText(/Top Clients en Recouvrement/i)).toBeTruthy();
      expect(screen.getAllByText('Mohamed Ali').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Société Jazira').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('renders the negative-stock discrepancy report with current shortages and recent events', async () => {
    const mockNegativeStock = {
      products: [
        {
          id: 'p-neg',
          name: 'Javel 5L',
          size_label: '5L',
          product_name: 'Javel',
          category: 'Entretien',
          stock_quantity: -3,
          unit_cost: 2,
          stock_cost_value: -6,
          stock_policy: 'ALLOW_NEGATIVE'
        }
      ],
      materials: [
        {
          id: 'm-neg',
          name: 'Sel fin',
          category: 'Matière',
          unit: 'kg',
          stock_quantity: -1,
          unit_cost: 1.5,
          stock_cost_value: -1.5
        }
      ],
      recent_events: [
        {
          at: '2026-11-21T10:00:00Z',
          sale_id: 'sale-neg',
          receipt_number: 'REC-0001',
          actor_name: 'Ahmed',
          items: [{ name: 'Javel 5L (5L)', stock_after: -3 }]
        }
      ],
      summary: {
        product_count: 1,
        material_count: 1,
        product_shortage_units: 3,
        material_shortage_units: 1,
        grand_total_cost_impact: 7.5
      }
    };

    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/reports/negative-stock')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockNegativeStock) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchSpy;
    window.fetch = fetchSpy;

    render(<ReportsTab />);
    fireEvent.click(screen.getByText(/5\. Stock Négatif/i));

    await waitFor(() => {
      expect(screen.getAllByText(/Javel 5L/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/Sel fin/)).toBeTruthy();
      expect(screen.getByText(/7\.500 DT/)).toBeTruthy();
      expect(screen.getByText(/Reçu REC-0001/)).toBeTruthy();
      expect(screen.getByText(/Dernières ventes ayant passé un stock en négatif/i)).toBeTruthy();
    });
  });

  it('manages date form strictly in DD/MM/YYYY (JJ/MM/AAAA) format with presets and validation', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ customer_sales: [], summary: {} })
    });
    global.fetch = fetchSpy;
    window.fetch = fetchSpy;

    render(<ReportsTab />);

    // Check placeholder / labels
    expect(screen.getByText(/Période \(JJ\/MM\/AAAA\) :/i)).toBeTruthy();

    const startInput = screen.getByLabelText(/Date de début/i) as HTMLInputElement;
    const endInput = screen.getByLabelText(/Date de fin/i) as HTMLInputElement;

    expect(startInput).toBeTruthy();
    expect(endInput).toBeTruthy();
    expect(startInput.placeholder).toBe('JJ/MM/AAAA');
    expect(endInput.placeholder).toBe('JJ/MM/AAAA');

    // Default dates match DD/MM/YYYY regex
    expect(startInput.value).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(endInput.value).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);

    // Click "Aujourd'hui" preset
    fireEvent.click(screen.getByRole('button', { name: "Aujourd'hui" }));
    expect(startInput.value).toBe(endInput.value);
    expect(startInput.value).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);

    // Click "Ce mois" preset
    fireEvent.click(screen.getByRole('button', { name: 'Ce mois' }));
    expect(startInput.value.startsWith('01/')).toBe(true);

    // Type invalid date and click refresh button -> displays validation warning
    fireEvent.change(startInput, { target: { value: '99/99/9999' } });
    const refreshBtn = screen.getByTitle(/Actualiser/i);
    fireEvent.click(refreshBtn);

    expect(screen.getByText(/Format de date invalide/i)).toBeTruthy();
  });
});
