import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

async function createProduct(stock: number): Promise<string> {
  const res = await request(app).post('/api/products').send({
    name: 'Produit Journal',
    category: 'Divers',
    type: 'RESALE',
    stock_quantity: stock,
    retail_price: 10,
    wholesale_price: 8
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('inventory adjustment reversal journal', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('keeps the original row and appends a linked reversal', async () => {
    const productId = await createProduct(10);
    const adjustment = await request(app).post('/api/inventory/adjustments').send({
      item_type: 'PRODUCT',
      item_id: productId,
      quantity_delta: -2,
      reason: 'Casse atelier'
    });
    expect(adjustment.status).toBe(201);
    const adjustmentId = adjustment.body.id as string;

    const reversal = await request(app)
      .delete(`/api/inventory/adjustments/${adjustmentId}`)
      .send({ reason: 'Erreur de saisie' });
    expect(reversal.status).toBe(200);
    expect(reversal.body.reversal_id).toBeTruthy();

    const product: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId);
    expect(product.stock_quantity).toBe(10);

    const original: any = getDb()
      .prepare('SELECT quantity_delta, reason, reversed_at, reversed_by, reversal_reason FROM inventory_adjustments WHERE id = ?')
      .get(adjustmentId);
    expect(original.quantity_delta).toBe(-2);
    expect(original.reversed_at).toBeTruthy();
    expect(original.reversed_by).toBe('Test Admin');
    expect(original.reversal_reason).toBe('Erreur de saisie');

    const rows: any[] = getDb()
      .prepare('SELECT id, quantity_delta, reason, reversal_of_id FROM inventory_adjustments WHERE id = ? OR reversal_of_id = ? ORDER BY created_at ASC')
      .all(adjustmentId, adjustmentId);
    expect(rows).toHaveLength(2);
    const reversalRow = rows.find(row => row.id === reversal.body.reversal_id);
    expect(reversalRow).toMatchObject({
      quantity_delta: 2,
      reversal_of_id: adjustmentId
    });
    expect(reversalRow.reason).toContain('[ANNULATION]');
    expect(reversalRow.reason).toContain('Erreur de saisie');

    const audit: any = getDb()
      .prepare("SELECT action, entity_id FROM audit_log WHERE action = 'INVENTORY_ADJUSTMENT_REVERSED'")
      .get();
    expect(audit).toMatchObject({ entity_id: adjustmentId });
  });

  it('rejects a second reversal and reversing the reversal row', async () => {
    const productId = await createProduct(5);
    const adjustment = await request(app).post('/api/inventory/adjustments').send({
      item_type: 'PRODUCT',
      item_id: productId,
      quantity_delta: 3,
      reason: 'Réception oubliée'
    });
    expect(adjustment.status).toBe(201);

    const first = await request(app).delete(`/api/inventory/adjustments/${adjustment.body.id}`);
    expect(first.status).toBe(200);

    const second = await request(app).delete(`/api/inventory/adjustments/${adjustment.body.id}`);
    expect(second.status).toBe(400);
    expect(second.body.error).toMatch(/déjà été annulé/i);

    const reverseReverse = await request(app).delete(`/api/inventory/adjustments/${first.body.reversal_id}`);
    expect(reverseReverse.status).toBe(400);
    expect(reverseReverse.body.error).toMatch(/annulation ne peut pas/i);

    const product: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId);
    expect(product.stock_quantity).toBe(5);
  });
});
