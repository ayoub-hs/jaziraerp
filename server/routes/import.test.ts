import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';

function setModules(modules: string[]): void {
  getDb()
    .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', ?)")
    .run(JSON.stringify(modules));
}

const validCsv = [
  'name,item_type,sku_code,barcode,retail_price,wholesale_price,cost_reference,stock_quantity',
  'Savon importé,SIMPLE,SKU-IMP-1,619000000101,2.500,2.000,1.500,10',
  'Shampooing importé,SIMPLE,SKU-IMP-2,,4.000,3.000,2.000,0'
].join('\n');

describe('CSV article import', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('imports simple articles and opening stock atomically', async () => {
    const res = await request(app).post('/api/import/articles').send({ csv: validCsv });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ valid: true, created: 2, dry_run: false });

    const db = getDb();
    expect((db.prepare('SELECT COUNT(*) AS count FROM products').get() as any).count).toBe(2);
    expect((db.prepare('SELECT COUNT(*) AS count FROM skus').get() as any).count).toBe(2);
    const level: any = db.prepare(`
      SELECT sl.qty FROM stock_levels sl
      JOIN skus s ON s.id = sl.sku_id
      WHERE s.code = ?
    `).get('SKU-IMP-1');
    expect(level.qty).toBe(10);
  });

  it('supports a dry-run without writing anything', async () => {
    const res = await request(app).post('/api/import/articles').send({ csv: validCsv, dry_run: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ valid: true, dry_run: true, created: 0, would_create: 2 });

    expect((getDb().prepare('SELECT COUNT(*) AS count FROM products').get() as any).count).toBe(0);
  });

  it('rolls back every row when one row is invalid', async () => {
    const csv = [
      'name,item_type,sku_code,barcode',
      'Bon article,SIMPLE,SKU-OK,619000000102',
      'Doublon,SIMPLE,SKU-DUP,619000000102'
    ].join('\n');
    const res = await request(app).post('/api/import/articles').send({ csv });
    expect(res.status).toBe(422);
    expect(res.body.valid).toBe(false);
    expect(res.body.errors[0].row).toBe(3);
    expect((getDb().prepare('SELECT COUNT(*) AS count FROM products').get() as any).count).toBe(0);
  });

  it('honours the raw-material manufacturing guard', async () => {
    setModules([]);
    const csv = [
      'name,item_type,sku_code,stock_role',
      'Matière importée,SIMPLE,SKU-RAW-IMP,RAW_MATERIAL'
    ].join('\n');
    const res = await request(app).post('/api/import/articles').send({ csv });
    expect(res.status).toBe(422);
    expect(res.body.errors[0].error).toMatch(/Fabrication/i);
    expect((getDb().prepare('SELECT COUNT(*) AS count FROM products').get() as any).count).toBe(0);
  });

  it('requires the name and sku_code columns', async () => {
    const res = await request(app).post('/api/import/articles').send({ csv: 'name\nSavon' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/sku_code/i);
  });

  it('imports customers atomically and honours the reseller guard', async () => {
    const csv = [
      'name,type,phone,wallet_balance',
      'Client A,WHOLESALE,98111000,12.500',
      'Client B,RETAIL,98111001,0'
    ].join('\n');
    const ok = await request(app).post('/api/import/customers').send({ csv });
    expect(ok.status).toBe(200);
    expect(ok.body.created).toBe(2);
    expect((getDb().prepare('SELECT COUNT(*) AS count FROM customers').get() as any).count).toBe(2);

    setModules([]);
    const blocked = await request(app).post('/api/import/customers').send({
      csv: 'name,type\nRevendeur,RESELLER'
    });
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors[0].error).toMatch(/revendeur/i);
    expect((getDb().prepare('SELECT COUNT(*) AS count FROM customers').get() as any).count).toBe(2);
  });

  it('imports suppliers and supports dry-run', async () => {
    const csv = 'name,phone,address,email\nFournisseur A,71111000,Tunis,a@example.com';
    const dry = await request(app).post('/api/import/suppliers').send({ csv, dry_run: true });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ valid: true, dry_run: true, would_create: 1 });
    expect((getDb().prepare('SELECT COUNT(*) AS count FROM suppliers').get() as any).count).toBe(0);

    const applied = await request(app).post('/api/import/suppliers').send({ csv });
    expect(applied.status).toBe(200);
    expect((getDb().prepare('SELECT COUNT(*) AS count FROM suppliers').get() as any).count).toBe(1);
  });
});
