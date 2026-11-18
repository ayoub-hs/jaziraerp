import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { getDb } from '../db/index.js';
import { withholdingRouter } from './withholding.js';

describe('Plateforme TEJ & Retenue à la Source API', () => {
  let app: express.Express;

  beforeEach(() => {
    process.env.DATABASE_PATH = ':memory:';
    const db = getDb(':memory:');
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

  it('blocks TEJ XML export until the official schema mapping is signed off', async () => {
    const createRes = await request(app)
      .post('/api/withholding')
      .send({
        direction: 'RECEIVED',
        party_name: 'Collège Habib Bourguiba',
        party_tax_id: '9876543/B/C/000',
        gross_amount: 2000,
        rate_percent: 1.5
      });

    const certId = createRes.body.id;
    const xmlRes = await request(app).get(`/api/withholding/${certId}/tej-xml`);

    expect(xmlRes.status).toBe(409);
    expect(xmlRes.body.code).toBe('TEJ_EXPORT_NOT_COMPLIANT');
    expect(xmlRes.body.error).toMatch(/schéma officiel de septembre 2026/i);
    expect(xmlRes.body.legal_register).toBe('docs/compliance/tn-2026-legal-register.md');
    expect(xmlRes.text).not.toContain('<CertificatRetenueSource');
  });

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
