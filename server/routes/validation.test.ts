import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb } from '../../tests/testApp.js';

describe('Numeric validation and error handling (F9)', () => {
  let seed: {
    familyId: string;
    formulationId: string;
    productId: string;
    customerId: string;
    supplierId: string;
    materialId: string;
    containerTypeId: string;
    sessionId: string;
  };

  beforeEach(async () => {
    resetTestDb();
    const product = await request(app).post('/api/catalog-v2/products').send({
      name: 'Validation Dish Soap 1L',
      item_type: 'SIMPLE',
      stock_role: 'FINISHED',
      skus: [{ code: 'SKU-VALIDATION', base_uom: 'L', retail_price: 10, wholesale_price: 8, cost_reference: 5 }]
    });
    expect(product.status).toBe(201);
    const material = await request(app).post('/api/catalog-v2/products').send({
      name: 'Validation Material',
      item_type: 'SIMPLE',
      stock_role: 'RAW_MATERIAL',
      skus: [{ code: 'SKU-VAL-MAT', base_uom: 'kg', is_sellable: false, cost_reference: 5, retail_price: 0 }]
    });
    expect(material.status).toBe(201);
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: product.body.skus[0].id,
      output_qty: 1,
      lines: [{ component_sku_id: material.body.skus[0].id, qty_base: 1 }]
    });
    expect(bom.status).toBe(201);
    const cust = await request(app).post('/api/customers').send({ name: 'Validation Customer', type: 'RETAIL' });
    const sup = await request(app).post('/api/suppliers').send({ name: 'Validation Supplier' });
    const ctype = await request(app).post('/api/containers/types').send({
      name: 'Validation Bidon 5L', capacity_liters: 5, stock_quantity: 20
    });
    const sess = await request(app).post('/api/register/open').send({ counter_name: 'Validation Counter', opening_cash: 100 });

    seed = {
      familyId: product.body.id,
      formulationId: bom.body.id,
      productId: product.body.skus[0].id,
      customerId: cust.body.id,
      supplierId: sup.body.id,
      materialId: material.body.skus[0].id,
      containerTypeId: ctype.body.id,
      sessionId: sess.body.id
    };
  });

  // Row 1: Purchase quantity: "abc"
  it('rejects purchase with non-numeric quantity "abc" with 400 and French message', async () => {
    const res = await request(app).post('/api/purchases').send({
      supplier_id: seed.supplierId,
      items: [
        {
          item_type: 'RESALE_PRODUCT',
          sku_id: seed.materialId,
          quantity: 'abc',
          unit_cost: 10
        }
      ]
    });
    expect(res.status).toBe(400);
    expect(res.body.error).not.toMatch(/NOT NULL|constraint failed|SQLITE/i);
    expect(res.body.error).toMatch(/quantité|valide|positif/i);
  });

  // Row 2: Production units_produced: "abc"
  it('rejects production batch with units_produced "abc" with 400 and French message', async () => {
    const res = await request(app).post('/api/production/batches').send({
      bom_id: seed.formulationId,
      qty_planned: 'abc'
    });
    expect(res.status).toBe(400);
    expect(res.body.error).not.toMatch(/NOT NULL|constraint failed|SQLITE/i);
    expect(res.body.error).toMatch(/quantité|valide|positif/i);
  });

  // Row 3: Cash movement amount: "abc"
  it('rejects cash movement with amount "abc" with 400 and French message', async () => {
    const res = await request(app).post('/api/register/movement').send({
      session_id: seed.sessionId,
      type: 'CASH_IN',
      amount: 'abc',
      reason: 'Test non-numeric float'
    });
    expect(res.status).toBe(400);
    expect(res.body.error).not.toMatch(/NOT NULL|constraint failed|SQLITE/i);
    expect(res.body.error).toMatch(/montant|valide|positif/i);
  });

  // Row 4: Customer payment amount: "abc"
  it('rejects customer payment with amount "abc" with 400 and French message (no SQL text)', async () => {
    const res = await request(app).post(`/api/customers/${seed.customerId}/payments`).send({
      amount: 'abc',
      payment_method: 'Cash'
    });
    expect(res.status).toBe(400);
    expect(res.body.error).not.toMatch(/NOT NULL|constraint failed|SQLITE/i);
    expect(res.body.error).toMatch(/montant|valide|positif/i);
  });

  // Row 5: Supplier payment amount: "abc"
  it('rejects supplier payment with amount "abc" with 400 and French message (no SQL text)', async () => {
    const res = await request(app).post(`/api/suppliers/${seed.supplierId}/payments`).send({
      amount: 'abc',
      payment_method: 'Cash'
    });
    expect(res.status).toBe(400);
    expect(res.body.error).not.toMatch(/NOT NULL|constraint failed|SQLITE/i);
    expect(res.body.error).toMatch(/montant|valide|positif/i);
  });

  // Row 6: Container PUT stock_quantity: "abc"
  it('rejects container PUT with stock_quantity "abc" with 400 and French message', async () => {
    const res = await request(app).put(`/api/containers/types/${seed.containerTypeId}`).send({
      stock_quantity: 'abc'
    });
    expect(res.status).toBe(400);
    expect(res.body.error).not.toMatch(/NOT NULL|constraint failed|SQLITE/i);
    expect(res.body.error).toMatch(/stock|quantité|valide|positif/i);
  });

  // Row 7: Product retail_price: "abc"
  it('rejects product creation with non-numeric retail_price "abc" with 400', async () => {
    const res = await request(app).post('/api/catalog-v2/products').send({
      name: 'Invalid Price Product',
      item_type: 'SIMPLE',
      skus: [{ code: 'SKU-INVALID-PRICE', retail_price: 'abc', wholesale_price: 5 }]
    });
    expect(res.status).toBe(400);
    expect(res.body.error).not.toMatch(/NOT NULL|constraint failed|SQLITE/i);
    expect(res.body.error).toMatch(/retail_price|prix|valide|positif/i);
  });

  // Row 8: Product retail_price: -5, wholesale_price: -2
  it('rejects product with negative retail or wholesale price with 400', async () => {
    const res = await request(app).post('/api/catalog-v2/products').send({
      name: 'Negative Price Product',
      item_type: 'SIMPLE',
      skus: [{ code: 'SKU-NEG-PRICE', retail_price: -5, wholesale_price: -2 }]
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/retail_price.*positif|prix.*positif|positif/i);
  });

  // Row 9: Material latest_purchase_cost: -5
  it('rejects raw material with negative latest_purchase_cost with 400', async () => {
    const res = await request(app).post('/api/catalog-v2/products').send({
      name: 'Negative Cost Material',
      item_type: 'SIMPLE',
      stock_role: 'RAW_MATERIAL',
      skus: [{ code: 'SKU-NEG-COST', base_uom: 'kg', cost_reference: -5, retail_price: 0 }]
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/cost_reference.*positif|coût.*positif|positif/i);
  });

  // Row 10: Register open opening_cash: -50
  it('rejects register open with negative opening_cash with 400', async () => {
    const res = await request(app).post('/api/register/open').send({
      counter_name: 'Second Counter',
      opening_cash: -50
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/fond de caisse|montant.*positif|positif ou nul/i);
  });
});
