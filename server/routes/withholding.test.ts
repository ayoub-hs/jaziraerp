import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import type { Database as DatabaseType } from 'better-sqlite3';
import { request, resetTestDb } from '../../tests/testApp.js';
import { withholdingRouter } from './withholding.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function configureTejShop(db: DatabaseType) {
  const set = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  set.run('tax_id', '1234567A');
  set.run('taxpayer_category', 'PM');
  set.run('shop_name', 'Société Test TEJ');
  set.run('shop_address', 'Tunis');
}

describe('Plateforme TEJ & Retenue à la Source API', () => {
  let app: express.Express;
  let db: DatabaseType;

  beforeEach(() => {
    process.env.DATABASE_PATH = ':memory:';
    db = resetTestDb();
    configureTejShop(db);
    app = express();
    app.use(express.json());
    app.use('/api/withholding', withholdingRouter);
  });

  it('creates and calculates a withholding certificate correctly with legal rates and words', async () => {
    const res = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'RECEIVED',
        party_type: 'CUSTOMER',
        party_name: 'Lycée Pilote Sfax',
        party_tax_id: '1234567/A/M/000',
        party_email: 'direction@lycee-sfax.edunet.tn',
        invoice_reference: 'FAC-2026-0042',
        operation_date: '2026-04-15',
        gross_amount: 1500.000,
        rate_percent: 1.5,
        notes: 'Fournitures scolaires commande annuelle'
      });

    expect(res.status).toBe(201);
    expect(res.body.certificate_number).toMatch(/^CRS-\d{4}-\d{4}$/);
    expect(res.body.gross_amount).toBe(1500);
    expect(res.body.rate_percent).toBe(1.5);
    expect(res.body.withheld_amount).toBe(22.5); // 1500 * 0.015 = 22.500 DT
    expect(res.body.net_amount).toBe(1477.5);
    expect(res.body.amount_words).toContain('vingt-deux dinars et cinq cents millimes');
  });

  it('accepts the current 1% purchase withholding rate', async () => {
    const res = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        party_name: 'Fournisseur 1%',
        operation_date: '2026-11-04',
        gross_amount: 3515.408,
        rate_percent: 1
      });
    expect(res.status).toBe(201);
    expect(res.body.rate_percent).toBe(1);
    expect(res.body.withheld_amount).toBe(35.154);
    expect(res.body.net_amount).toBe(3480.254);
  });

  it('reproduces the verified SATER 1% declaration with a custom certificate reference', async () => {
    db.prepare(`
      UPDATE settings SET value = '1819647Q' WHERE key = 'tax_id'
    `).run();
    db.prepare(`
      UPDATE settings SET value = 'PM' WHERE key = 'taxpayer_category'
    `).run();

    const created = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        certificate_number: '39665',
        party_name: 'SATER',
        party_tax_id: '0029548J',
        party_address: '000 LOT 99 Z I MGHIRA 3 FOUCHANA 2082',
        party_email: 'finance@sater.com.tn',
        beneficiary_phone: '99922577',
        beneficiary_id_type: 'MF',
        beneficiary_category: 'PP',
        beneficiary_resident: 1,
        beneficiary_activity: 'VTE PDTS CHIMIQUES',
        operation_date: '2026-11-04',
        gross_amount: 3515.408,
        rate_percent: 1,
        ht_amount: 2954.125,
        vat_rate: 19,
        vat_amount: 561.283,
        ttc_amount: 3515.408,
        tej_operation_code: 'RS7_000002',
        fiscal_year: '2026',
        cnpc: 0,
        p_charge: 0
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      certificate_number: '39665',
      rate_percent: 1,
      withheld_amount: 35.154,
      net_amount: 3480.254
    });

    const xml = await request(app).post('/api/withholding/export/tej-xml?year=2026&month=11');
    expect(xml.status).toBe(200);
    expect(xml.headers['content-disposition']).toContain(
      'filename="1819647Q-2026-11-0.xml"'
    );
    expect(xml.text).toContain('<Identifiant>1819647Q</Identifiant>');
    expect(xml.text).toContain('<CategorieContribuable>PM</CategorieContribuable>');
    expect(xml.text).toContain('<Ref_certif_chez_declarant>39665</Ref_certif_chez_declarant>');
    expect(xml.text).toContain('<DatePayement>04/11/2026</DatePayement>');
    expect(xml.text).toContain('IdTypeOperation="RS7_000002"');
    expect(xml.text).toContain('<TauxRS>1</TauxRS>');
    expect(xml.text).toContain('<TauxTVA>19</TauxTVA>');
    expect(xml.text).toContain('<MontantHT>2954125</MontantHT>');
    expect(xml.text).toContain('<MontantTVA>561283</MontantTVA>');
    expect(xml.text).toContain('<MontantTTC>3515408</MontantTTC>');
    expect(xml.text).toContain('<MontantRS>35154</MontantRS>');
    expect(xml.text).toContain('<MontantNetServi>3480254</MontantNetServi>');

    const duplicate = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        certificate_number: '39665',
        party_name: 'Autre Fournisseur',
        operation_date: '2026-11-04',
        gross_amount: 100,
        rate_percent: 1
      });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toMatch(/déjà utilisée/);
  });

  it('reproduces the real SODEMAP 20262803 TTC-base RS certificate', async () => {
    db.prepare(`
      INSERT INTO settings (key, value) VALUES ('tax_id', '1819647Q')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run();
    db.prepare(`
      INSERT INTO settings (key, value) VALUES ('taxpayer_category', 'PM')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run();
    db.prepare(`
      INSERT INTO settings (key, value) VALUES ('shop_name', 'SOCIETE HAJ SAMAIL PROPRIETE SHSP')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run();

    const created = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        certificate_number: '20262803',
        party_name: 'SODEMAP',
        party_tax_id: '1168830/P/A/M/000',
        party_address: 'AV Teboulbi km 9 Chiaha, Sfax',
        party_email: 'contact@sodemap.tn',
        beneficiary_phone: '36131955',
        beneficiary_id_type: 'MF',
        beneficiary_category: 'PM',
        beneficiary_resident: 1,
        beneficiary_activity: 'Vente MP Cosmétique & Détergent',
        invoice_reference: '20262803',
        operation_date: '2026-11-10',
        gross_amount: 3094.000,
        rate_percent: 1,
        ht_amount: 2600.000,
        vat_rate: 19,
        vat_amount: 494.000,
        ttc_amount: 3094.000,
        tej_operation_code: 'RS7_000002',
        fiscal_year: '2026',
        cnpc: 0,
        p_charge: 0
      });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      certificate_number: '20262803',
      party_tax_id: '1168830P',
      gross_amount: 3094,
      ht_amount: 2600,
      vat_amount: 494,
      ttc_amount: 3094,
      rate_percent: 1,
      withheld_amount: 30.940,
      net_amount: 3063.060,
      tej_operation_code: 'RS7_000002'
    });

    const xml = await request(app).post('/api/withholding/export/tej-xml?year=2026&month=11');
    expect(xml.status).toBe(200);
    expect(xml.text).toContain('<Identifiant>1819647Q</Identifiant>');
    expect(xml.text).toContain('<Identifiant>1168830P</Identifiant>');
    expect(xml.text).toMatch(
      /<Identifiant>1168830P<\/Identifiant>\s*<CategorieContribuable>PM<\/CategorieContribuable>/
    );
    expect(xml.text).toContain('<NometprenonOuRaisonsociale>SODEMAP</NometprenonOuRaisonsociale>');
    expect(xml.text).toContain('<Activite>Vente MP Cosmétique &amp; Détergent</Activite>');
    expect(xml.text).toContain('<DatePayement>10/11/2026</DatePayement>');
    expect(xml.text).toContain('<Ref_certif_chez_declarant>20262803</Ref_certif_chez_declarant>');
    expect(xml.text).toContain('IdTypeOperation="RS7_000002"');
    expect(xml.text).toContain('<MontantHT>2600000</MontantHT>');
    expect(xml.text).toContain('<MontantTVA>494000</MontantTVA>');
    expect(xml.text).toContain('<MontantTTC>3094000</MontantTTC>');
    expect(xml.text).toContain('<MontantRS>30940</MontantRS>');
    expect(xml.text).toContain('<MontantNetServi>3063060</MontantNetServi>');
  });

  it('accepts the exempt 0% and 0.5% RS7 purchase rates', async () => {
    const exempt = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        certificate_number: 'EXEMPT-001',
        party_name: 'Fournisseur Exonéré',
        party_tax_id: '9876543C',
        party_address: 'Tunis',
        party_email: 'compta@exempt.tn',
        beneficiary_phone: '71234567',
        beneficiary_id_type: 'MF',
        beneficiary_category: 'PM',
        beneficiary_resident: 1,
        operation_date: '2026-11-10',
        gross_amount: 1000,
        rate_percent: 0,
        ht_amount: 1000,
        vat_amount: 0,
        ttc_amount: 1000,
        tej_operation_code: 'RS7_000006',
        fiscal_year: '2026'
      });
    expect(exempt.status).toBe(201);
    expect(exempt.body.withheld_amount).toBe(0);
    expect(exempt.body.net_amount).toBe(1000);

    const reduced = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        certificate_number: 'REDUCED-001',
        party_name: 'Fournisseur 0,5%',
        party_tax_id: '9876543D',
        party_address: 'Tunis',
        party_email: 'compta@reduced.tn',
        beneficiary_phone: '71234568',
        beneficiary_id_type: 'MF',
        beneficiary_category: 'PM',
        beneficiary_resident: 1,
        operation_date: '2026-11-10',
        gross_amount: 1000,
        rate_percent: 0.5,
        ht_amount: 1000,
        vat_amount: 0,
        ttc_amount: 1000,
        tej_operation_code: 'RS7_000003',
        fiscal_year: '2026'
      });
    expect(reduced.status).toBe(201);
    expect(reduced.body.withheld_amount).toBe(5);
    expect(reduced.body.net_amount).toBe(995);
  });

  it('rejects an RS7 operation code whose rate does not match the TEJ form mapping', async () => {
    const created = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        certificate_number: 'MISMATCH-001',
        party_name: 'Fournisseur Mismatch',
        party_tax_id: '9876543B',
        party_address: 'Sfax',
        party_email: 'compta@mismatch.tn',
        beneficiary_phone: '74123456',
        beneficiary_id_type: 'MF',
        beneficiary_category: 'PM',
        beneficiary_resident: 1,
        operation_date: '2026-11-10',
        gross_amount: 1000,
        rate_percent: 1.5,
        ht_amount: 1000,
        vat_rate: 0,
        vat_amount: 0,
        ttc_amount: 1000,
        tej_operation_code: 'RS7_000002',
        fiscal_year: '2026',
        cnpc: 0,
        p_charge: 0
      });
    expect(created.status).toBe(201);

    const xml = await request(app).post('/api/withholding/export/tej-xml?year=2026&month=11');
    expect(xml.status).toBe(422);
    expect(xml.body.details.join(' ')).toMatch(/taux attendu : 1%/i);
  });

  it('rejects illegal withholding tax rates', async () => {
    const res = await request(app)
      .post('/api/withholding')
      .send({
        party_name: 'Test Client',
        gross_amount: 1000,
        rate_percent: 3.5 // Not a statutory Tunisian rate
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Taux de retenue invalide');
  });

  it('builds the official DeclarationsRS XML with millimes and DD/MM/YYYY dates', async () => {
    const createRes = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        party_name: 'Fournisseur & Fils <SARL>',
        party_tax_id: '9876543B',
        party_address: 'Rue de l’Industrie, Sfax',
        party_email: 'compta@fournisseur.tn',
        beneficiary_phone: '+216 74 123 456',
        beneficiary_activity: 'Fournitures industrielles',
        beneficiary_id_type: 'MF',
        beneficiary_category: 'PM',
        beneficiary_resident: 1,
        invoice_reference: 'FAC-2026-0042',
        operation_date: '2026-04-15',
        gross_amount: 1000.000,
        rate_percent: 1.5,
        ht_amount: 1000.000,
        vat_rate: 19,
        vat_amount: 190.000,
        ttc_amount: 1190.000,
        tej_operation_code: 'RS7_000001',
        fiscal_year: '2026',
        cnpc: 0,
        p_charge: 0
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.net_amount).toBe(1175); // TTC - RS, not HT - RS

    const xmlRes = await request(app).get(
      `/api/withholding/${createRes.body.id}/tej-xml`
    );
    expect(xmlRes.status).toBe(200);
    expect(xmlRes.headers['content-type']).toContain('xml');
    expect(xmlRes.text).toContain('<DeclarationsRS VersionSchema="1.0">');
    expect(xmlRes.text).toContain('<Declarant>');
    expect(xmlRes.text).toContain('<Identifiant>1234567A</Identifiant>');
    expect(xmlRes.text).toContain('<CategorieContribuable>PM</CategorieContribuable>');
    expect(xmlRes.text).toContain('<DatePayement>15/04/2026</DatePayement>');
    expect(xmlRes.text).toContain('IdTypeOperation="RS7_000001"');
    expect(xmlRes.text).toContain('<MontantHT>1000000</MontantHT>');
    expect(xmlRes.text).toContain('<MontantTVA>190000</MontantTVA>');
    expect(xmlRes.text).toContain('<MontantTTC>1190000</MontantTTC>');
    expect(xmlRes.text).toContain('<MontantRS>15000</MontantRS>');
    expect(xmlRes.text).toContain('<MontantNetServi>1175000</MontantNetServi>');
    expect(xmlRes.text).toContain('Fournisseur &amp; Fils &lt;SARL&gt;');
    expect(xmlRes.text).not.toContain('<CertificatRetenueSource');
    expect(xmlRes.text).not.toContain('<![CDATA[');
  });

  it('refuses a TEJ declaration when required certificate fields are missing', async () => {
    const createRes = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'ISSUED',
        party_type: 'SUPPLIER',
        party_name: 'Fournisseur Sans Champs',
        gross_amount: 500,
        rate_percent: 1.5,
        operation_date: '2026-04-15'
      });
    expect(createRes.status).toBe(201);

    const xmlRes = await request(app).post(
      `/api/withholding/export/tej-xml?year=2026&month=4`
    );
    expect(xmlRes.status).toBe(422);
    expect(xmlRes.body.error).toMatch(/incomplets/i);
    expect(Array.isArray(xmlRes.body.details)).toBe(true);
    expect(xmlRes.body.details.join(' ')).toMatch(/Code d’opération TEJ|Email|Téléphone|Catégorie/i);
  });

  it.skipIf(!fs.existsSync('/usr/bin/xmllint'))(
    'validates the generated declaration against the pinned September 2026 XSD',
    async () => {
      const createRes = await request(app)
        .post('/api/withholding')
        .send({
          direction: 'ISSUED',
          party_type: 'SUPPLIER',
          party_name: 'Fournisseur XSD',
          party_tax_id: '9876543B',
          party_address: 'Sfax',
          party_email: 'compta@xsd.tn',
          beneficiary_phone: '+216 74 000 000',
          beneficiary_id_type: 'MF',
          beneficiary_category: 'PM',
          beneficiary_resident: 1,
          operation_date: '2026-04-15',
          gross_amount: 1000,
          rate_percent: 1.5,
          ht_amount: 1000,
          vat_rate: 19,
          vat_amount: 190,
          ttc_amount: 1190,
          tej_operation_code: 'RS7_000001',
          fiscal_year: '2026'
        });
      expect(createRes.status).toBe(201);

      const xmlRes = await request(app).post(
        '/api/withholding/export/tej-xml?year=2026&month=4'
      );
      expect(xmlRes.status).toBe(200);

      const tmpFile = path.join(os.tmpdir(), `tej-test-${Date.now()}.xml`);
      const tmpXsdDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tej-xsd-'));
      const sourceXsdDir = path.join(__dirname, '../../docs/compliance/tej-2026-09');
      for (const file of [
        'TEJDeclarationRS_v1.0.xsd',
        'TEJISOPaysDevises.xsd',
        'TEJRSCodesOperations_v1.0.xsd'
      ]) {
        fs.copyFileSync(path.join(sourceXsdDir, file), path.join(tmpXsdDir, file));
      }
      // The published archive contains a duplicated </xs:enumeration> after
      // the IDR entry in TEJISOPaysDevises.xsd. Keep the pinned file verbatim,
      // remove only that malformed duplicate in the throwaway validation copy.
      const paysPath = path.join(tmpXsdDir, 'TEJISOPaysDevises.xsd');
      const pays = fs
        .readFileSync(paysPath, 'utf8')
        .replace(/(<\/xs:enumeration>)\s*(<\/xs:enumeration>)/, '$1');
      fs.writeFileSync(paysPath, pays, 'utf8');
      const xsd = path.join(tmpXsdDir, 'TEJDeclarationRS_v1.0.xsd');

      fs.writeFileSync(tmpFile, xmlRes.text, 'utf8');
      try {
        execFileSync('/usr/bin/xmllint', ['--noout', '--schema', xsd, tmpFile], {
          stdio: 'pipe'
        });
      } finally {
        fs.unlinkSync(tmpFile);
        fs.rmSync(tmpXsdDir, { recursive: true, force: true });
      }
    }
  );

  it('sends certificate via email dispatch endpoint', async () => {
    const createRes = await request(app)
      .post('/api/withholding')
      .send({
        party_name: 'Société Horizon',
        party_email: 'compta@horizon.tn',
        gross_amount: 1200,
        rate_percent: 1.5
      });

    const certId = createRes.body.id;
    const emailRes = await request(app)
      .post(`/api/withholding/${certId}/send-email`)
      .send({});

    expect(emailRes.status).toBe(200);
    expect(emailRes.body.ok).toBe(true);
    expect(emailRes.body.sent_to).toBe('compta@horizon.tn');
  });
});
