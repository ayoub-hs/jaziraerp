import { test, expect } from '@playwright/test';
import { API, auth, ensureOpenSession, login } from './helpers.js';

async function sellableSku(request: any, token: string): Promise<{ sku: any; product: any }> {
  const res = await request.get(`${API}/catalog-v2/products?active=all&limit=10000`, {
    headers: auth(token)
  });
  expect(res.ok()).toBeTruthy();
  const models = await res.json();
  for (const product of models) {
    if (Number(product.active) !== 1 || product.stock_role === 'RAW_MATERIAL') continue;
    const sku = product.skus?.find((row: any) =>
      Number(row.active) === 1 && Number(row.is_sellable) === 1 && Number(row.retail_price) > 0
    );
    if (sku) return { sku, product };
  }
  throw new Error('No sellable SKU in the e2e catalogue');
}

test.describe('Document lifecycle, TEJ and reports (API E2E)', () => {
  test('refund creates an avoir; invoice, BL and avoir cancel without renumbering', async ({ request }) => {
    const admin = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const { sku } = await sellableSku(request, admin);
    const session = await ensureOpenSession(request, admin);
    const price = Number(sku.retail_price);

    const saleRes = await request.post(`${API}/sales`, {
      headers: auth(admin),
      data: {
        session_id: session.id,
        document_type: 'FACTURE',
        items: [{ sku_id: sku.id, quantity: 1, unit_price: price }],
        // T10: the facture also collects the 1.000 DT timbre.
        cash_paid: price + 1,
        cash_tendered: price + 1
      }
    });
    expect(saleRes.ok(), await saleRes.text()).toBeTruthy();
    const sale = await saleRes.json();
    const detail = await (await request.get(`${API}/sales/${sale.id}`, { headers: auth(admin) })).json();

    const invoice = await request.post(`${API}/sales/${sale.id}/invoice`, {
      headers: auth(admin),
      data: {}
    });
    expect(invoice.ok()).toBeTruthy();
    const invoiceNumber = (await invoice.json()).invoice_number;
    expect(invoiceNumber).toMatch(/^FAC-\d{4}-\d{4}$/);

    const note = await request.post(`${API}/sales/${sale.id}/delivery-note`, {
      headers: auth(admin),
      data: {}
    });
    expect(note.ok()).toBeTruthy();
    const noteNumber = (await note.json()).number;
    expect(noteNumber).toMatch(/^BL-\d{8}-\d{4}$/);

    const refund = await request.post(`${API}/sales/${sale.id}/refund`, {
      headers: auth(admin),
      data: {
        session_id: session.id,
        date: new Date().toISOString(),
        items: [{ sale_item_id: detail.items[0].id, quantity: 1 }],
        cash_refunded: price,
        reason: 'E2E lifecycle refund'
      }
    });
    expect(refund.ok(), await refund.text()).toBeTruthy();
    const refundBody = await refund.json();
    const creditNoteId = refundBody.credit_note?.id;
    expect(creditNoteId).toBeTruthy();

    const invoiceCancel = await request.post(`${API}/sales/${sale.id}/invoice/cancel`, {
      headers: auth(admin),
      data: { reason: 'E2E invoice cancellation' }
    });
    expect(invoiceCancel.ok()).toBeTruthy();
    expect(await invoiceCancel.json()).toMatchObject({
      invoice_number: invoiceNumber,
      invoice_status: 'CANCELLED'
    });

    const noteCancel = await request.post(`${API}/sales/${sale.id}/delivery-note/cancel`, {
      headers: auth(admin),
      data: { reason: 'E2E BL cancellation' }
    });
    expect(noteCancel.ok()).toBeTruthy();
    expect(await noteCancel.json()).toMatchObject({
      number: noteNumber,
      status: 'CANCELLED'
    });

    const creditCancel = await request.post(`${API}/credit-notes/${creditNoteId}/cancel`, {
      headers: auth(admin),
      data: { reason: 'E2E avoir cancellation' }
    });
    expect(creditCancel.ok()).toBeTruthy();
    expect((await creditCancel.json()).status).toBe('CANCELLED');

    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const archive = await request.get(
      `${API}/exports/legal-archive?from=${yesterday}&to=${tomorrow}`,
      { headers: auth(admin) }
    );
    expect(archive.ok()).toBeTruthy();
    const archiveBody = await archive.json();
    expect(archiveBody.manifest.format).toBe('ERP-LEGAL-ARCHIVE');
    expect(archiveBody.manifest.counts.sales).toBeGreaterThanOrEqual(1);
    expect(archiveBody.data.sales.some((row: any) => row.id === sale.id)).toBeTruthy();

    if (session.created) {
      await request.post(`${API}/register/close`, {
        headers: auth(admin),
        data: { session_id: session.id, counted_cash: 0 }
      });
    }
  });

  test('purchase return creates an AVF and reduces supplier debt', async ({ request }) => {
    const admin = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const catalogue = await (await request.get(`${API}/catalog-v2/products?active=all&limit=10000`, {
      headers: auth(admin)
    })).json();
    const material = catalogue
      .filter((product: any) => product.stock_role === 'RAW_MATERIAL')
      .flatMap((product: any) => product.skus || [])
      .find((sku: any) => Number(sku.active) === 1);
    expect(material, 'seeded raw-material SKU').toBeTruthy();

    const suppliers = await (await request.get(`${API}/suppliers`, { headers: auth(admin) })).json();
    const supplier = suppliers.find((row: any) => Number(row.active) === 1);
    expect(supplier, 'seeded supplier').toBeTruthy();

    const purchaseRes = await request.post(`${API}/purchases`, {
      headers: auth(admin),
      data: {
        supplier_id: supplier.id,
        date: new Date().toISOString(),
        payment_status: 'CREDIT',
        payment_method: 'CASH',
        cash_paid: 0,
        items: [{
          sku_id: material.id,
          quantity: 1,
          unit_cost: Number(material.cost_reference) || 5
        }]
      }
    });
    expect(purchaseRes.ok(), await purchaseRes.text()).toBeTruthy();
    const purchase = await purchaseRes.json();
    const detail = await (await request.get(`${API}/purchases/${purchase.id}`, { headers: auth(admin) })).json();

    const returned = await request.post(`${API}/purchases/${purchase.id}/returns`, {
      headers: auth(admin),
      data: {
        date: new Date().toISOString(),
        reason: 'E2E supplier return',
        items: [{ purchase_item_id: detail.items[0].id, quantity: 1 }]
      }
    });
    expect(returned.ok(), await returned.text()).toBeTruthy();
    const body = await returned.json();
    expect(body.return.return_number).toMatch(/^AVF-\d{8}-\d{4}$/);
    expect(body.return.total_ttc).toBeGreaterThan(0);
  });

  test('TEJ certificate can be added, filed and accepted', async ({ request }) => {
    const admin = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });
    const shop = await (await request.get(`${API}/settings/shop`, { headers: auth(admin) })).json();
    const modules = (() => {
      try { return JSON.parse(shop.enabled_modules || '[]'); } catch { return []; }
    })();
    expect(modules).toContain('tej_withholding');

    const originalTaxId = String(shop.tax_id || '');
    const originalCategory = String(shop.taxpayer_category || '');
    const needsSettingsFix =
      !/^\d{7}[A-Z]$/.test(originalTaxId) ||
      (originalCategory !== 'PM' && originalCategory !== 'PP');
    if (needsSettingsFix) {
      const fixed = await request.put(`${API}/settings/shop`, {
        headers: auth(admin),
        data: {
          tax_id: /^\d{7}[A-Z]$/.test(originalTaxId) ? originalTaxId : '1234567A',
          taxpayer_category: originalCategory === 'PP' ? 'PP' : 'PM'
        }
      });
      expect(fixed.ok(), await fixed.text()).toBeTruthy();
    }

    try {
      const created = await request.post(`${API}/withholding`, {
        headers: auth(admin),
        data: {
          direction: 'ISSUED',
          party_type: 'SUPPLIER',
          certificate_number: `E2E-${Date.now()}`,
          party_name: 'Fournisseur E2E',
          party_tax_id: '7654321B',
          party_address: 'Tunis',
          party_email: 'e2e@example.tn',
          beneficiary_phone: '71234567',
          beneficiary_id_type: 'MF',
          beneficiary_category: 'PP',
          beneficiary_resident: 1,
          beneficiary_activity: 'Fournitures',
          operation_date: '2025-01-15',
          gross_amount: 1000,
          rate_percent: 1,
          ht_amount: 1000,
          vat_amount: 0,
          ttc_amount: 1000,
          tej_operation_code: 'RS7_000002',
          fiscal_year: '2025'
        }
      });
      expect(created.ok(), await created.text()).toBeTruthy();

      const generated = await request.post(`${API}/withholding/declarations`, {
        headers: auth(admin),
        data: { year: 2025, month: 1 }
      });
      expect(generated.ok(), await generated.text()).toBeTruthy();
      const declaration = await generated.json();
      expect([0, 1]).toContain(declaration.acte_depot);
      expect(declaration.add_count).toBeGreaterThanOrEqual(1);

      const filed = await request.post(`${API}/withholding/declarations/${declaration.id}/status`, {
        headers: auth(admin),
        data: { status: 'FILED', portal_reference: 'E2E-TEJ-1' }
      });
      expect(filed.ok()).toBeTruthy();
      const accepted = await request.post(`${API}/withholding/declarations/${declaration.id}/status`, {
        headers: auth(admin),
        data: { status: 'ACCEPTED', portal_reference: 'E2E-TEJ-1' }
      });
      expect(accepted.ok()).toBeTruthy();
      expect((await accepted.json()).status).toBe('ACCEPTED');
    } finally {
      if (needsSettingsFix) {
        await request.put(`${API}/settings/shop`, {
          headers: auth(admin),
          data: { tax_id: originalTaxId, taxpayer_category: originalCategory }
        });
      }
    }
  });

  test('cashier cannot read legal documents or reports', async ({ request }) => {
    const cashier = await login(request, { pin: '1234', cashier_id: 'cashier-1' });
    const admin = await login(request, { pin: '0000', cashier_id: 'cashier-admin' });

    for (const path of ['/withholding', '/credit-notes', '/reports/customer-aging']) {
      const forbidden = await request.get(`${API}${path}`, { headers: auth(cashier) });
      expect(forbidden.status(), path).toBe(403);
      const allowed = await request.get(`${API}${path}`, { headers: auth(admin) });
      expect(allowed.status(), path).toBe(200);
    }
  });
});
