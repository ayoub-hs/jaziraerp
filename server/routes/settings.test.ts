import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { cleanupOldSettings } from '../db/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('F6: Settings Route, Sales Integration, and Migration Cleanup', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('a) GET /api/settings/shop returns name default and blank others', async () => {
    // The shared test fixture seeds a valid MF so invoice tests can issue
    // numbers. This case explicitly exercises the blank first-run identity.
    getDb().prepare("UPDATE settings SET value = '' WHERE key = 'tax_id'").run();
    const res = await request(app).get('/api/settings/shop');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      shop_name: 'Mon Entreprise',
      shop_subtitle: '',
      shop_address: '',
      shop_city: '',
      shop_postal_code: '',
      shop_country: 'TN',
      shop_rib: '',
      shop_phone: '',
      tax_id: '',
      default_retail_markup_percent: '',
      default_wholesale_markup_percent: '',
      business_preset: '',
      modules_configured: '0',
      withholding_agent: '0',
      legal_form: '',
      taxpayer_category: '',
      tax_residence: '1',
      activity: '',
      email: '',
      fiscal_year_start_month: '1',
      vat_regime: '',
      default_sale_tax_profile_id: 'tax-profile-sale-standard',
      default_purchase_tax_profile_id: '',
      receipt_legal_mentions: '',
      invoice_legal_mentions: '',
      delivery_note_legal_mentions: '',
      gift_receipt_terms: '',
      gift_receipt_validity_days: '30',
      document_retention_years: '',
      document_retention_note: '',
      sale_timbre_mode: 'STANDARD',
      large_surface_ticket_timbre: '0',
      vat_retention_rate: '25',
      comptoir_stock_priority: 'LIBRE',
      deferred_invoice_timbre: '1',
      deferred_invoice_require_customer: '0',
      comptoir_vat_treatment: 'DEFERRED',
      fiscal_origin_mode: 'LEGACY',
      enabled_modules: expect.any(String),
      enabled_payment_methods: expect.any(String),
      printer_width: '58'
    });
  });

  it('a) PUT /api/settings/shop trims, saves, and ignores unknown keys', async () => {
    const res = await request(app)
      .put('/api/settings/shop')
      .send({
        shop_name: '  Al Jazira Store  ',
        shop_subtitle: '  Hygiène Pro  ',
        shop_address: '  Rue de la République, Djerba  ',
        shop_phone: '  +216 75 123 456  ',
        tax_id: '  9876543/B/N/000  ',
        unknown_field: 'should be ignored',
        another_random_key: 12345
      });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      shop_name: 'Al Jazira Store',
      shop_subtitle: 'Hygiène Pro',
      shop_address: 'Rue de la République, Djerba',
      shop_city: '',
      shop_postal_code: '',
      shop_country: 'TN',
      shop_rib: '',
      shop_phone: '+216 75 123 456',
      tax_id: '9876543/B/N/000',
      default_retail_markup_percent: '',
      default_wholesale_markup_percent: '',
      business_preset: '',
      modules_configured: '0',
      withholding_agent: '0',
      legal_form: '',
      taxpayer_category: '',
      tax_residence: '1',
      activity: '',
      email: '',
      fiscal_year_start_month: '1',
      vat_regime: '',
      default_sale_tax_profile_id: 'tax-profile-sale-standard',
      default_purchase_tax_profile_id: '',
      receipt_legal_mentions: '',
      invoice_legal_mentions: '',
      delivery_note_legal_mentions: '',
      gift_receipt_terms: '',
      gift_receipt_validity_days: '30',
      document_retention_years: '',
      document_retention_note: '',
      sale_timbre_mode: 'STANDARD',
      large_surface_ticket_timbre: '0',
      vat_retention_rate: '25',
      comptoir_stock_priority: 'LIBRE',
      deferred_invoice_timbre: '1',
      deferred_invoice_require_customer: '0',
      comptoir_vat_treatment: 'DEFERRED',
      fiscal_origin_mode: 'LEGACY',
      enabled_modules: expect.any(String),
      enabled_payment_methods: expect.any(String),
      printer_width: '58'
    });

    // Verify GET returns the saved data
    const getRes = await request(app).get('/api/settings/shop');
    expect(getRes.status).toBe(200);
    expect(getRes.body).toEqual({
      shop_name: 'Al Jazira Store',
      shop_subtitle: 'Hygiène Pro',
      shop_address: 'Rue de la République, Djerba',
      shop_city: '',
      shop_postal_code: '',
      shop_country: 'TN',
      shop_rib: '',
      shop_phone: '+216 75 123 456',
      tax_id: '9876543/B/N/000',
      default_retail_markup_percent: '',
      default_wholesale_markup_percent: '',
      business_preset: '',
      modules_configured: '0',
      withholding_agent: '0',
      legal_form: '',
      taxpayer_category: '',
      tax_residence: '1',
      activity: '',
      email: '',
      fiscal_year_start_month: '1',
      vat_regime: '',
      default_sale_tax_profile_id: 'tax-profile-sale-standard',
      default_purchase_tax_profile_id: '',
      receipt_legal_mentions: '',
      invoice_legal_mentions: '',
      delivery_note_legal_mentions: '',
      gift_receipt_terms: '',
      gift_receipt_validity_days: '30',
      document_retention_years: '',
      document_retention_note: '',
      sale_timbre_mode: 'STANDARD',
      large_surface_ticket_timbre: '0',
      vat_retention_rate: '25',
      comptoir_stock_priority: 'LIBRE',
      deferred_invoice_timbre: '1',
      deferred_invoice_require_customer: '0',
      comptoir_vat_treatment: 'DEFERRED',
      fiscal_origin_mode: 'LEGACY',
      enabled_modules: expect.any(String),
      enabled_payment_methods: expect.any(String),
      printer_width: '58'
    });
  });

  it('b) canonicalizes enabled_modules, accepts core-only, and rejects unavailable ids', async () => {
    const ok = await request(app)
      .put('/api/settings/shop')
      .send({ enabled_modules: ['bookshop', 'manufacturing', 'bookshop'] });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body.enabled_modules)).toEqual(['manufacturing', 'bookshop']);

    const coreOnly = await request(app)
      .put('/api/settings/shop')
      .send({ enabled_modules: [] });
    expect(coreOnly.status).toBe(200);
    expect(coreOnly.body.enabled_modules).toBe('[]');

    for (const bad of [['restaurant'], ['inventory'], ['treasury'], ['not-a-module']]) {
      const res = await request(app)
        .put('/api/settings/shop')
        .send({ enabled_modules: bad });
      expect(res.status).toBe(400);
    }

    const invalidJson = await request(app)
      .put('/api/settings/shop')
      .send({ enabled_modules: 'not-json' });
    expect(invalidJson.status).toBe(400);

    // Rejected writes must not change the stored core-only selection.
    const getRes = await request(app).get('/api/settings/shop');
    expect(getRes.body.enabled_modules).toBe('[]');
  });

  it('keeps cash enabled and validates payment-method toggles', async () => {
    const initial = await request(app).get('/api/settings/shop');
    const initialMethods = JSON.parse(initial.body.enabled_payment_methods) as string[];
    expect(initialMethods).toContain('CASH');
    expect(initialMethods.length).toBeGreaterThan(1);

    const card = await request(app)
      .put('/api/settings/shop')
      .send({ enabled_payment_methods: ['CARD'] });
    expect(card.status).toBe(200);
    expect(JSON.parse(card.body.enabled_payment_methods)).toEqual(['CASH', 'CARD']);

    const cashOnly = await request(app)
      .put('/api/settings/shop')
      .send({ enabled_payment_methods: [] });
    expect(cashOnly.status).toBe(200);
    expect(JSON.parse(cashOnly.body.enabled_payment_methods)).toEqual(['CASH']);

    const emptyString = await request(app)
      .put('/api/settings/shop')
      .send({ enabled_payment_methods: '' });
    expect(emptyString.status).toBe(200);
    expect(JSON.parse(emptyString.body.enabled_payment_methods)).toEqual(['CASH']);

    const bad = await request(app)
      .put('/api/settings/shop')
      .send({ enabled_payment_methods: ['BITCOIN'] });
    expect(bad.status).toBe(400);
  });

  it('fails closed when a configured install has missing or corrupt modules', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('modules_configured', '1')").run();
    db.prepare("DELETE FROM settings WHERE key = 'enabled_modules'").run();

    const missing = await unauthenticatedRequest(app).get('/api/settings/shop');
    expect(missing.status).toBe(200);
    expect(missing.body.enabled_modules).toBe('[]');

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', 'not-json')").run();
    const corrupt = await unauthenticatedRequest(app).get('/api/settings/shop');
    expect(corrupt.status).toBe(200);
    expect(corrupt.body.enabled_modules).toBe('[]');

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('withholding_agent', '1')").run();
    const agent = await unauthenticatedRequest(app).get('/api/settings/shop');
    expect(JSON.parse(agent.body.enabled_modules)).toEqual(['tej_withholding']);
  });

  it('marks module writes as configured even when the flag is omitted', async () => {
    const res = await request(app)
      .put('/api/settings/shop')
      .send({ enabled_modules: ['bookshop'] });
    expect(res.status).toBe(200);
    expect(res.body.modules_configured).toBe('1');

    const getRes = await request(app).get('/api/settings/shop');
    expect(getRes.body.modules_configured).toBe('1');
    expect(JSON.parse(getRes.body.enabled_modules)).toEqual(['bookshop']);
  });

  it('b) persists business_preset and modules_configured and validates them', async () => {
    const res = await request(app)
      .put('/api/settings/shop')
      .send({ business_preset: 'MANUFACTURING', modules_configured: '1' });
    expect(res.status).toBe(200);
    expect(res.body.business_preset).toBe('MANUFACTURING');
    expect(res.body.modules_configured).toBe('1');

    const badPreset = await request(app)
      .put('/api/settings/shop')
      .send({ business_preset: 'RESTAURANT' });
    expect(badPreset.status).toBe(400);

    const badFlag = await request(app)
      .put('/api/settings/shop')
      .send({ modules_configured: 'yes' });
    expect(badFlag.status).toBe(400);
  });

  it('requires an ADMIN session for module onboarding, including the first run', async () => {
    const before = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .send({ shop_name: 'Not yet allowed' });
    expect(before.status).toBe(401);

    const onboardingWithoutAdmin = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .send({
        enabled_modules: ['manufacturing'],
        business_preset: 'MANUFACTURING',
        modules_configured: '1'
      });
    expect(onboardingWithoutAdmin.status).toBe(401);

    const onboarding = await request(app)
      .put('/api/settings/shop')
      .send({
        enabled_modules: ['manufacturing'],
        business_preset: 'MANUFACTURING',
        modules_configured: '1'
      });
    expect(onboarding.status).toBe(200);
    expect(onboarding.body.modules_configured).toBe('1');
    expect(JSON.parse(onboarding.body.enabled_modules)).toEqual(['manufacturing']);

    const after = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .send({ enabled_modules: [] });
    expect(after.status).toBe(401);
  });

  it('b) stores document legal mentions without approving them', async () => {
    const res = await request(app)
      .put('/api/settings/shop')
      .send({
        receipt_legal_mentions: 'Merci — RC 12345',
        invoice_legal_mentions: 'SARL au capital de 10 000 DT\nRC 12345',
        delivery_note_legal_mentions: 'Marchandises vérifiées à la livraison'
      });
    expect(res.status).toBe(200);
    expect(res.body.receipt_legal_mentions).toBe('Merci — RC 12345');
    expect(res.body.invoice_legal_mentions).toContain('capital de 10 000 DT');
    expect(res.body.delivery_note_legal_mentions).toBe('Marchandises vérifiées à la livraison');

    const getRes = await request(app).get('/api/settings/shop');
    expect(getRes.body.invoice_legal_mentions).toContain('RC 12345');
  });

  it('b) forces the TEJ module when withholding_agent is enabled', async () => {
    const res = await request(app)
      .put('/api/settings/shop')
      .send({ withholding_agent: '1', enabled_modules: [] });
    expect(res.status).toBe(200);
    expect(res.body.withholding_agent).toBe('1');
    expect(JSON.parse(res.body.enabled_modules)).toContain('tej_withholding');

    const getRes = await request(app).get('/api/settings/shop');
    expect(JSON.parse(getRes.body.enabled_modules)).toContain('tej_withholding');
  });

  it('a) rejects non-string and over-length with 400', async () => {
    // Non-string rejection
    const nonStringRes = await request(app)
      .put('/api/settings/shop')
      .send({
        shop_name: 12345
      });
    expect(nonStringRes.status).toBe(400);
    expect(nonStringRes.body.error).toContain('doit être une chaîne de caractères');

    // Over-length rejection: shop_name > 60 chars
    const overNameRes = await request(app)
      .put('/api/settings/shop')
      .send({
        shop_name: 'A'.repeat(61)
      });
    expect(overNameRes.status).toBe(400);
    expect(overNameRes.body.error).toContain('dépasse la longueur maximale de 60');

    // Over-length rejection: tax_id > 30 chars
    const overTaxRes = await request(app)
      .put('/api/settings/shop')
      .send({
        tax_id: 'T'.repeat(31)
      });
    expect(overTaxRes.status).toBe(400);
    expect(overTaxRes.body.error).toContain('dépasse la longueur maximale de 30');
  });

  it('a) sale payload returns the saved tax_id and subtitle', async () => {
    // Save custom settings
    await request(app)
      .put('/api/settings/shop')
      .send({
        shop_name: 'Al Jazira POS',
        shop_subtitle: 'Chimie & Nettoyage',
        shop_address: 'Zone Artisanale, Djerba',
        shop_phone: '+216 75 000 111',
        tax_id: '1122334/C/A/000'
      });

    // Seed register session & product
    const db = getDb();
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('ses-set-1', 'SES-SET-1', 'Countertop', '2026-10-04 08:00:00', 100.000, 100.000, 'OPEN')
    `).run();

    seedSku(db, {
      skuId: 'prod-s1',
      productName: 'Savon Main',
      variantLabel: '500ml',
      retailPrice: 4,
      wholesalePrice: 3.5,
      stockQty: 50,
      stockCost: 2,
      barcodes: [{ barcode: '6199990001', isPrimary: true }]
    });

    // Create sale
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-set-1',
        items: [
          { sku_id: 'prod-s1', quantity: 1, unit_price: 4.000 }
        ],
        cash_paid: 4.000
      });

    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.id;

    // Fetch sale details (which includes receipt object)
    const getSaleRes = await request(app).get(`/api/sales/${saleId}`);
    expect(getSaleRes.status).toBe(200);
    expect(getSaleRes.body.receipt.shop_name).toBe('Al Jazira POS');
    expect(getSaleRes.body.receipt.shop_subtitle).toBe('Chimie & Nettoyage');
    expect(getSaleRes.body.receipt.shop_address).toBe('Zone Artisanale, Djerba');
    expect(getSaleRes.body.receipt.shop_phone).toBe('+216 75 000 111');
    expect(getSaleRes.body.receipt.shop_tax_id).toBe('1122334/C/A/000');
  });

  it('d) cleanup: a DB containing the old placeholder strings is blanked on init', () => {
    const memoryDb = new Database(':memory:');
    const schemaSql = fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8');
    memoryDb.exec(schemaSql);

    // Insert old placeholder strings explicitly
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_address', 'Route de Gabès Km 3.5, Sfax, Tunisie')").run();
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_phone', '+216 74 000 000')").run();
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('tax_id', '1234567/A/M/000')").run();

    // Verify they are present
    const beforeAddr: any = memoryDb.prepare("SELECT value FROM settings WHERE key = 'shop_address'").get();
    expect(beforeAddr.value).toBe('Route de Gabès Km 3.5, Sfax, Tunisie');

    // Run cleanup
    cleanupOldSettings(memoryDb);

    // Verify all old placeholder values are now blank strings
    const addr: any = memoryDb.prepare("SELECT value FROM settings WHERE key = 'shop_address'").get();
    const phone: any = memoryDb.prepare("SELECT value FROM settings WHERE key = 'shop_phone'").get();
    const tax: any = memoryDb.prepare("SELECT value FROM settings WHERE key = 'tax_id'").get();
    const sub: any = memoryDb.prepare("SELECT value FROM settings WHERE key = 'shop_subtitle'").get();

    expect(addr.value).toBe('');
    expect(phone.value).toBe('');
    expect(tax.value).toBe('');
    expect(sub.value).toBe('');

    memoryDb.close();
  });

  it('GET /api/settings never exposes credential material', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', ?)").run('a'.repeat(128));
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('master_password_hash', ?)").run('b'.repeat(128));
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('install_salt', 'deadbeef')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();

    const res = await request(app).get('/api/settings');
    expect(res.status).toBe(200);
    expect(res.body.pin_hash).toBeUndefined();
    expect(res.body.master_password_hash).toBeUndefined();
    expect(res.body.install_salt).toBeUndefined();
    expect(res.body.is_auth_configured).toBeUndefined();
    expect(res.body.default_delivery_fee).toBe('5.000');
    expect(res.body.pos_delivery_enabled).toBe('0');
  });

  it('rejects writes to auth, secret and host-path keys without changing them', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', 'original-hash')").run();

    const attempts = [
      { is_auth_configured: 'false' },
      { pin_hash: 'attacker' },
      { install_salt: 'attacker' },
      { is_locked: 'false' },
      { external_backup_path: '/etc' }
    ];
    for (const body of attempts) {
      const res = await request(app).put('/api/settings').send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('non autorisée');
    }

    const authRow: any = db.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get();
    const pinRow: any = db.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get();
    expect(authRow.value).toBe('true');
    expect(pinRow.value).toBe('original-hash');
  });

  it('still accepts whitelisted general keys and dynamic service_price keys', async () => {
    const res = await request(app).put('/api/settings').send({
      pos_delivery_enabled: '1',
      default_delivery_fee: '7.500',
      service_price_plastif: '2.000',
      service_price_laser_color: '0.900'
    });
    expect(res.status).toBe(200);
    expect(res.body.pos_delivery_enabled).toBe('1');
    expect(res.body.default_delivery_fee).toBe('7.500');
    expect(res.body.service_price_plastif).toBe('2.000');
    expect(res.body.service_price_laser_color).toBe('0.900');
  });

  it('validates POS profile modes and feature flags at the settings boundary', async () => {
    const valid = await request(app).put('/api/settings').send({
      pos_profile: 'ADVANCED',
      catalogue_mode: 'TEXT',
      pricing_mode: 'PRICE_LISTS',
      stock_mode: 'LOCATIONS',
      receipt_mode: 'BOTH',
      pos_flag_images: '1',
      pos_flag_variant_matrix: '0'
    });
    expect(valid.status).toBe(200);
    expect(valid.body).toMatchObject({
      pos_profile: 'ADVANCED',
      catalogue_mode: 'TEXT',
      pricing_mode: 'PRICE_LISTS',
      stock_mode: 'LOCATIONS',
      receipt_mode: 'BOTH',
      pos_flag_images: '1',
      pos_flag_variant_matrix: '0'
    });

    const invalidMode = await request(app).put('/api/settings').send({ pos_profile: 'ENTERPRISE' });
    expect(invalidMode.status).toBe(400);
    expect(invalidMode.body.error).toContain('pos_profile');

    const invalidFlag = await request(app).put('/api/settings').send({ pos_flag_images: '2' });
    expect(invalidFlag.status).toBe(400);
    expect(invalidFlag.body.error).toContain('pos_flag_images');

    const invalidRounding = await request(app).put('/api/settings').send({ cash_rounding_mode: 'ROUND_SOMETHING' });
    expect(invalidRounding.status).toBe(400);
    expect(invalidRounding.body.error).toContain('cash_rounding_mode');

    const validRounding = await request(app).put('/api/settings').send({ cash_rounding_mode: 'NEAREST_50' });
    expect(validRounding.status).toBe(200);
    expect(validRounding.body.cash_rounding_mode).toBe('NEAREST_50');

    const unchanged = await request(app).get('/api/settings');
    expect(unchanged.body.pos_profile).toBe('ADVANCED');
    expect(unchanged.body.pos_flag_images).toBe('1');
  });

  it('validates service pricing tiers', async () => {
    const valid = await request(app).put('/api/settings').send({
      service_pricing_tiers: [
        { service: 'COPY_BW', min_qty: 1, max_qty: 9, unit_price: 0.1 },
        { service: 'COPY_BW', min_qty: 10, max_qty: null, unit_price: 0.08 }
      ]
    });
    expect(valid.status).toBe(200);
    expect(JSON.parse(valid.body.service_pricing_tiers)).toEqual([
      { service: 'COPY_BW', min_qty: 1, max_qty: 9, unit_price: 0.1 },
      { service: 'COPY_BW', min_qty: 10, max_qty: null, unit_price: 0.08 }
    ]);

    const invalid = await request(app).put('/api/settings').send({
      service_pricing_tiers: [
        { service: 'COPY_BW', min_qty: 1, max_qty: 10, unit_price: 0.1 },
        { service: 'COPY_BW', min_qty: 10, max_qty: null, unit_price: 0.08 }
      ]
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toMatch(/chevauchent/i);
  });

  it('rejects a mixed payload as a whole so no partial write occurs', async () => {
    const res = await request(app).put('/api/settings').send({
      default_delivery_fee: '9.999',
      is_auth_configured: 'false'
    });
    expect(res.status).toBe(400);
    const res2 = await request(app).get('/api/settings');
    expect(res2.body.default_delivery_fee).toBe('5.000');
  });

  it('validates default_retail_markup_percent and default_wholesale_markup_percent range (0-1000) and blank allowed', async () => {
    // Valid values (numeric or numeric strings, float allowed)
    const validRes = await request(app)
      .put('/api/settings/shop')
      .send({
        default_retail_markup_percent: 30,
        default_wholesale_markup_percent: '25.5'
      });
    expect(validRes.status).toBe(200);
    expect(validRes.body.default_retail_markup_percent).toBe('30');
    expect(validRes.body.default_wholesale_markup_percent).toBe('25.5');

    // Blank allowed
    const blankRes = await request(app)
      .put('/api/settings/shop')
      .send({
        default_retail_markup_percent: '',
        default_wholesale_markup_percent: null
      });
    expect(blankRes.status).toBe(200);
    expect(blankRes.body.default_retail_markup_percent).toBe('');
    expect(blankRes.body.default_wholesale_markup_percent).toBe('');

    // Rejection: negative < 0
    const negRes = await request(app)
      .put('/api/settings/shop')
      .send({
        default_retail_markup_percent: -5
      });
    expect(negRes.status).toBe(400);
    expect(negRes.body.error).toContain('doit être un nombre entre 0 et 1000');

    // Rejection: > 1000
    const overRes = await request(app)
      .put('/api/settings/shop')
      .send({
        default_wholesale_markup_percent: 1001
      });
    expect(overRes.status).toBe(400);
    expect(overRes.body.error).toContain('doit être un nombre entre 0 et 1000');

    // Rejection: non-numeric string
    const nanRes = await request(app)
      .put('/api/settings/shop')
      .send({
        default_retail_markup_percent: 'abc'
      });
    expect(nanRes.status).toBe(400);
    expect(nanRes.body.error).toContain('doit être un nombre entre 0 et 1000');
  });
});

