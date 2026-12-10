// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CreatePurchaseModal } from './CreatePurchaseModal.js';
import type { SkuCatalogItem, Supplier, TaxProfile } from '../../types/index.js';

const supplier: Supplier = {
  id: 's1',
  name: 'Fournisseur Test'
};

const product: SkuCatalogItem = {
  id: 'p1',
  product_model_id: 'model-p1',
  product_name: 'Produit Test',
  code: 'SKU-P1',
  variant_label: '1L',
  base_uom: 'L',
  stock_quantity: 0,
  min_stock: 1,
  cost_reference: 10.000,
  retail_price: 20.000,
  wholesale_price: 15.000,
  is_sellable: 1,
  track_stock: 1,
  item_type: 'SIMPLE',
  active: 1
};

const reducedPurchaseProfile: TaxProfile = {
  ...({
    id: 'pp2',
    code: 'PURCHASE_5',
    label: 'Achats 5%',
    applies_to: 'PURCHASE',
    active: 1,
    components: [
      {
        id: 'vat5',
        code: 'TVA_5_ACHAT',
        label: 'TVA 5% achat',
        kind: 'VAT',
        calc_type: 'PERCENT',
        rate: 5,
        fixed_amount: null,
        base: 'LINE_NET',
        price_includes: 0,
        in_vat_base: 0,
        recoverable: 1,
        applies_to: 'PURCHASE',
        verification_status: 'DRAFT',
        active: 1,
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
        sort_order: 10
      }
    ],
    created_at: '2026-01-01',
    updated_at: '2026-01-01'
  } as TaxProfile)
};

const purchaseProfile: TaxProfile = {
  id: 'pp1',
  code: 'PURCHASE_19',
  label: 'Achats 19%',
  applies_to: 'PURCHASE',
  active: 1,
  components: [
    {
      id: 'vat19',
      code: 'TVA_19_ACHAT',
      label: 'TVA 19% achat',
      kind: 'VAT',
      calc_type: 'PERCENT',
      rate: 19,
      fixed_amount: null,
      base: 'LINE_NET',
      price_includes: 0,
      in_vat_base: 0,
      recoverable: 1,
      applies_to: 'PURCHASE',
      verification_status: 'DRAFT',
      active: 1,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
      sort_order: 10
    }
  ],
  created_at: '2026-01-01',
  updated_at: '2026-01-01'
};

describe('CreatePurchaseModal purchase tax', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn(async (url: string, options?: any) => {
      if (url.includes('/api/tax/profiles')) {
        return { ok: true, json: async () => [purchaseProfile, reducedPurchaseProfile] };
      }
      if (url === '/api/settings/shop') {
        return {
          ok: true,
          json: async () => ({ default_purchase_tax_profile_id: 'pp1' })
        };
      }
      if (url.includes('/api/catalog-v2/products')) {
        return {
          ok: true,
          json: async () => [{
            id: 'model-p1',
            name: 'Produit Test',
            item_type: 'SIMPLE',
            stock_role: 'GOODS',
            active: 1,
            skus: [{ ...product, active: 1, purchase_tax_profile_id: null, uoms: [], barcodes: [] }]
          }]
        };
      }
      if (url.includes('/api/catalog-v2/skus/')) {
        return {
          ok: true,
          json: async () => ({
            ...product,
            product_id: 'model-p1',
            product_name: 'Produit Test',
            active: 1,
            uoms: [],
            barcodes: []
          })
        };
      }
      if (url === '/api/purchases' && options?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            id: 'po-1',
            purchase_number: 'PO-20261120-0001',
            supplier_invoice_number: '20262803',
            total_amount: 23.8
          })
        };
      }
      if (url === '/api/withholding/from-purchase/po-1') {
        return {
          ok: true,
          json: async () => ({
            certificate_number: '20262803',
            withheld_amount: 0.238,
            net_amount: 23.562
          })
        };
      }
      return { ok: false, json: async () => ({ error: `Unhandled ${url}` }) };
    }) as any;
  });

  it('previews HT/TVA/TTC and submits the selected purchase profile', async () => {
    const { container } = render(
      <CreatePurchaseModal
        isOpen={true}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        suppliers={[supplier]}
        initialSupplierId="s1"
      />
    );

    await waitFor(() => {
      expect(screen.getAllByRole('option', { name: /Achats 19%/i }).length).toBeGreaterThan(0);
    });

    const productInput = screen.getByLabelText('Article de la ligne 1');
    fireEvent.focus(productInput);
    const productOption = await screen.findByRole('option', { name: /Produit Test/i });
    fireEvent.click(productOption);

    fireEvent.change(screen.getByLabelText('Quantité ligne 1'), { target: { value: '2' } });

    await waitFor(() => {
      expect(screen.getAllByText('23.800').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('20.000').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3.800').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la Réception/i }));

    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) => url === '/api/purchases' && options?.method === 'POST'
      );
      expect(calls).toHaveLength(1);
      const body = JSON.parse(calls[0][1].body);
      expect(body.tax_profile_id).toBe('pp1');
      expect(body.items[0]).toMatchObject({
        sku_id: 'p1',
        quantity: 2,
        unit_cost: 10
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/Achat enregistré/i)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Générer le certificat RS/i }));
    await waitFor(() => {
      expect(screen.getByText('20262803')).toBeTruthy();
    });
  });

  it('submits an achat sans facture with no tax profile and the full price as cost', async () => {
    const { container } = render(
      <CreatePurchaseModal
        isOpen={true}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        suppliers={[supplier]}
        initialSupplierId="s1"
      />
    );

    const productInput = screen.getByLabelText('Article de la ligne 1');
    fireEvent.focus(productInput);
    const productOption = await screen.findByRole('option', { name: /Produit Test/i });
    fireEvent.click(productOption);
    fireEvent.click(screen.getByRole('button', { name: 'Achat sans facture' }));

    fireEvent.change(screen.getByLabelText('Quantité ligne 1'), { target: { value: '2' } });

    await waitFor(() => {
      expect(screen.getAllByText('20.000').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la Réception/i }));
    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) => url === '/api/purchases' && options?.method === 'POST'
      );
      expect(calls).toHaveLength(1);
      const body = JSON.parse(calls[0][1].body);
      expect(body.has_invoice).toBe(0);
      expect(body.tax_profile_id).toBeNull();
      expect(body.items[0]).toMatchObject({ sku_id: 'p1', quantity: 2, unit_cost: 10 });
      expect(body.items[0].tax_profile_id).toBeUndefined();
    });
  });

  it('submits an explicit line tax profile override and previews its rate', async () => {
    const { container } = render(
      <CreatePurchaseModal
        isOpen={true}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        suppliers={[supplier]}
        initialSupplierId="s1"
      />
    );

    await waitFor(() => {
      expect(screen.getAllByRole('option', { name: /Achats 19%/i }).length).toBeGreaterThan(0);
    });

    const productInput = screen.getByLabelText('Article de la ligne 1');
    fireEvent.focus(productInput);
    const productOption = await screen.findByRole('option', { name: /Produit Test/i });
    fireEvent.click(productOption);

    const row = container.querySelector('tbody tr');
    expect(row).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Quantité ligne 1'), { target: { value: '2' } });

    const lineProfile = screen.getByLabelText(/Profil fiscal de la ligne/i);
    fireEvent.change(lineProfile, { target: { value: 'pp2' } });

    await waitFor(() => {
      expect(screen.getAllByText('21.000').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('1.000').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la Réception/i }));

    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) => url === '/api/purchases' && options?.method === 'POST'
      );
      expect(calls).toHaveLength(1);
      const body = JSON.parse(calls[0][1].body);
      expect(body.items[0].tax_profile_id).toBe('pp2');
    });
  });

  it('requires and submits a real lot for a lot-tracked SKU', async () => {
    const lotProduct: SkuCatalogItem = {
      ...product,
      id: 'p-lot',
      product_model_id: 'model-lot',
      product_name: 'Yaourt',
      code: 'SKU-LOT',
      variant_label: null,
      track_lots: 1
    };
    const baseFetch = global.fetch as any;
    global.fetch = vi.fn(async (url: string, options?: any) => {
      if (url.includes('/api/catalog-v2/products')) {
        return {
          ok: true,
          json: async () => [{
            id: 'model-lot',
            name: 'Yaourt',
            item_type: 'SIMPLE',
            stock_role: 'GOODS',
            active: 1,
            skus: [{ ...lotProduct, active: 1, purchase_tax_profile_id: null, uoms: [], barcodes: [] }]
          }]
        };
      }
      if (url.includes('/api/catalog-v2/skus/')) {
        return {
          ok: true,
          json: async () => ({
            ...lotProduct,
            product_id: 'model-lot',
            product_name: 'Yaourt',
            active: 1,
            uoms: [],
            barcodes: []
          })
        };
      }
      return baseFetch(url, options);
    }) as any;

    render(
      <CreatePurchaseModal
        isOpen={true}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        suppliers={[supplier]}
        initialSupplierId="s1"
      />
    );

    const productInput = screen.getByLabelText('Article de la ligne 1');
    fireEvent.focus(productInput);
    const productOption = await screen.findByRole('option', { name: /Yaourt/i });
    fireEvent.click(productOption);

    await waitFor(() => {
      expect(screen.getByLabelText('Numéro de lot de la ligne 1')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la Réception/i }));
    await waitFor(() => {
      expect(screen.getByText(/numéro de lot est obligatoire/i)).toBeTruthy();
    });
    const blocked = (global.fetch as any).mock.calls.filter(
      ([url, options]: any[]) => url === '/api/purchases' && options?.method === 'POST'
    );
    expect(blocked).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Numéro de lot de la ligne 1'), {
      target: { value: 'LOT-2027' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la Réception/i }));

    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) => url === '/api/purchases' && options?.method === 'POST'
      );
      expect(calls).toHaveLength(1);
      const body = JSON.parse(calls[0][1].body);
      expect(body.items[0]).toMatchObject({
        sku_id: 'p-lot',
        quantity: 1,
        lot_code: 'LOT-2027'
      });
      expect(body.items[0].expiry_date).toBeUndefined();
    });
  });

  it('requires one serial per unit and sends the list', async () => {
    const serialProduct: SkuCatalogItem = {
      ...product,
      id: 'p-serial',
      product_model_id: 'model-serial',
      product_name: 'Téléphone',
      code: 'SKU-SERIAL',
      variant_label: null,
      track_serials: 1
    };
    const baseFetch = global.fetch as any;
    global.fetch = vi.fn(async (url: string, options?: any) => {
      if (url.includes('/api/catalog-v2/products')) {
        return {
          ok: true,
          json: async () => [{
            id: 'model-serial',
            name: 'Téléphone',
            item_type: 'SIMPLE',
            stock_role: 'GOODS',
            active: 1,
            skus: [{ ...serialProduct, active: 1, purchase_tax_profile_id: null, uoms: [], barcodes: [] }]
          }]
        };
      }
      if (url.includes('/api/catalog-v2/skus/')) {
        return {
          ok: true,
          json: async () => ({
            ...serialProduct,
            product_id: 'model-serial',
            product_name: 'Téléphone',
            active: 1,
            uoms: [],
            barcodes: []
          })
        };
      }
      return baseFetch(url, options);
    }) as any;

    render(
      <CreatePurchaseModal
        isOpen={true}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        suppliers={[supplier]}
        initialSupplierId="s1"
      />
    );

    const productInput = screen.getByLabelText('Article de la ligne 1');
    fireEvent.focus(productInput);
    const productOption = await screen.findByRole('option', { name: /Téléphone/i });
    fireEvent.click(productOption);
    fireEvent.change(screen.getByLabelText('Quantité ligne 1'), { target: { value: '2' } });

    const serialInput = await screen.findByLabelText('Numéros de série de la ligne 1');
    fireEvent.change(serialInput, { target: { value: '356789012345678\n356789012345679' } });

    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la Réception/i }));
    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) => url === '/api/purchases' && options?.method === 'POST'
      );
      expect(calls).toHaveLength(1);
      const body = JSON.parse(calls[0][1].body);
      expect(body.items[0].serial_numbers).toEqual([
        '356789012345678',
        '356789012345679'
      ]);
    });
  });
});
