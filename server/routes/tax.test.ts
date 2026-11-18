import { beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  getDb,
  request,
  resetTestDb,
  unauthenticatedRequest
} from '../../tests/testApp.js';
import {
  calculateLineTax,
  resolveSaleTaxProfile,
  type TaxComponent,
  type TaxProfile
} from '../services/taxService.js';

function seedProduct(id = 'tax-prod-1') {
  const db = getDb();
  db.prepare(`
    INSERT INTO products (
      id, name, category, type, stock_quantity, low_stock_threshold,
      cost_reference, retail_price, wholesale_price, active, created_at, updated_at
    ) VALUES (?, 'Savon Taxable', 'Hygiène', 'RESALE', 10, 1, 1.000, 1.190, 1.000, 1, ?, ?)
  `).run(id, new Date().toISOString(), new Date().toISOString());
  return id;
}

function makeProfile(components: Partial<TaxComponent>[]): TaxProfile {
  const now = new Date().toISOString();
  return {
    id: 'profile-test',
    code: 'TEST',
    label: 'Test',
    applies_to: 'SALE',
    active: 1,
    notes: null,
    created_at: now,
    updated_at: now,
    components: components.map((component, index) => ({
      id: `component-${index}`,
      code: `CODE_${index}`,
      label: `Taxe ${index}`,
      kind: 'VAT',
      calc_type: 'PERCENT',
      rate: 19,
      fixed_amount: null,
      base: 'LINE_NET',
      price_includes: 0,
      in_vat_base: 0,
      recoverable: 1,
      applies_to: 'SALE',
      legal_reference: null,
      verification_status: 'DRAFT',
      verified_by: null,
      verified_at: null,
      effective_from: null,
      effective_to: null,
      active: 1,
      notes: null,
      created_at: now,
      updated_at: now,
      sort_order: (index + 1) * 10,
      ...component
    }))
  };
}

describe('Tax configuration (Phase B2)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('seeds one draft 19% sale profile without inventing other taxes', async () => {
    const components = await request(app).get('/api/tax/components');
    expect(components.status).toBe(200);
    expect(components.body).toHaveLength(1);
    expect(components.body[0]).toMatchObject({
      code: 'TVA_19',
      kind: 'VAT',
      rate: 19,
      verification_status: 'DRAFT',
      price_includes: 1,
      applies_to: 'SALE'
    });

    const profiles = await request(app).get('/api/tax/profiles');
    expect(profiles.status).toBe(200);
    expect(profiles.body).toHaveLength(1);
    expect(profiles.body[0]).toMatchObject({
      code: 'SALE_STANDARD',
      applies_to: 'SALE',
      is_default_sale: true
    });
    expect(profiles.body[0].components.map((c: any) => c.code)).toEqual(['TVA_19']);
  });

  it('resolves the default profile for a product without its own profile', () => {
    const productId = seedProduct();
    const effective = resolveSaleTaxProfile(getDb(), productId);
    expect(effective.source).toBe('DEFAULT');
    expect(effective.legacy_fallback).toBe(false);
    expect(effective.profile?.code).toBe('SALE_STANDARD');
  });

  it('exposes a read-only catalogue to the POS without an admin session', async () => {
    const res = await unauthenticatedRequest(app).get('/api/tax/catalog');
    expect(res.status).toBe(200);
    expect(res.body.default_sale_tax_profile_id).toBe('tax-profile-sale-standard');
    expect(res.body.profiles).toHaveLength(1);
    expect(res.body.profiles[0]).toMatchObject({
      code: 'SALE_STANDARD',
      applies_to: 'SALE',
      active: 1
    });
    expect(res.body.profiles[0].components[0]).toMatchObject({
      code: 'TVA_19',
      kind: 'VAT',
      rate: 19,
      price_includes: 1
    });
  });

  it('keeps tax configuration ADMIN-only', async () => {
    const setup = await request(app)
      .post('/api/auth/setup')
      .send({ pin: '1234', master_password: 'secret123' });
    expect(setup.status).toBe(200);

    const cashier = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Caissier Tax', pin: '4321', role: 'CASHIER' });
    expect(cashier.status).toBe(201);

    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '4321' });
    expect(login.status).toBe(200);

    const read = await unauthenticatedRequest(app)
      .get('/api/tax/components')
      .set('Authorization', `Bearer ${login.body.token}`);
    expect(read.status).toBe(403);

    const write = await unauthenticatedRequest(app)
      .post('/api/tax/components')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ code: 'NOPE', label: 'Nope', kind: 'VAT', calc_type: 'PERCENT', rate: 1 });
    expect(write.status).toBe(403);

    const anonymous = await unauthenticatedRequest(app).get('/api/tax/components');
    expect(anonymous.status).toBe(401);
  });

  it('creates, validates and audits a tax component', async () => {
    const created = await request(app)
      .post('/api/tax/components')
      .send({
        code: 'fodec_test',
        label: 'FODEC test',
        kind: 'FODEC',
        calc_type: 'PERCENT',
        rate: 1,
        base: 'LINE_NET',
        applies_to: 'BOTH',
        legal_reference: 'À vérifier'
      });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      code: 'FODEC_TEST',
      rate: 1,
      verification_status: 'DRAFT',
      verified_by: null
    });

    const duplicate = await request(app)
      .post('/api/tax/components')
      .send({
        code: 'FODEC_TEST',
        label: 'Doublon',
        kind: 'FODEC',
        calc_type: 'PERCENT',
        rate: 1
      });
    expect(duplicate.status).toBe(409);

    const unsignedVerified = await request(app)
      .put(`/api/tax/components/${created.body.id}`)
      .send({ verification_status: 'VERIFIED' });
    expect(unsignedVerified.status).toBe(400);
    expect(unsignedVerified.body.error).toMatch(/référence légale/i);

    const signed = await request(app)
      .put(`/api/tax/components/${created.body.id}`)
      .send({
        verification_status: 'VERIFIED',
        legal_reference: 'Note de service 2026-01',
        verified_by: 'Expert Comptable',
        verified_at: '2026-11-18'
      });
    expect(signed.status).toBe(200);
    expect(signed.body.verification_status).toBe('VERIFIED');

    const audit = getDb()
      .prepare("SELECT COUNT(*) as count FROM audit_log WHERE entity_type = 'TAX_COMPONENT'")
      .get() as { count: number };
    expect(Number(audit.count)).toBeGreaterThanOrEqual(2);
  });

  it('rejects a fixed tax on a line and multiple included taxes', () => {
    const fixed = makeProfile([
      { calc_type: 'FIXED', rate: null, fixed_amount: 1, base: 'DOCUMENT_NET' }
    ]);
    expect(() => calculateLineTax(10, fixed)).toThrow(/taxes fixes/i);

    const twoIncluded = makeProfile([
      { price_includes: 1, rate: 19, base: 'LINE_GROSS' },
      { price_includes: 1, rate: 7, base: 'LINE_GROSS' }
    ]);
    expect(() => calculateLineTax(10, twoIncluded)).toThrow(/Plusieurs taxes incluses/i);

    const mixed = makeProfile([
      { price_includes: 1, rate: 19, base: 'LINE_GROSS' },
      { price_includes: 0, rate: 1, base: 'LINE_NET' }
    ]);
    expect(() => calculateLineTax(10, mixed)).toThrow(/Mélanger/i);
  });

  it('extracts included VAT and adds exclusive VAT without losing a millime', () => {
    const included = makeProfile([
      { price_includes: 1, rate: 19, base: 'LINE_GROSS' }
    ]);
    const extracted = calculateLineTax(1.19, included);
    expect(extracted.net).toBe(1.0);
    expect(extracted.tax_total).toBe(0.19);
    expect(extracted.total).toBe(1.19);

    const added = makeProfile([
      { price_includes: 0, rate: 7, base: 'LINE_NET' }
    ]);
    const addedResult = calculateLineTax(1.0, added);
    expect(addedResult.net).toBe(1.0);
    expect(addedResult.tax_total).toBe(0.07);
    expect(addedResult.total).toBe(1.07);
  });

  it('creates a profile, assigns it to a product and guards deletion', async () => {
    const component = await request(app)
      .post('/api/tax/components')
      .send({
        code: 'TVA_7_TEST',
        label: 'TVA 7% test',
        kind: 'VAT',
        calc_type: 'PERCENT',
        rate: 7,
        base: 'LINE_GROSS',
        price_includes: 1,
        applies_to: 'SALE'
      });
    expect(component.status).toBe(201);

    const profile = await request(app)
      .post('/api/tax/profiles')
      .send({
        code: 'SALE_7_TEST',
        label: 'Ventes 7% test',
        applies_to: 'SALE',
        component_ids: [component.body.id]
      });
    expect(profile.status).toBe(201);
    expect(profile.body.components).toHaveLength(1);

    const productId = seedProduct('tax-prod-assigned');
    const assign = await request(app)
      .put(`/api/tax/products/${productId}`)
      .send({ tax_profile_id: profile.body.id });
    expect(assign.status).toBe(200);
    expect(assign.body.tax_profile_id).toBe(profile.body.id);

    const effective = await request(app).get(`/api/tax/effective/${productId}`);
    expect(effective.status).toBe(200);
    expect(effective.body.source).toBe('PRODUCT');
    expect(effective.body.profile.code).toBe('SALE_7_TEST');

    const deleteProfile = await request(app).delete(`/api/tax/profiles/${profile.body.id}`);
    expect(deleteProfile.status).toBe(409);
    expect(deleteProfile.body.error).toMatch(/assigné/i);

    const deleteComponent = await request(app).delete(
      `/api/tax/components/${component.body.id}`
    );
    expect(deleteComponent.status).toBe(409);

    const deleteDefault = await request(app).delete(
      '/api/tax/profiles/tax-profile-sale-standard'
    );
    expect(deleteDefault.status).toBe(409);
  });

  it('validates default profile settings against scope and existence', async () => {
    const missing = await request(app)
      .put('/api/settings/shop')
      .send({ default_sale_tax_profile_id: 'does-not-exist' });
    expect(missing.status).toBe(400);

    const purchase = await request(app)
      .post('/api/tax/profiles')
      .send({
        code: 'PURCHASE_STD_TEST',
        label: 'Achats test',
        applies_to: 'PURCHASE',
        component_ids: []
      });
    expect(purchase.status).toBe(201);

    const wrongScope = await request(app)
      .put('/api/settings/shop')
      .send({ default_sale_tax_profile_id: purchase.body.id });
    expect(wrongScope.status).toBe(400);
    expect(wrongScope.body.error).toMatch(/PURCHASE/);

    const ok = await request(app)
      .put('/api/settings/shop')
      .send({
        default_sale_tax_profile_id: 'tax-profile-sale-standard',
        default_purchase_tax_profile_id: purchase.body.id
      });
    expect(ok.status).toBe(200);
    expect(ok.body.default_purchase_tax_profile_id).toBe(purchase.body.id);
  });
});
