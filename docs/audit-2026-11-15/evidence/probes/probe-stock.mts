// Phase 5 audit: stock integrity across write paths.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase5.sqlite';
process.env.HARDWARE_DISABLED = '1';

import fs from 'fs';

const repo = '/home/admin/VibeCoding/JaziraERP';
const dbFile = process.env.DATABASE_PATH;
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(dbFile + suffix); } catch {}
}

const mod: any = await import(`file://${repo}/server/index.ts`);
const app = mod.default;
const dbMod: any = await import(`file://${repo}/server/db/index.ts`);

const server = app.listen(3125, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3125';

const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const put = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

const out: any[] = [];
const db = () => dbMod.getDb();

// 0. Session, family, product, material, supplier
const session = await post('/api/register/open', { counter_name: 'Countertop', opening_cash: 0 });
const famRes = await post('/api/products/families', { name: 'Fam', category: 'C', type: 'RESALE' });
const famId = famRes.body?.id;
const prod = await post('/api/products', { family_id: famId, name: 'P', stock_quantity: 100, retail_price: 10, wholesale_price: 8 });
const prodId = prod.body?.id;
const mat = await post('/api/materials', { name: 'M', category: 'surfactant', unit: 'kg', stock_quantity: 50, latest_purchase_cost: 5 });
const matId = mat.body?.id;
const sup = await post('/api/suppliers', { name: 'S' });
const supId = sup.body?.id;

out.push({
  name: '00_fixture',
  status: 0,
  body: {
    product_create: prod.status, product_stock: db().prepare('SELECT stock_quantity FROM products WHERE id=?').get(prodId),
    material_create: mat.status, material_stock: db().prepare('SELECT stock_quantity FROM raw_materials WHERE id=?').get(matId),
    adjustments_after_creates: db().prepare('SELECT reason, quantity_delta FROM inventory_adjustments').all()
  }
});

// 1. Purchase intake
{
  const purchase = await post('/api/purchases', {
    supplier_id: supId,
    payment_method: 'CASH',
    items: [
      { item_type: 'RESALE_PRODUCT', product_id: prodId, quantity: 10, unit_cost: 6 },
      { item_type: 'RAW_MATERIAL', material_id: matId, quantity: 20, unit_cost: 5 }
    ]
  });
  out.push({
    name: '01_purchase',
    status: purchase.status,
    body: {
      product_stock: db().prepare('SELECT stock_quantity FROM products WHERE id=?').get(prodId),
      material_stock: db().prepare('SELECT stock_quantity FROM raw_materials WHERE id=?').get(matId),
      adjustments: db().prepare("SELECT reason, quantity_delta FROM inventory_adjustments WHERE reason != 'OPENING_STOCK'").all(),
      purchase_items: db().prepare('SELECT item_type, quantity FROM purchase_items').all(),
      price_history: db().prepare('SELECT cost_per_unit, purchase_id FROM material_price_history').all()
    }
  });
}

// 2. Manual adjustment + rollback
{
  const adj = await post('/api/inventory/adjust', { item_type: 'PRODUCT', item_id: prodId, quantity_delta: 5, reason: 'Count fix' });
  const afterAdd: any = db().prepare('SELECT stock_quantity FROM products WHERE id=?').get(prodId);
  const del = await fetch(base + `/api/inventory/adjustments/${adj.body.id}`, { method: 'DELETE' });
  const afterDelete: any = db().prepare('SELECT stock_quantity FROM products WHERE id=?').get(prodId);
  out.push({
    name: '02_adjust_rollback',
    status: del.status,
    body: {
      add: adj.status,
      stock_after_add: afterAdd.stock_quantity,
      stock_after_delete: afterDelete.stock_quantity,
      rows_left: db().prepare("SELECT COUNT(*) c FROM inventory_adjustments WHERE reason='Count fix'").get()
    }
  });
}

// 3. Product edit absolute stock
{
  await put(`/api/products/${prodId}`, { stock_quantity: 200 });
  out.push({
    name: '03_product_edit',
    status: 0,
    body: {
      stock: db().prepare('SELECT stock_quantity FROM products WHERE id=?').get(prodId),
      edit_rows: db().prepare("SELECT quantity_delta FROM inventory_adjustments WHERE reason='PRODUCT_EDIT'").all()
    }
  });
}

// 4. Sync PRICE_STOCK_EDIT: delta and legacy absolute
{
  const d1 = await post('/api/sync/flush', {
    client_id: 'client-audit',
    actions: [{ action_type: 'PRICE_STOCK_EDIT', payload: { product_id: prodId, stock_delta: 7, retail_price: 12 } }]
  });
  const afterDelta: any = db().prepare('SELECT stock_quantity, retail_price FROM products WHERE id=?').get(prodId);
  const d2 = await post('/api/sync/flush', {
    client_id: 'client-audit',
    actions: [{ action_type: 'PRICE_STOCK_EDIT', payload: { product_id: prodId, stock_quantity: 300 } }]
  });
  const afterAbs: any = db().prepare('SELECT stock_quantity, retail_price FROM products WHERE id=?').get(prodId);
  out.push({
    name: '04_sync_edit',
    status: 0,
    body: {
      delta: d1.status,
      after_delta: afterDelta,
      absolute: d2.status,
      after_absolute: afterAbs,
      rows: db().prepare("SELECT quantity_delta FROM inventory_adjustments WHERE reason='SYNC_PRICE_STOCK_EDIT' ORDER BY created_at").all()
    }
  });
}

// 5. Forged adjustment date
{
  const adj = await post('/api/inventory/adjust', {
    item_type: 'PRODUCT', item_id: prodId, quantity_delta: -1, reason: 'forged date', date: '2099-01-01T00:00:00.000Z'
  });
  out.push({
    name: '05_adjust_date',
    status: adj.status,
    body: { stored: db().prepare("SELECT date FROM inventory_adjustments WHERE reason='forged date'").get() }
  });
}

// 6. Negative stock via oversell
{
  const sale = await post('/api/sales', {
    session_id: session.body.id,
    items: [{ product_id: prodId, quantity: 500, unit_price: 10 }],
    cash_paid: 5000
  });
  out.push({
    name: '06_oversell',
    status: sale.status,
    body: { stock: db().prepare('SELECT stock_quantity FROM products WHERE id=?').get(prodId) }
  });
}

// 7. Material create with opening stock (no adjustment row)
out.push({
  name: '07_material_opening',
  status: 0,
  body: {
    material_rows: db().prepare("SELECT reason, quantity_delta FROM inventory_adjustments WHERE item_type='RAW_MATERIAL'").all(),
    product_opening_rows: db().prepare("SELECT reason, quantity_delta FROM inventory_adjustments WHERE reason='OPENING_STOCK'").all()
  }
});

// 8. Product delete blocked by adjustments
{
  const deleted = await fetch(base + `/api/products/${prodId}`, { method: 'DELETE' });
  out.push({ name: '08_delete_guard', status: deleted.status, body: await deleted.json().catch(() => null) });
}

// 9. Production writes (static check via grep from the report): count consumed rows after we know none exist
out.push({
  name: '09_production_tables',
  status: 0,
  body: {
    batches: db().prepare('SELECT COUNT(*) c FROM production_batches').get(),
    consumed: db().prepare('SELECT COUNT(*) c FROM production_batch_materials_consumed').get(),
    adjustment_reasons: db().prepare('SELECT DISTINCT reason FROM inventory_adjustments').all()
  }
});

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);
