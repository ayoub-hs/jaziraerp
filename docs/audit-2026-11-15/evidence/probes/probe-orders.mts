// Phase 7 audit: orders, delivery, containers.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase7.sqlite';
process.env.HARDWARE_DISABLED = '1';

import fs from 'fs';

const repo = '/home/admin/VibeCoding/JaziraERP';
const dbFile = process.env.DATABASE_PATH;
for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbFile + s); } catch {} }

const mod: any = await import(`file://${repo}/server/index.ts`);
const app = mod.default;
const dbMod: any = await import(`file://${repo}/server/db/index.ts`);
const db = dbMod.getDb();
const now = new Date().toISOString();

db.prepare(`INSERT INTO product_families (id,name,category,type,created_at,updated_at) VALUES ('f','F','C','RESALE',?,?)`).run(now, now);
db.prepare(`INSERT INTO products (id,family_id,name,size_label,barcode,stock_quantity,retail_price,wholesale_price,is_service,created_at,updated_at)
  VALUES ('p','f','Produit','Piece','619000000081',100,10,8,0,?,?)`).run(now, now);
db.prepare(`INSERT INTO customers (id,name,type,wallet_balance,credit_limit,created_at,updated_at)
  VALUES ('c','Client','RETAIL',0,100,?,?)`).run(now, now);
db.prepare(`INSERT INTO container_types (id,name,capacity_liters,stock_quantity,created_at) VALUES ('ct','Bidon',5,10,?)`).run(now);

const server = app.listen(3128, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3128';

const out: any[] = [];
const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const put = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const patch = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const confirmOrder = async (id: string) => {
  const r = await patch(`/api/orders/${id}/status`, { status: 'CONFIRMED' });
  return r.status;
};

const zone = await post('/api/delivery-zones', { name: 'Centre', min_order_amount: 10, delivery_fee: 5 });
const zoneId = zone.body.id;

let seq = 0;
const orderBody = (over: any = {}) => ({
  client_request_id: `order-${++seq}`,
  customer_id: 'c',
  customer_name: 'Client',
  customer_phone: '20123456',
  delivery_address: 'Rue 1',
  delivery_zone_id: zoneId,
  payment_preference: 'CASH_ON_DELIVERY',
  items: [{ product_id: 'p', quantity: 2 }],
  ...over
});

// 1. Client price tampering ignored
{
  const r = await post('/api/orders', orderBody({ items: [{ product_id: 'p', quantity: 2, unit_price_ttc: 0.001 }] }));
  out.push({ name: '01_price_ignored', status: r.status, body: { item: db.prepare("SELECT unit_price_ttc, catalog_unit_price_snapshot, line_total_ttc FROM client_order_items WHERE order_id = ?").get(r.body?.id), total: r.body?.total_ttc } });
}

// 2. Below zone minimum
{
  const zMin = await post('/api/delivery-zones', { name: 'Min30', min_order_amount: 30, delivery_fee: 5 });
  const r = await post('/api/orders', orderBody({ delivery_zone_id: zMin.body.id }));
  out.push({ name: '02_below_min', status: r.status, body: { error: r.body?.error } });
}

// 3. Valid order, then edit zone + items
{
  const r = await post('/api/orders', orderBody());
  const id = r.body.id;
  const z2 = await post('/api/delivery-zones', { name: 'Sud', min_order_amount: 50, delivery_fee: 7 });
  const edit = await put(`/api/orders/${id}`, { delivery_zone_id: z2.body.id });
  out.push({ name: '03_edit_zone_min', status: edit.status, body: { original: { subtotal: r.body.subtotal_ttc, fee: r.body.delivery_fee, total: r.body.total_ttc }, edit_error: edit.body?.error } });
}

// 4. Status machine
{
  const r = await post('/api/orders', orderBody());
  const id = r.body.id;
  const s1 = await patch(`/api/orders/${id}/status`, { status: 'CONFIRMED' });
  const s2 = await patch(`/api/orders/${id}/status`, { status: 'PREPARING' });
  const s3 = await patch(`/api/orders/${id}/status`, { status: 'OUT_FOR_DELIVERY' });
  const s4 = await patch(`/api/orders/${id}/status`, { status: 'DELIVERED' });
  const s5 = await patch(`/api/orders/${id}/status`, { status: 'CANCELLED', cancellation_reason: 'Client absent' });
  const editCancelled = await put(`/api/orders/${id}`, { notes: 'x' });
  out.push({ name: '04_status_machine', status: 0, body: { confirmed: s1.status, preparing: s2.status, out: s3.status, delivered_via_patch: s4.status, cancelled: s5.status, edit_cancelled: editCancelled.status } });
}

// 5. Conversion requires a Livraison session
{
  const r = await post('/api/orders', orderBody());
  await confirmOrder(r.body.id);
  const conv = await post(`/api/orders/${r.body.id}/convert`, { client_request_id: 'conv-no-session', cash_paid: 25 });
  out.push({ name: '05_convert_no_session', status: conv.status, body: { error: conv.body?.error } });
}

// 6. Partial delivery conversion: 1 of 2 units + fee
{
  await post('/api/register/open', { counter_name: 'Livraison', opening_cash: 0 });
  const order = await post('/api/orders', orderBody());
  await confirmOrder(order.body.id);
  const itemId = db.prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(order.body.id).id;
  const detailRes = await fetch(base + `/api/orders/${order.body.id}`);
  const detailStatus = detailRes.status;
  const detail: any = await detailRes.json().catch(() => ({}));
  const conv = await post(`/api/orders/${order.body.id}/convert`, {
    client_request_id: 'conv-partial',
    register_session_id: undefined,
    delivered_items: [{ order_item_id: itemId, delivered_quantity: 1 }],
    cash_paid: 15,
    cash_tendered: 15
  });
  out.push({
    name: '06_partial_convert',
    status: conv.status,
    body: {
      sale_total: conv.body?.sale?.total_ttc,
      note: conv.body?.delivery_note_number,
      order_status: conv.body?.order?.status,
      sale_id_set: Boolean(conv.body?.order?.sale_id),
      delivered_qty: db.prepare('SELECT delivered_quantity FROM client_order_items WHERE id = ?').get(itemId),
      notes_count: db.prepare('SELECT COUNT(*) c FROM delivery_notes').get(),
      access_token_in_detail: detail.access_token ? 'present' : 'absent',
      detail_status: detailStatus
    }
  });
  const again = await post(`/api/orders/${order.body.id}/convert`, { client_request_id: 'conv-partial-2', cash_paid: 15 });
  out.push({ name: '06b_convert_twice', status: again.status, body: { error: again.body?.error } });
}

// 7. Delivered > ordered
{
  const order = await post('/api/orders', orderBody());
  await confirmOrder(order.body.id);
  const itemId = db.prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(order.body.id).id;
  const conv = await post(`/api/orders/${order.body.id}/convert`, {
    client_request_id: 'conv-over',
    delivered_items: [{ order_item_id: itemId, delivered_quantity: 3 }],
    cash_paid: 25
  });
  out.push({ name: '07_over_delivery', status: conv.status, body: { error: conv.body?.error } });
}

// 8. Guest + credit / containers
{
  const guest = await post('/api/orders', orderBody({ customer_id: null, payment_preference: 'CREDIT_ACCOUNT' }));
  const guestContainers = await post('/api/orders', orderBody({ customer_id: null }));
  await confirmOrder(guestContainers.body.id);
  const conv = await post(`/api/orders/${guestContainers.body.id}/convert`, {
    client_request_id: 'conv-guest-cont',
    containers_borrowed: [{ container_type_id: 'ct', quantity: 1 }],
    cash_paid: 25
  });
  out.push({ name: '08_guest_rules', status: 0, body: { credit_order: { status: guest.status, error: guest.body?.error }, containers: { status: conv.status, error: conv.body?.error } } });
}

// 9. Container RETURN above owed makes the conversion atomic
{
  const order = await post('/api/orders', orderBody());
  await confirmOrder(order.body.id);
  const conv = await post(`/api/orders/${order.body.id}/convert`, {
    client_request_id: 'conv-bad-return',
    containers_returned: [{ container_type_id: 'ct', quantity: 3 }],
    cash_paid: 25
  });
  out.push({
    name: '09_container_atomic',
    status: conv.status,
    body: {
      error: conv.body?.error,
      order_status: db.prepare('SELECT status, sale_id FROM client_orders WHERE id = ?').get(order.body.id),
      sales_for_order: db.prepare('SELECT COUNT(*) c FROM sales').get(),
      notes: db.prepare('SELECT COUNT(*) c FROM delivery_notes').get(),
      container_tx: db.prepare('SELECT COUNT(*) c FROM container_transactions').get()
    }
  });
}

// 10. Container GIVE on conversion succeeds and is atomic
{
  const order = await post('/api/orders', orderBody());
  await confirmOrder(order.body.id);
  const conv = await post(`/api/orders/${order.body.id}/convert`, {
    client_request_id: 'conv-give',
    containers_borrowed: [{ container_type_id: 'ct', quantity: 2 }],
    cash_paid: 25
  });
  out.push({
    name: '10_container_give',
    status: conv.status,
    body: {
      container_stock: db.prepare("SELECT stock_quantity FROM container_types WHERE id='ct'").get(),
      owed: db.prepare("SELECT quantity_owed FROM customer_container_loans WHERE customer_id='c' AND container_type_id='ct'").get(),
      order_status: conv.body?.order?.status
    }
  });
}

// 11. Credit order above the limit: create warns, convert blocks
{
  const big = await post('/api/orders', orderBody({ payment_preference: 'CREDIT_ACCOUNT', items: [{ product_id: 'p', quantity: 2 }] }));
  await confirmOrder(big.body.id);
  // Existing debt? none. This order is 25 <= 100. Create a debt to exceed.
  db.prepare(`INSERT INTO customer_debt_tickets (id,ticket_number,customer_id,date,total_amount,remaining_amount,status,created_at,updated_at)
    VALUES ('t-x','TKT-X','c','2026-01-01',90,90,'UNPAID',?,?)`).run(now, now);
  const conv = await post(`/api/orders/${big.body.id}/convert`, { client_request_id: 'conv-credit-over', credit_amount: 25 });
  out.push({ name: '11_credit_over_limit', status: conv.status, body: { create_warning: big.body?.credit_warning, convert_error: conv.body?.error } });
}

// 12. Fee-only conversion when nothing is delivered
{
  const order = await post('/api/orders', orderBody());
  await confirmOrder(order.body.id);
  const itemId = db.prepare('SELECT id FROM client_order_items WHERE order_id = ?').get(order.body.id).id;
  const conv = await post(`/api/orders/${order.body.id}/convert`, {
    client_request_id: 'conv-zero',
    delivered_items: [{ order_item_id: itemId, delivered_quantity: 0 }],
    cash_paid: 5
  });
  out.push({ name: '12_zero_delivery', status: conv.status, body: { sale_total: conv.body?.sale?.total_ttc, status: conv.body?.sale_status, order: conv.body?.order?.status, error: conv.body?.error } });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);
