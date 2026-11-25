import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

async function createMaterial(name: string, code: string, unit: string, cost: number) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: 'SIMPLE',
    stock_role: 'RAW_MATERIAL',
    skus: [{ code, base_uom: unit, is_sellable: false, cost_reference: cost, retail_price: 0 }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

describe('Backoffice creation modals on v2 catalogue', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('1. CreateMaterialModal flow: creates a raw material SKU and links a supplier through a purchase', async () => {
    const supplier = await request(app).post('/api/suppliers').send({ name: 'Chimie Express Sousse' });
    expect(supplier.status).toBe(201);
    const material = await createMaterial('Sulfonic Acid LABSA 96%', 'SKU-LABSA', 'kg', 4.85);
    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: supplier.body.id,
      payment_status: 'PAID',
      items: [{ item_type: 'RESALE_PRODUCT', sku_id: material.id, quantity: 250, unit_cost: 4.85 }]
    });
    expect(purchase.status).toBe(201);
    expect(skuStock(getDb(), material.id)).toBe(250);

    const list = await request(app).get('/api/catalog-v2/products');
    expect(list.status).toBe(200);
    const found = list.body.find((p: any) => p.skus?.some((s: any) => s.id === material.id));
    expect(found).toBeDefined();
    expect(found.stock_role).toBe('RAW_MATERIAL');
  });

  it('2. CreateSupplierModal flow: creates a supplier', async () => {
    const res = await request(app).post('/api/suppliers').send({ name: 'Emballages Djerba', phone: '75200000' });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Emballages Djerba');
  });

  it('3. CreateContainerModal flow: creates a container type', async () => {
    const res = await request(app).post('/api/containers/types').send({ name: 'Bidon 5L', capacity_liters: 5, stock_quantity: 30 });
    expect(res.status).toBe(201);
    expect(res.body.capacity_liters).toBe(5);
  });

  it('4. CreateCustomerModal flow: creates retail and wholesale customers', async () => {
    const retail = await request(app).post('/api/customers').send({ name: 'Client Détail', type: 'RETAIL' });
    const wholesale = await request(app).post('/api/customers').send({ name: 'Client Gros', type: 'WHOLESALE' });
    expect(retail.status).toBe(201);
    expect(wholesale.status).toBe(201);
    expect(wholesale.body.type).toBe('WHOLESALE');
  });

  it('5. CreateFormulationModal flow: creates a BOM with component SKUs and costs it', async () => {
    const water = await createMaterial('Eau Déminéralisée', 'SKU-WATER', 'L', 0.1);
    const texapon = await createMaterial('Texapon N70', 'SKU-TEXAPON', 'kg', 6.5);
    for (const [sku, qty, cost] of [[water, 1000, 0.1], [texapon, 100, 6.5]] as const) {
      const move = await request(app).post('/api/catalog-v2/stock/move').send({
        sku_id: sku.id, qty_base: qty, unit_cost: cost, move_type: 'OPENING'
      });
      expect(move.status).toBe(201);
    }
    seedSku(getDb(), { skuId: 'sku-dish-output', productName: 'Liquide Vaisselle Citron', stockQty: 0, stockCost: 0 });

    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: 'sku-dish-output',
      output_qty: 100,
      lines: [
        { component_sku_id: water.id, qty_base: 85 },
        { component_sku_id: texapon.id, qty_base: 15 }
      ]
    });
    expect(bom.status).toBe(201);
    expect(bom.body.lines).toHaveLength(2);

    const preview = await request(app).post('/api/production/cost-preview').send({
      bom_id: bom.body.id, qty_planned: 100
    });
    expect(preview.body.input_cost).toBe(106);
    expect(preview.body.unit_cost).toBe(1.06);
  });

  it('6. CreateProductModal flow: creates a product model and initial SKU', async () => {
    const container = await request(app).post('/api/containers/types').send({ name: 'Flacon 1L', capacity_liters: 1, stock_quantity: 100 });
    expect(container.status).toBe(201);

    const product = await request(app).post('/api/catalog-v2/products').send({
      name: 'Liquide Vaisselle Citron',
      item_type: 'SIMPLE',
      stock_role: 'FINISHED',
      skus: [{
        code: 'SKU-DISH-1L',
        variant_label: '1L',
        base_uom: 'L',
        barcodes: [{ barcode: '6191234567890', is_primary: true }],
        retail_price: 3.5,
        wholesale_price: 2.8,
        cost_reference: 1.25,
        min_stock: 10,
        container_type_id: container.body.id
      }]
    });
    expect(product.status).toBe(201);
    expect(product.body.skus[0].variant_label).toBe('1L');
    expect(product.body.skus[0].retail_price).toBe(3.5);

    const move = await request(app).post('/api/catalog-v2/stock/move').send({
      sku_id: product.body.skus[0].id, qty_base: 45, unit_cost: 1.25, move_type: 'OPENING'
    });
    expect(move.status).toBe(201);

    const list = await request(app).get('/api/catalog-v2/products');
    expect(list.body.some((p: any) => p.id === product.body.id)).toBe(true);
  });

  it('7. InventoryAdjustmentModal flow: records a stock delta with an audit reason', async () => {
    seedSku(getDb(), { skuId: 'sku-javel-1l', productName: 'Javel 12°', stockQty: 20, stockCost: 1, retailPrice: 1.5 });
    const adjustment = await request(app).post('/api/inventory/adjustment').send({
      item_type: 'PRODUCT',
      item_id: 'sku-javel-1l',
      quantity_delta: -3,
      reason: 'Flacons endommagés lors de la manipulation'
    });
    expect(adjustment.status).toBe(201);
    expect(adjustment.body.new_stock).toBe(17);
    expect(skuStock(getDb(), 'sku-javel-1l')).toBe(17);
  });

  it('8. CreateExpenseModal flow: records a general expense with category and note', async () => {
    await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 0 });
    const res = await request(app).post('/api/accounting/expenses').send({
      category: 'Loyer', amount: 250, payment_source: 'BANK_OTHER', notes: 'Loyer atelier'
    });
    expect(res.status).toBe(201);
    expect(res.body.category).toBe('Loyer');
  });

  it('9. Supplier ledger: credit purchase and FIFO repayments', async () => {
    const supplier = await request(app).post('/api/suppliers').send({ name: 'Fournisseur Cartonnerie' });
    const material = await createMaterial('Carton 12x1L', 'SKU-CARTON', 'pc', 1.2);
    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: supplier.body.id,
      payment_status: 'CREDIT',
      cash_paid: 20,
      items: [{ item_type: 'RESALE_PRODUCT', sku_id: material.id, quantity: 100, unit_cost: 1.2 }]
    });
    expect(purchase.status).toBe(201);
    expect(purchase.body.debt_ticket.remaining_amount).toBe(100);

    const pay = await request(app).post(`/api/suppliers/${supplier.body.id}/payments`).send({ amount: 60 });
    expect(pay.status).toBe(200);
    const tickets = await request(app).get(`/api/suppliers/${supplier.body.id}/tickets`);
    expect(tickets.status).toBe(200);
    expect(tickets.body[0].remaining_amount).toBe(40);
    expect(tickets.body[0].status).toBe('PARTIALLY_PAID');
  });

  it('10. v2 aliases: SKU price history, product detail, purchases list and BOM cost preview', async () => {
    seedSku(getDb(), { skuId: 'sku-alias-material', productName: 'Pine Oil', stockQty: 10, stockCost: 15, retailPrice: 20 });
    const applied = await request(app).post('/api/catalog-v2/bulk-price/apply').send({
      sku_ids: ['sku-alias-material'], retail_price: 22
    });
    expect(applied.status).toBe(200);
    const history: any[] = getDb().prepare('SELECT * FROM sku_price_history WHERE sku_id = ?').all('sku-alias-material');
    expect(history).toHaveLength(1);

    const product = await request(app).post('/api/catalog-v2/products').send({
      name: 'Degreaser Pro',
      item_type: 'SIMPLE',
      skus: [{ code: 'SKU-DEGREASER-PRO', retail_price: 10 }]
    });
    expect(product.status).toBe(201);
    const detail = await request(app).get(`/api/catalog-v2/products/${product.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.name).toBe('Degreaser Pro');

    const purchases = await request(app).get('/api/suppliers/purchases');
    expect(purchases.status).toBe(200);
    expect(Array.isArray(purchases.body)).toBe(true);

    seedSku(getDb(), { skuId: 'sku-alias-component', productName: 'Component', stockQty: 100, stockCost: 2 });
    seedSku(getDb(), { skuId: 'sku-alias-output', productName: 'Output', stockQty: 0, stockCost: 0 });
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: 'sku-alias-output', output_qty: 10,
      lines: [{ component_sku_id: 'sku-alias-component', qty_base: 5 }]
    });
    expect(bom.status).toBe(201);
    const preview = await request(app).post('/api/production/cost-preview').send({
      bom_id: bom.body.id, qty_planned: 20
    });
    expect(preview.status).toBe(200);
    expect(preview.body.input_cost).toBe(20);
  });
});
