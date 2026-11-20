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

  it('auto-fills the RS7 rate from the selected TEJ operation code', async () => {
    render(<WithholdingView customers={[]} suppliers={[]} />);

    fireEvent.click(screen.getByRole('button', { name: /Nouveau Certificat/i }));
    const directionSelect = (screen.getAllByRole('combobox') as HTMLSelectElement[]).find(
      select => [...select.options].some(option => option.value === 'FOURNISSEUR')
    );
    expect(directionSelect).toBeTruthy();
    fireEvent.change(directionSelect!, { target: { value: 'FOURNISSEUR' } });

    const codeSelect = (await screen.findAllByRole('combobox') as HTMLSelectElement[]).find(
      select => [...select.options].some(option => option.value === 'RS7_000002')
    ) as HTMLSelectElement;
    const rateSelect = (screen.getAllByRole('combobox') as HTMLSelectElement[]).find(
      select => [...select.options].some(option => option.value === '0.5')
    ) as HTMLSelectElement;
    expect(codeSelect).toBeTruthy();
    expect(rateSelect).toBeTruthy();

    fireEvent.change(codeSelect, { target: { value: 'RS7_000002' } });
    expect(rateSelect.value).toBe('1');

    fireEvent.change(codeSelect, { target: { value: 'RS7_000003' } });
    expect(rateSelect.value).toBe('0.5');

    fireEvent.change(codeSelect, { target: { value: 'RS7_000006' } });
    expect(rateSelect.value).toBe('0');

    fireEvent.change(codeSelect, { target: { value: 'RS7_000001' } });
    expect(rateSelect.value).toBe('1.5');
  });

  it('derives the PP/PM category from the full matricule fiscal', async () => {
    render(<WithholdingView customers={[]} suppliers={[]} />);

    fireEvent.click(screen.getByRole('button', { name: /Nouveau Certificat/i }));
    const mfInput = screen.getByPlaceholderText(/1168830\/P\/A\/M\/000/i);
    const categorySelect = (screen.getAllByRole('combobox') as HTMLSelectElement[]).find(
      select => [...select.options].some(option => option.value === 'PM') &&
        [...select.options].some(option => option.value === 'PP')
    );
    expect(categorySelect).toBeTruthy();
    expect(categorySelect!.value).toBe('');

    fireEvent.change(mfInput, { target: { value: '1168830/P/A/M/000' } });
    expect(categorySelect!.value).toBe('PM');
    expect(screen.getByText(/catégorie M → PM/i)).toBeTruthy();

    fireEvent.change(mfInput, { target: { value: '1168830/P/A/C/000' } });
    expect(categorySelect!.value).toBe('PP');
    expect(screen.getByText(/catégorie C → PP/i)).toBeTruthy();
  });

  it('opens the TEJ certificate editor with the stored fields', async () => {
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/withholding') {
        return {
          ok: true,
          json: async () => [{
            id: 'cert-1',
            certificate_number: 'CRS-2026-0001',
            direction: 'ISSUED',
            party_type: 'SUPPLIER',
            party_name: 'Fournisseur Test',
            party_tax_id: '7654321B',
            operation_date: '2026-11-19',
            gross_amount: 1000,
            rate_percent: 1.5,
            withheld_amount: 15,
            net_amount: 985,
            amount_words: '...',
            tej_operation_code: 'RS7_000001',
            beneficiary_id_type: 'MF',
            beneficiary_category: 'PM',
            beneficiary_resident: 1,
            beneficiary_phone: '+216 74 000 000',
            fiscal_year: '2026',
            cnpc: 0,
            p_charge: 0,
            ht_amount: 1000,
            vat_rate: 0,
            vat_amount: 0,
            ttc_amount: 1000,
            tej_taxes_json: '[{"code":"FODEC","taux":1,"amount":10}]',
            tej_status: 'FILED',
            tej_action: 'MODIFY',
            status: 'VALIDATED',
            created_at: '2026-11-19T08:00:00.000Z',
            updated_at: '2026-11-19T08:00:00.000Z'
          }]
        };
      }
      if (url === '/api/withholding/declarations?limit=24') {
        return { ok: true, json: async () => [] };
      }
      return { ok: false, json: async () => ({ error: `Unhandled ${url}` }) };
    }) as any;

    render(<WithholdingView customers={[]} suppliers={[]} />);

    await waitFor(() => {
      expect(screen.getByText('CRS-2026-0001')).toBeTruthy();
    });
    fireEvent.click(screen.getByTitle('Modifier les données TEJ'));

    await waitFor(() => {
      expect(screen.getByText('Modifier le certificat')).toBeTruthy();
    });
    expect(
      (screen.getAllByRole('combobox') as HTMLSelectElement[]).some(select => select.value === 'RS7_000001')
    ).toBe(true);
    expect(screen.getByDisplayValue('FODEC')).toBeTruthy();
    expect(screen.getByText(/déclaration rectificative \(ModifierCertificats\)/i)).toBeTruthy();
  });
});
