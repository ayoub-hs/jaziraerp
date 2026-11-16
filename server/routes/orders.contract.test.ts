import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

/**
 * Phase 7 remediation (docs/audit-2026-11-15/70_ORDERS.md):
 * O-01 items in list/detail, O-02 no access_token, O-03 refusal reason,
 * O-05 partial-delivery flag, O-09 UI/API contract aliases.
 */

async function seed() {
  const db = getDb();
  const t = new Date().toISOString();
  db.prepare(`INSERT INTO product_families (id,name,category,type,created_at,updated_at) VALUES ('f','F','C','RESALE',?,?)`).run(t, t);
  db.prepare(`INSERT INTO products (id,family_id,name,size_label,barcode,stock_quantity,retail_price,wholesale_price,is_service,created_at,updated_at)
    VALUES ('p','f','Produit','Piece','619000000101',100,10,8,0,?,?)`).run(t, t);
  db.prepare(`INSERT INTO product_pack_sizes (id,product_id,pack_label,multiplier,price_override) VALUES ('pack2','p','Pack x2',2,18)`).run();
  db.prepare(`INSERT INTO customers (id,name,phone,type,wallet_balance,created_at,updated_at)
    VALUES ('c','Client Existant','20123456','RETAIL',0,?,?)`).run(t, t);
  const zone = await request(app).post('/api/delivery-zones').send({ name: 'Z', min_order_amount: 0, delivery_fee: 5 });
  await request(app).post('/api/register/open').send({ counter_name: 'Livraison', opening_cash: 0 });
  return { zoneId: zone.body.id as string };
}

function uiPayload(zoneId: string, over: any = {}) {
  return {
    client_request_id: `ui-${Math.random().toString(36).slice(2)}`,
    delivery_zone_id: zoneId,
    delivery_address: 'Rue 1',
    expected_delivery_date: '2026-11-20',
    payment_preference: 'CASH_ON_DELIVERY',
    items: [{ product_id: 'p', quantity: 2 }],
    containers_requested: [{ container_type_id: 'x', quantity: 2 }],
    ...over
  };
}

const confirmOrder = (id: string) =>
  request(app).patch(`/api/orders/${id}/status`).send({ status: 'CONFIRMED' });

describe('Orders contract and delivery flags (Phase 7)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('O-09 accepts the backoffice payload for a registered customer', async () => {
    const { zoneId } = await seed();
    const res = await request(app).post('/api/orders').send(uiPayload(zoneId, {
      customer_id: 'c', phone: '20123456'
    }));

    expect(res.status).toBe(201);
    expect(res.body.customer_name).toBe('Client Existant');
    expect(res.body.customer_phone).toBe('20123456');
    expect(res.body.expected_delivery_date).toBe('2026-11-20');
    expect(res.body.loan_containers_requested).toBe(2);

    const stored: any = getDb().prepare("SELECT expected_delivery_date, loan_containers_requested FROM client_orders WHERE id = ?").get(res.body.id);
    expect(stored.expected_delivery_date).toBe('2026-11-20');
    expect(stored.loan_containers_requested).toBe(2);
  });

  it('O-09 accepts the backoffice payload for a guest', async () => {
    const { zoneId } = await seed();
    const res = await request(app).post('/api/orders').send(uiPayload(zoneId, {
      guest_name: 'Client Passage', phone: '55123456'
    }));
    expect(res.status).toBe(201);
    expect(res.body.customer_name).toBe('Client Passage');
    expect(res.body.customer_id).toBeNull();
  });

  it('O-01 returns items with the list and fixes the detail endpoint', async () => {
    const { zoneId } = await seed();
    const created = await request(app).post('/api/orders').send(uiPayload(zoneId, {
      customer_id: 'c',
      items: [{ product_id: 'p', pack_size_id: 'pack2', quantity: 1 }]
    }));
    expect(created.status).toBe(201);

    const list = await request(app).get('/api/orders');
    expect(list.status).toBe(200);
    const row = list.body.find((o: any) => o.id === created.body.id);
    expect(row.items).toHaveLength(1);
    expect(row.items[0].product_name).toBe('Produit');
    expect(row.access_token).toBeUndefined();

    const detail = await request(app).get(`/api/orders/${created.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.items).toHaveLength(1);
    expect(detail.body.items[0].pack_size_name).toBe('Pack x2');
    expect(detail.body.access_token).toBeUndefined();
  });

  it('O-05 flags a partial delivery and records the remainder', async () => {
    const { zoneId } = await seed();
    const created = await request(app).post('/api/orders').send(uiPayload(zoneId, { customer_id: 'c' }));
    await confirmOrder(created.body.id);

    const item = getDb().prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(created.body.id) as any;
    const convert = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-partial',
      delivered_items: [{ order_item_id: item.id, delivered_quantity: 1 }],
      cash_paid: 15
    });

    expect(convert.status).toBe(200);
    expect(convert.body.sale.total_ttc).toBe(15);
    // A partial leg keeps the order open so the remainder can be delivered.
    expect(convert.body.order.status).toBe('OUT_FOR_DELIVERY');
    expect(convert.body.order.partially_delivered).toBe(1);
    expect(convert.body.order.delivery_refused).toBe(0);
    expect(convert.body.order.delivery_count).toBe(1);
    expect(convert.body.order.notes).toContain('Livraison partielle');
    const storedItem: any = getDb().prepare('SELECT delivered_quantity FROM client_order_items WHERE id = ?').get(item.id);
    expect(storedItem.delivered_quantity).toBe(1);
  });

  it('delivers the remainder in a second leg without charging the fee twice', async () => {
    const { zoneId } = await seed();
    const created = await request(app).post('/api/orders').send(uiPayload(zoneId, { customer_id: 'c' }));
    await confirmOrder(created.body.id);
    const item = getDb().prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(created.body.id) as any;

    const leg1 = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-leg-1',
      delivered_items: [{ order_item_id: item.id, delivered_quantity: 1 }],
      cash_paid: 15
    });
    expect(leg1.status).toBe(200);
    expect(leg1.body.sale.total_ttc).toBe(15); // 1×10 + fee 5
    expect(leg1.body.order.status).toBe('OUT_FOR_DELIVERY');
    const firstSaleId = leg1.body.order.sale_id;

    // Second leg: the modal omits delivered_items → deliver everything remaining.
    const leg2 = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-leg-2',
      cash_paid: 10
    });
    expect(leg2.status).toBe(200);
    expect(leg2.body.sale.total_ttc).toBe(10); // no fee on the remainder
    expect(leg2.body.order.status).toBe('DELIVERED');
    expect(leg2.body.order.partially_delivered).toBe(0);
    expect(leg2.body.order.delivery_count).toBe(2);
    expect(leg2.body.order.sale_id).toBe(firstSaleId);
    expect(leg2.body.order.notes).toContain('Reliquat livré');

    const db = getDb();
    const deliveries: any = db.prepare('SELECT COUNT(*) c FROM client_order_deliveries WHERE order_id = ?').get(created.body.id);
    expect(deliveries.c).toBe(2);
    const notes: any = db.prepare("SELECT COUNT(*) c FROM delivery_notes WHERE sale_id IN (SELECT sale_id FROM client_order_deliveries WHERE order_id = ?)").get(created.body.id);
    expect(notes.c).toBe(2);
    const itemRow: any = db.prepare('SELECT ordered_quantity, delivered_quantity FROM client_order_items WHERE id = ?').get(item.id);
    expect(itemRow.delivered_quantity).toBe(2);
    const salesTotal: any = db.prepare('SELECT SUM(total_ttc) v FROM sales WHERE id IN (SELECT sale_id FROM client_order_deliveries WHERE order_id = ?)').get(created.body.id);
    expect(salesTotal.v).toBe(25); // order total, fee charged once
  });

  it('finishes a legacy partial delivery saved as DELIVERED without re-charging the fee', async () => {
    const { zoneId } = await seed();
    const created = await request(app).post('/api/orders').send(uiPayload(zoneId, { customer_id: 'c' }));
    await confirmOrder(created.body.id);
    const item = getDb().prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(created.body.id) as any;

    // First leg through the new code (fee charged once).
    const leg1 = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-legacy-1',
      delivered_items: [{ order_item_id: item.id, delivered_quantity: 1 }],
      cash_paid: 15
    });
    expect(leg1.status).toBe(200);

    // Simulate an order converted before delivery legs existed: DELIVERED and
    // no delivery rows, but a sale_id already set.
    const db = getDb();
    db.prepare('DELETE FROM client_order_deliveries WHERE order_id = ?').run(created.body.id);
    db.prepare("UPDATE client_orders SET status = 'DELIVERED', partially_delivered = 0 WHERE id = ?").run(created.body.id);

    const leg2 = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-legacy-2',
      cash_paid: 10
    });
    expect(leg2.status).toBe(200);
    expect(leg2.body.sale.total_ttc).toBe(10); // no second fee
    expect(leg2.body.order.status).toBe('DELIVERED');
    expect(leg2.body.order.sale_id).toBe(leg1.body.order.sale_id);
  });

  it('rejects a second leg above the remaining quantity', async () => {
    const { zoneId } = await seed();
    const created = await request(app).post('/api/orders').send(uiPayload(zoneId, { customer_id: 'c' }));
    await confirmOrder(created.body.id);
    const item = getDb().prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(created.body.id) as any;

    await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-rem-1',
      delivered_items: [{ order_item_id: item.id, delivered_quantity: 1 }],
      cash_paid: 15
    });

    const over = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-rem-2',
      delivered_items: [{ order_item_id: item.id, delivered_quantity: 2 }],
      cash_paid: 25
    });
    expect(over.status).toBe(400);
    expect(over.body.error).toContain('restante');
  });

  it('refuses to convert a delivery-refused order again', async () => {
    const { zoneId } = await seed();
    const created = await request(app).post('/api/orders').send(uiPayload(zoneId, { customer_id: 'c' }));
    await confirmOrder(created.body.id);
    const item = getDb().prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(created.body.id) as any;

    const refused = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-refuse-1',
      delivered_items: [{ order_item_id: item.id, delivered_quantity: 0 }],
      refusal_reason: 'Client absent',
      cash_paid: 5
    });
    expect(refused.status).toBe(200);
    expect(refused.body.order.delivery_refused).toBe(1);

    const again = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-refuse-2',
      cash_paid: 10
    });
    expect(again.status).toBe(409);
  });

  it('O-03 requires a reason for a fee-only refused delivery', async () => {
    const { zoneId } = await seed();
    const created = await request(app).post('/api/orders').send(uiPayload(zoneId, { customer_id: 'c' }));
    await confirmOrder(created.body.id);
    const item = getDb().prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(created.body.id) as any;

    const missing = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-refused-no-reason',
      delivered_items: [{ order_item_id: item.id, delivered_quantity: 0 }],
      cash_paid: 5
    });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toContain('motif du refus');

    const ok = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-refused',
      delivered_items: [{ order_item_id: item.id, delivered_quantity: 0 }],
      refusal_reason: 'Client absent',
      cash_paid: 5
    });
    expect(ok.status).toBe(200);
    expect(ok.body.sale.total_ttc).toBe(5);
    expect(ok.body.order.delivery_refused).toBe(1);
    expect(ok.body.order.partially_delivered).toBe(0);
    expect(ok.body.order.notes).toContain('[Livraison refusée] Client absent');
  });

  it('keeps both flags at zero for a full delivery', async () => {
    const { zoneId } = await seed();
    const created = await request(app).post('/api/orders').send(uiPayload(zoneId, { customer_id: 'c' }));
    await confirmOrder(created.body.id);

    const convert = await request(app).post(`/api/orders/${created.body.id}/convert`).send({
      client_request_id: 'conv-full',
      cash_paid: 25
    });
    expect(convert.status).toBe(200);
    expect(convert.body.sale.total_ttc).toBe(25);
    expect(convert.body.order.partially_delivered).toBe(0);
    expect(convert.body.order.delivery_refused).toBe(0);
  });
});
