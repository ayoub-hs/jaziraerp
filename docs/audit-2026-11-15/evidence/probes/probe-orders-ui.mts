process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase7b.sqlite';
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
  VALUES ('p','f','Produit','Piece','619000000091',100,10,8,0,?,?)`).run(now, now);
db.prepare(`INSERT INTO customers (id,name,phone,type,wallet_balance,created_at,updated_at) VALUES ('c','Client Existant','20123456','RETAIL',0,?,?)`).run(now, now);

const server = app.listen(3129, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3129';
const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const zone = await post('/api/delivery-zones', { name: 'Z', min_order_amount: 0, delivery_fee: 5 });

// Exactly the OrdersTab payload shape for a registered customer
const registered = await post('/api/orders', {
  client_request_id: 'ui-registered-1',
  delivery_zone_id: zone.body.id,
  delivery_address: 'Rue 1',
  expected_delivery_date: '2026-11-20',
  payment_preference: 'CASH_ON_DELIVERY',
  notes: 'ui shape',
  items: [{ product_id: 'p', quantity: 2 }],
  containers_requested: [{ container_type_id: 'x', quantity: 2 }],
  customer_id: 'c',
  phone: '20123456'
});

// Exactly the OrdersTab payload shape for a guest
const guest = await post('/api/orders', {
  client_request_id: 'ui-guest-1',
  delivery_zone_id: zone.body.id,
  delivery_address: 'Rue 2',
  expected_delivery_date: '2026-11-20',
  payment_preference: 'CASH_ON_DELIVERY',
  items: [{ product_id: 'p', quantity: 1 }],
  guest_name: 'Passage',
  phone: '20123456'
});

console.log(JSON.stringify({
  registered: { status: registered.status, error: registered.body?.error },
  guest: { status: guest.status, error: guest.body?.error },
  orders: db.prepare('SELECT COUNT(*) c FROM client_orders').get()
}, null, 2));
server.close();
process.exit(0);
