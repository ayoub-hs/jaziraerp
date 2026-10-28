import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { getDb } from '../db/index.js';
import { commercialPaperRouter } from './commercialPaper.js';

describe('Commercial Paper (Chèques & Traites) API', () => {
  let app: express.Express;

  beforeEach(() => {
    process.env.DATABASE_PATH = ':memory:';
    const db = getDb(':memory:');
    app = express();
    app.use(express.json());
    app.use('/api/commercial-paper', commercialPaperRouter);
  });

  it('registers a customer bank check with auto-converted French words', async () => {
    const res = await request(app)
      .post('/api/commercial-paper')
      .send({
        paper_number: 'CHQ-849302',
        type: 'CHEQUE',
        direction: 'RECEIVED',
        bank_name: 'BIAT',
        amount: 850.500,
        drawer_name: 'Imprimerie Moderne',
        payee_name: 'Société Al Jazira SHSP'
      });

    expect(res.status).toBe(201);
    expect(res.body.paper_number).toBe('CHQ-849302');
    expect(res.body.type).toBe('CHEQUE');
    expect(res.body.status).toBe('EN_PORTEFEUILLE');
    expect(res.body.amount).toBe(850.5);
    expect(res.body.amount_words).toContain('Huit cent cinquante dinars et cinq cents millimes');
  });

  it('registers a bank draft (traite) with required due date', async () => {
    const res = await request(app)
      .post('/api/commercial-paper')
      .send({
        paper_number: 'TRT-0012',
        type: 'TRAITE',
        direction: 'RECEIVED',
        bank_name: 'Attijari Bank',
        amount: 2400.000,
        drawer_name: 'Librairie Centrale',
        payee_name: 'Société Al Jazira SHSP',
        due_date: '2026-06-30'
      });

    expect(res.status).toBe(201);
    expect(res.body.type).toBe('TRAITE');
    expect(res.body.due_date).toBe('2026-06-30');
  });

  it('transitions lifecycle to DEPOSE and then ENCAISSE', async () => {
    const createRes = await request(app)
      .post('/api/commercial-paper')
      .send({
        paper_number: 'CHQ-777',
        type: 'CHEQUE',
        bank_name: 'BNA',
        amount: 500,
        drawer_name: 'Client Alpha',
        payee_name: 'Société Al Jazira SHSP'
      });

    const paperId = createRes.body.id;

    // Transition to DEPOSE (remis à l'encaissement)
    const deposeRes = await request(app)
      .put(`/api/commercial-paper/${paperId}/status`)
      .send({
        status: 'DEPOSE',
        deposit_bank: 'BIAT Agence Sfax 7 Novembre'
      });

    expect(deposeRes.status).toBe(200);
    expect(deposeRes.body.status).toBe('DEPOSE');
    expect(deposeRes.body.deposit_bank).toBe('BIAT Agence Sfax 7 Novembre');

    // Transition to ENCAISSE
    const encaisseRes = await request(app)
      .put(`/api/commercial-paper/${paperId}/status`)
      .send({
        status: 'ENCAISSE'
      });

    expect(encaisseRes.status).toBe(200);
    expect(encaisseRes.body.status).toBe('ENCAISSE');
  });

  it('returns printable check coordinates with custom calibration offsets', async () => {
    const createRes = await request(app)
      .post('/api/commercial-paper')
      .send({
        paper_number: 'CHQ-999',
        type: 'CHEQUE',
        bank_name: 'STB',
        amount: 1450.000,
        drawer_name: 'Ayoub',
        payee_name: 'Fournisseur Papier'
      });

    const paperId = createRes.body.id;
    const layoutRes = await request(app).get(`/api/commercial-paper/${paperId}/print-layout`);

    expect(layoutRes.status).toBe(200);
    expect(layoutRes.body.dimensions_mm.width).toBe(175);
    expect(layoutRes.body.dimensions_mm.height).toBe(80);
    expect(layoutRes.body.fields.amount_numeric.text).toBe('# 1450.000 #');
    expect(layoutRes.body.fields.payee.text).toBe('Fournisseur Papier');
    expect(layoutRes.body.fields.amount_words.text).toContain('Mille quatre cent cinquante');
  });
});
