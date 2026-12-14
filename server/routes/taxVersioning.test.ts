import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { resolveSaleTaxProfile, computeSaleTax } from '../services/taxService.js';

/**
 * T3 (audit fix 2026-12): offline tax snapshots are recomputed against the
 * server profile valid on the sale date. A mismatch keeps the frozen device
 * snapshot but writes SYNC_TAX_MISMATCH. Used tax components are versioned
 * (new dated row, old row closed) instead of edited in place, and profile
 * memberships carry their own validity window.
 */

const nowIso = () => new Date().toISOString();

function seed() {
  const db = getDb();
  seedSku(db, {
    skuId: 'p',
    productName: 'P',
    variantLabel: 'Piece',
    retailPrice: 10,
    wholesalePrice: 8,
    stockQty: 100,
    stockCost: 5,
    barcodes: [{ barcode: '619000000071', isPrimary: true }]
  });
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-tax', 'SES-TAX', 'Countertop', '2026-01-01T00:00:00.000Z', 0, 0, 'OPEN')
  `).run();
  return db;
}

const saleOp = (id: string, payload: any) => ({
  temp_client_id: id,
  action_type: 'SALE',
  payload: { temp_client_id: id, client_request_id: id, date: nowIso(), session_id: 'ses-tax', ...payload }
});
const flush = (op: any) => request(app).post('/api/sync/flush').send({ operations: [op] });
const taxFlags = (saleId: string): any[] =>
  getDb().prepare(`
    SELECT exception_type, severity, metadata_json FROM audit_log
    WHERE entity_type = 'SALE' AND entity_id = ? AND exception_type = 'SYNC_TAX_MISMATCH'
  `).all(saleId) as any[];
const saleByClient = (id: string): any =>
  getDb().prepare('SELECT * FROM sales WHERE synced_from_client_id = ?').get(id);

function vatComponent(amount: number, rate: number, componentId = 'tax-component-tva-19', code = 'TVA_19') {
  return { component_id: componentId, code, label: code, kind: 'VAT', rate, amount };
}

function honestSnapshot(net: number, ht: number, tva: number, rate: number,
  opts: { componentId?: string; code?: string; profileId?: string; profileCode?: string } = {}) {
  const comp = vatComponent(tva, rate, opts.componentId, opts.code);
  return {
    subtotal_ht: ht,
    tva_amount: tva,
    fodec_amount: 0,
    total_ttc: net,
    tax_breakdown: [comp],
    lines: [{
      net_total: net,
      tax_total: tva,
      tax_profile_id: opts.profileId || 'tax-profile-sale-standard',
      tax_profile_code: opts.profileCode || 'SALE_STANDARD',
      tax_breakdown: [comp]
    }]
  };
}

describe('offline tax snapshot verification (T3)', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('saves a forged 0% snapshot but flags SYNC_TAX_MISMATCH with both figures', async () => {
    const forged = {
      subtotal_ht: 10,
      tva_amount: 0,
      fodec_amount: 0,
      total_ttc: 10,
      tax_breakdown: [],
      lines: [{
        net_total: 10,
        tax_total: 0,
        tax_profile_id: 'tax-profile-sale-standard',
        tax_profile_code: 'SALE_STANDARD',
        tax_breakdown: []
      }]
    };
    const res = await flush(saleOp('off-forged-tax', {
      items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      tax_snapshot: forged
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-forged-tax');
    expect(sale).toBeTruthy();
    // The customer's ticket figures stay frozen...
    expect(sale.tva_amount).toBe(0);
    expect(sale.subtotal_ht).toBe(10);
    // ...but the forgery is flagged CRITICAL with both computations.
    const flags = taxFlags(sale.id);
    expect(flags).toHaveLength(1);
    expect(flags[0].severity).toBe('CRITICAL');
    const meta = JSON.parse(flags[0].metadata_json);
    expect(meta.snapshot.tva_amount).toBe(0);
    expect(meta.server.tva_amount).toBe(1.597);
    expect(meta.server.subtotal_ht).toBe(8.403);
  });

  it('accepts an honest 19% snapshot to the millime with no flag', async () => {
    const res = await flush(saleOp('off-honest-tax', {
      items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      tax_snapshot: honestSnapshot(10, 8.403, 1.597, 19)
    }));
    expect(res.body.failed).toHaveLength(0);
    expect(taxFlags(saleByClient('off-honest-tax').id)).toHaveLength(0);
  });

  it('accepts an honest discounted snapshot with no flag', async () => {
    const res = await flush(saleOp('off-honest-discount', {
      items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
      total_discount: 2,
      cash_paid: 8,
      tax_snapshot: honestSnapshot(8, 6.723, 1.277, 19)
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-honest-discount');
    expect(sale.total_ttc).toBe(8);
    expect(taxFlags(sale.id)).toHaveLength(0);
  });

  it('accepts an honest FODEC snapshot captured from a real online sale', async () => {
    const db = getDb();
    const t = nowIso();
    db.prepare(`
      INSERT INTO tax_components (
        id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to,
        legal_reference, verification_status, effective_from, effective_to,
        active, notes, created_at, updated_at
      ) VALUES ('fodec-test-1', 'FODEC_TEST_1', 'FODEC test', 'FODEC', 'PERCENT', 1, NULL, 'LINE_NET',
        1, 0, 1, 'SALE', 'Test', 'DRAFT', NULL, NULL, 1, NULL, ?, ?)
    `).run(t, t);
    db.prepare(`INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
      VALUES ('sale-test-fodec', 'SALE_FODEC_TEST', 'Test FODEC', 'SALE', 1, NULL, ?, ?)`).run(t, t);
    db.prepare(`INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('sale-test-fodec', 'tax-component-tva-19', 10)`).run();
    db.prepare(`INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('sale-test-fodec', 'fodec-test-1', 20)`).run();
    db.prepare(`UPDATE skus SET tax_profile_id = 'sale-test-fodec' WHERE id = 'p'`).run();

    const online = await request(app).post('/api/sales').send({
      session_id: 'ses-tax',
      date: nowIso(),
      items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(online.status).toBe(201);
    expect(online.body.fodec_amount).toBeGreaterThan(0);

    const onlineItem: any = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(online.body.sale_id);
    const snapshot = {
      subtotal_ht: online.body.subtotal_ht,
      tva_amount: online.body.tva_amount,
      fodec_amount: online.body.fodec_amount,
      total_ttc: online.body.total_ttc,
      tax_breakdown: online.body.tax_breakdown,
      lines: [{
        net_total: onlineItem.net_total,
        tax_total: onlineItem.tax_total,
        tax_profile_id: onlineItem.tax_profile_id,
        tax_profile_code: 'SALE_FODEC_TEST',
        tax_breakdown: JSON.parse(onlineItem.tax_breakdown_json)
      }]
    };
    const res = await flush(saleOp('off-honest-fodec', {
      items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      tax_snapshot: snapshot
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-honest-fodec');
    expect(sale.fodec_amount).toBe(online.body.fodec_amount);
    expect(taxFlags(sale.id)).toHaveLength(0);
  });
});

describe('tax component versioning', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  async function createVersionedSetup() {
    const comp = await request(app).post('/api/tax/components').send({
      code: 'VAT_TEST_19', label: 'TVA test', kind: 'VAT', calc_type: 'PERCENT', rate: 19,
      base: 'LINE_GROSS', price_includes: 1, applies_to: 'SALE', effective_from: '2026-01-01'
    });
    expect(comp.status).toBe(201);
    const profile = await request(app).post('/api/tax/profiles').send({
      code: 'SALE_TEST19', label: 'Test 19', applies_to: 'SALE', component_ids: [comp.body.id]
    });
    expect(profile.status).toBe(201);
    getDb().prepare('UPDATE skus SET tax_profile_id = ? WHERE id = ?').run(profile.body.id, 'p');
    return { component: comp.body, profile: profile.body };
  }

  it('versions a used component on a rate change: old row closed, new dated row takes over memberships', async () => {
    const { component, profile } = await createVersionedSetup();

    const edited = await request(app).put(`/api/tax/components/${component.id}`).send({
      rate: 20, effective_from: '2026-06-01'
    });
    expect(edited.status).toBe(200);
    expect(edited.body.id).not.toBe(component.id);
    expect(edited.body.rate).toBe(20);
    expect(edited.body.code).toBe('VAT_TEST_19_V2');
    expect(edited.body.effective_from).toBe('2026-06-01');

    const db = getDb();
    const oldRow: any = db.prepare('SELECT effective_from, effective_to FROM tax_components WHERE id = ?').get(component.id);
    expect(oldRow.effective_from).toBe('2026-01-01');
    expect(oldRow.effective_to).toBe('2026-05-31');

    const memberships: any[] = db.prepare(`
      SELECT component_id, effective_from, effective_to FROM tax_profile_components
      WHERE profile_id = ? ORDER BY component_id
    `).all(profile.id);
    expect(memberships).toHaveLength(2);
    const oldMembership = memberships.find(row => row.component_id === component.id);
    const newMembership = memberships.find(row => row.component_id === edited.body.id);
    expect(oldMembership.effective_to).toBe('2026-05-31');
    expect(newMembership.effective_from).toBe('2026-06-01');
    expect(newMembership.effective_to).toBeNull();

    // Current profile view shows only the new version.
    const profiles = await request(app).get('/api/tax/profiles?applies_to=SALE');
    const found: any = profiles.body.find((row: any) => row.id === profile.id);
    expect(found.components.map((row: any) => row.id)).toEqual([edited.body.id]);

    // Resolution by date picks the version valid on that date.
    const march = resolveSaleTaxProfile(db, 'p', null, '2026-03-15');
    expect(march.profile?.components.map(row => row.code)).toEqual(['VAT_TEST_19']);
    const july = resolveSaleTaxProfile(db, 'p', null, '2026-07-01');
    expect(july.profile?.components.map(row => row.code)).toEqual(['VAT_TEST_19_V2']);
    const today = resolveSaleTaxProfile(db, 'p');
    expect(today.profile?.components.map(row => row.code)).toEqual(['VAT_TEST_19_V2']);

    const marchTax = computeSaleTax(db, [{ id: 'l1', product_id: 'p', line_total: 10, tax_profile_id: null }], 0, '2026-03-15');
    expect(marchTax.tva_amount).toBe(1.597);
    const julyTax = computeSaleTax(db, [{ id: 'l1', product_id: 'p', line_total: 10, tax_profile_id: null }], 0, '2026-07-01');
    expect(julyTax.tva_amount).toBe(1.667);
  });

  it('recomputes offline snapshots against the version valid on the sale date', async () => {
    const { component, profile } = await createVersionedSetup();
    const edited = await request(app).put(`/api/tax/components/${component.id}`).send({
      rate: 20, effective_from: '2026-06-01'
    });
    expect(edited.status).toBe(200);

    const marchHonest = await flush(saleOp('off-ver-march', {
      date: '2026-03-15T10:00:00.000Z',
      items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      tax_snapshot: honestSnapshot(10, 8.403, 1.597, 19, {
        componentId: component.id, code: 'VAT_TEST_19', profileId: profile.id, profileCode: 'SALE_TEST19'
      })
    }));
    expect(marchHonest.body.failed).toHaveLength(0);
    expect(taxFlags(saleByClient('off-ver-march').id)).toHaveLength(0);

    // A July sale still carrying the 19% device snapshot is flagged, not rejected.
    const julyStale = await flush(saleOp('off-ver-july-stale', {
      date: '2026-07-01T10:00:00.000Z',
      items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      tax_snapshot: honestSnapshot(10, 8.403, 1.597, 19, {
        componentId: component.id, code: 'VAT_TEST_19', profileId: profile.id, profileCode: 'SALE_TEST19'
      })
    }));
    expect(julyStale.body.failed).toHaveLength(0);
    const staleSale = saleByClient('off-ver-july-stale');
    expect(staleSale.tva_amount).toBe(1.597);
    const flags = taxFlags(staleSale.id);
    expect(flags).toHaveLength(1);
    expect(JSON.parse(flags[0].metadata_json).server.tva_amount).toBe(1.667);

    // A July sale with the honest 20% snapshot matches the new version.
    const julyHonest = await flush(saleOp('off-ver-july', {
      date: '2026-07-01T11:00:00.000Z',
      items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      tax_snapshot: honestSnapshot(10, 8.333, 1.667, 20, {
        componentId: edited.body.id, code: 'VAT_TEST_19_V2', profileId: profile.id, profileCode: 'SALE_TEST19'
      })
    }));
    expect(julyHonest.body.failed).toHaveLength(0);
    expect(taxFlags(saleByClient('off-ver-july').id)).toHaveLength(0);
  });

  it('still edits an unused component in place, and a label-only edit on a used component', async () => {
    const unused = await request(app).post('/api/tax/components').send({
      code: 'VAT_UNUSED', label: 'Unused', kind: 'VAT', calc_type: 'PERCENT', rate: 5,
      base: 'LINE_GROSS', price_includes: 1, applies_to: 'SALE'
    });
    expect(unused.status).toBe(201);
    const editedUnused = await request(app).put(`/api/tax/components/${unused.body.id}`).send({ rate: 6 });
    expect(editedUnused.status).toBe(200);
    expect(editedUnused.body.id).toBe(unused.body.id);
    expect(editedUnused.body.rate).toBe(6);

    const { component } = await createVersionedSetup();
    const relabelled = await request(app).put(`/api/tax/components/${component.id}`).send({ label: 'TVA test (corrigé)' });
    expect(relabelled.status).toBe(200);
    expect(relabelled.body.id).toBe(component.id);
    expect(relabelled.body.label).toBe('TVA test (corrigé)');
  });

  it('closes profile memberships instead of deleting them when a component is removed', async () => {
    const { profile } = await createVersionedSetup();
    const db = getDb();
    const updated = await request(app).put(`/api/tax/profiles/${profile.id}`).send({ component_ids: [] });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body.components).toHaveLength(0);

    const rows: any[] = db.prepare(`
      SELECT effective_from, effective_to FROM tax_profile_components WHERE profile_id = ?
    `).all(profile.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].effective_to).toBeTruthy();

    // Historical resolution still sees the component on a past date.
    const past = resolveSaleTaxProfile(db, 'p', null, '2026-03-15');
    expect(past.profile?.components.map(row => row.code)).toEqual(['VAT_TEST_19']);
    const current = resolveSaleTaxProfile(db, 'p');
    expect(current.profile?.components).toHaveLength(0);
  });
});
