process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase5b.sqlite';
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
db.prepare(`INSERT INTO product_families (id, name, category, type, created_at, updated_at) VALUES ('f','F','C','RESALE',?,?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p','f','P','Piece','619000000051',100,10,8,0,?,?)`).run(now, now);

const server = app.listen(3126, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3126';
const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const flush = (op: any) => post('/api/sync/flush', { operations: [op] });
const out: any[] = [];

const d = await flush({ temp_client_id: 'edit-delta-1', action_type: 'PRICE_STOCK_EDIT', payload: { product_id: 'p', stock_delta: 7, retail_price: 12 } });
out.push({ name: 'delta', status: d.status, body: { reconciled: d.body, product: db.prepare("SELECT stock_quantity, retail_price FROM products WHERE id='p'").get(), rows: db.prepare("SELECT quantity_delta, date FROM inventory_adjustments WHERE reason='SYNC_PRICE_STOCK_EDIT'").all() } });

const a = await flush({ temp_client_id: 'edit-abs-1', action_type: 'PRICE_STOCK_EDIT', payload: { product_id: 'p', stock_quantity: 300, wholesale_price: 9 } });
out.push({ name: 'absolute', status: a.status, body: { reconciled: a.body, product: db.prepare("SELECT stock_quantity, wholesale_price FROM products WHERE id='p'").get(), rows: db.prepare("SELECT quantity_delta, date FROM inventory_adjustments WHERE reason='SYNC_PRICE_STOCK_EDIT' ORDER BY created_at").all() } });

const replay = await flush({ temp_client_id: 'edit-delta-1', action_type: 'PRICE_STOCK_EDIT', payload: { product_id: 'p', stock_delta: 7 } });
out.push({ name: 'replay', status: replay.status, body: { reconciled: replay.body, stock: db.prepare("SELECT stock_quantity FROM products WHERE id='p'").get() } });

const forged = await flush({ temp_client_id: 'edit-date-1', action_type: 'PRICE_STOCK_EDIT', payload: { product_id: 'p', stock_delta: 1, date: '2099-03-03T00:00:00.000Z' } });
out.push({ name: 'forged_date', status: forged.status, body: { date: db.prepare("SELECT date FROM inventory_adjustments WHERE reason='SYNC_PRICE_STOCK_EDIT' ORDER BY created_at DESC LIMIT 1").get() } });

const huge = await flush({ temp_client_id: 'edit-huge-1', action_type: 'PRICE_STOCK_EDIT', payload: { product_id: 'p', stock_delta: -1000000 } });
out.push({ name: 'huge_negative', status: huge.status, body: { stock: db.prepare("SELECT stock_quantity FROM products WHERE id='p'").get() } });

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);
