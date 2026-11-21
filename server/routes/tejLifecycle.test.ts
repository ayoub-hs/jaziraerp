import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function validateAgainstTejXsd(xml: string): void {
  const tmpFile = path.join(os.tmpdir(), `tej-lifecycle-${Date.now()}.xml`);
  const tmpXsdDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tej-xsd-'));
  const sourceXsdDir = path.join(__dirname, '../../docs/compliance/tej-2026-09');
  for (const file of [
    'TEJDeclarationRS_v1.0.xsd',
    'TEJISOPaysDevises.xsd',
    'TEJRSCodesOperations_v1.0.xsd'
  ]) {
    fs.copyFileSync(path.join(sourceXsdDir, file), path.join(tmpXsdDir, file));
  }
  const paysPath = path.join(tmpXsdDir, 'TEJISOPaysDevises.xsd');
  const pays = fs
    .readFileSync(paysPath, 'utf8')
    .replace(/(<\/xs:enumeration>)\s*(<\/xs:enumeration>)/, '$1');
  fs.writeFileSync(paysPath, pays, 'utf8');
  const xsd = path.join(tmpXsdDir, 'TEJDeclarationRS_v1.0.xsd');
  fs.writeFileSync(tmpFile, xml, 'utf8');
  try {
    execFileSync('/usr/bin/xmllint', ['--noout', '--schema', xsd, tmpFile], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmpFile);
    fs.rmSync(tmpXsdDir, { recursive: true, force: true });
  }
}

function configureTejShop(): void {
  const db = getDb();
  const set = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  set.run('tax_id', '1234567A');
  set.run('taxpayer_category', 'PM');
  set.run('shop_name', 'Société TEJ Cycle');
  set.run('shop_address', 'Tunis');
}

async function createIssuedCertificate(overrides: Record<string, unknown> = {}) {
  const today = businessDateISO();
  const res = await request(app).post('/api/withholding').send({
    direction: 'ISSUED',
    party_type: 'SUPPLIER',
    party_name: 'Fournisseur Cycle',
    party_tax_id: '7654321B',
    party_address: 'Sfax',
    party_email: 'compta@cycle.tn',
    beneficiary_phone: '+216 74 111 222',
    beneficiary_id_type: 'MF',
    beneficiary_category: 'PM',
    beneficiary_resident: 1,
    operation_date: today,
    gross_amount: 1000,
    rate_percent: 1.5,
    ht_amount: 1000,
    vat_amount: 0,
    ttc_amount: 1000,
    tej_operation_code: 'RS7_000001',
    fiscal_year: today.slice(0, 4),
    tej_taxes: [{ code: 'FODEC', taux: 1, amount: 10 }],
    ...overrides
  });
  expect(res.status).toBe(201);
  return res.body;
}

function currentPeriod(): { year: number; month: number } {
  const today = businessDateISO();
  return { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
}

async function generate(): Promise<any> {
  const { year, month } = currentPeriod();
  const res = await request(app)
    .post('/api/withholding/declarations')
    .send({ year, month });
  return res;
}

async function setDeclarationStatus(id: string, status: string, extra: Record<string, unknown> = {}) {
  return request(app)
    .post(`/api/withholding/declarations/${id}/status`)
    .send({ status, ...extra });
}

function certificateRow(id: string): any {
  return getDb().prepare('SELECT * FROM withholding_certificates WHERE id = ?').get(id);
}

describe('TEJ declaration lifecycle', () => {
  beforeEach(() => {
    resetTestDb();
    configureTejShop();
  });

  it('generates an initial file with taxes, then files and accepts it', async () => {
    const certificate = await createIssuedCertificate();
    expect(certificate.tej_action).toBe('ADD');

    const generated = await generate();
    expect(generated.status).toBe(201);
    expect(generated.body).toMatchObject({
      acte_depot: 0,
      status: 'GENERATED',
      add_count: 1,
      modify_count: 0,
      cancel_count: 0
    });
    expect(generated.body.file_hash).toMatch(/^[a-f0-9]{64}$/);

    const xml = await request(app).get(`/api/withholding/declarations/${generated.body.id}/xml`);
    expect(xml.status).toBe(200);
    expect(xml.text.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')).toBe(true);
    expect(xml.headers['x-tej-file-hash']).toBe(generated.body.file_hash);
    expect(xml.headers['content-disposition']).toMatch(
      /filename="1234567A-\d{4}-\d{2}-0\.xml"/
    );
    expect(xml.text).toContain('<AjouterCertificats>');
    expect(xml.text).toContain('<TaxeAdditionnelle Taux="1" Code="FODEC">10.000</TaxeAdditionnelle>');
    expect(xml.text).not.toContain('<ModifierCertificats>');
    expect(xml.text).not.toContain('<AnnulerCertificats>');

    const filed = await setDeclarationStatus(generated.body.id, 'FILED', {
      portal_reference: 'TEJ-2026-0001'
    });
    expect(filed.status).toBe(200);
    expect(filed.body).toMatchObject({
      status: 'FILED',
      portal_reference: 'TEJ-2026-0001'
    });
    expect(certificateRow(certificate.id)).toMatchObject({
      tej_status: 'FILED',
      tej_action: null
    });

    const accepted = await setDeclarationStatus(generated.body.id, 'ACCEPTED', {
      portal_reference: 'TEJ-2026-0001'
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe('ACCEPTED');
    expect(certificateRow(certificate.id).tej_status).toBe('ACCEPTED');
    expect(certificateRow(certificate.id).tej_accepted_at).toBeTruthy();
  });

  it('queues a rectificative modification after a certificate is accepted', async () => {
    const certificate = await createIssuedCertificate();
    const initial = await generate();
    await setDeclarationStatus(initial.body.id, 'FILED');
    await setDeclarationStatus(initial.body.id, 'ACCEPTED');

    const update = await request(app)
      .put(`/api/withholding/${certificate.id}`)
      .send({ ht_amount: 900, vat_amount: 0, ttc_amount: 900, notes: 'Correction TEJ' });
    expect(update.status).toBe(200);
    expect(update.body).toMatchObject({ tej_action: 'MODIFY', tej_status: 'DRAFT' });

    const rectificative = await generate();
    expect(rectificative.status).toBe(201);
    expect(rectificative.body).toMatchObject({
      acte_depot: 1,
      add_count: 0,
      modify_count: 1,
      cancel_count: 0
    });

    const xml = await request(app).get(`/api/withholding/declarations/${rectificative.body.id}/xml`);
    expect(xml.text).toContain('<ModifierCertificats>');
    expect(xml.text).not.toContain('<AjouterCertificats>');
    expect(xml.text).toContain('<MontantHT>900000</MontantHT>');

    await setDeclarationStatus(rectificative.body.id, 'FILED');
    const accepted = await setDeclarationStatus(rectificative.body.id, 'ACCEPTED');
    expect(accepted.status).toBe(200);
    expect(certificateRow(certificate.id)).toMatchObject({
      tej_status: 'ACCEPTED',
      tej_action: null
    });
    expect(certificateRow(certificate.id).ht_amount).toBe(900);
  });

  it('queues a cancellation even after a filed certificate was edited', async () => {
    const certificate = await createIssuedCertificate();
    const initial = await generate();
    await setDeclarationStatus(initial.body.id, 'FILED');
    await setDeclarationStatus(initial.body.id, 'ACCEPTED');

    const edited = await request(app)
      .put(`/api/withholding/${certificate.id}`)
      .send({ ht_amount: 950, vat_amount: 0, ttc_amount: 950 });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ tej_action: 'MODIFY', tej_status: 'DRAFT' });

    const cancelled = await request(app)
      .put(`/api/withholding/${certificate.id}`)
      .send({ status: 'CANCELLED', notes: 'Annulation après correction' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', tej_action: 'CANCEL' });

    const rectificative = await generate();
    expect(rectificative.status).toBe(201);
    expect(rectificative.body).toMatchObject({
      acte_depot: 1,
      add_count: 0,
      modify_count: 0,
      cancel_count: 1
    });
  });

  it('queues AnnulerCertificats after a filed certificate is cancelled', async () => {
    const certificate = await createIssuedCertificate();
    const initial = await generate();
    await setDeclarationStatus(initial.body.id, 'FILED');
    await setDeclarationStatus(initial.body.id, 'ACCEPTED');

    const cancelled = await request(app)
      .put(`/api/withholding/${certificate.id}`)
      .send({ status: 'CANCELLED' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', tej_action: 'CANCEL' });

    const rectificative = await generate();
    expect(rectificative.body).toMatchObject({
      acte_depot: 1,
      add_count: 0,
      modify_count: 0,
      cancel_count: 1
    });

    const xml = await request(app).get(`/api/withholding/declarations/${rectificative.body.id}/xml`);
    expect(xml.text).toContain('<AnnulerCertificats>');
    expect(xml.text).toContain(`<Ref_certif_chez_declarant>${certificate.certificate_number}</Ref_certif_chez_declarant>`);
    expect(xml.text).not.toContain('<ListeOperations>');
    expect(xml.text).not.toContain('<AjouterCertificats>');
    expect(xml.text).not.toContain('<ModifierCertificats>');

    await setDeclarationStatus(rectificative.body.id, 'FILED');
    await setDeclarationStatus(rectificative.body.id, 'ACCEPTED');
    expect(certificateRow(certificate.id)).toMatchObject({
      status: 'CANCELLED',
      tej_status: 'ACCEPTED',
      tej_action: null
    });
  });

  it('supersedes an unfiled draft when its certificate is edited', async () => {
    const certificate = await createIssuedCertificate();
    const draft = await generate();
    expect(draft.status).toBe(201);

    const update = await request(app)
      .put(`/api/withholding/${certificate.id}`)
      .send({ ht_amount: 950, vat_amount: 0, ttc_amount: 950 });
    expect(update.status).toBe(200);

    const history = await request(app).get('/api/withholding/declarations?limit=10');
    expect(history.status).toBe(200);
    expect(history.body[0]).toMatchObject({ id: draft.body.id, status: 'SUPERSEDED' });

    const regenerated = await generate();
    expect(regenerated.status).toBe(201);
    expect(regenerated.body).toMatchObject({
      acte_depot: 0,
      status: 'GENERATED',
      add_count: 1
    });
  });

  it('returns a rejected declaration to the modification queue', async () => {
    const certificate = await createIssuedCertificate();
    const generated = await generate();

    const rejected = await setDeclarationStatus(generated.body.id, 'REJECTED', {
      rejection_reason: 'Code opération refusé par TEJ'
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      rejection_reason: 'Code opération refusé par TEJ'
    });
    expect(certificateRow(certificate.id)).toMatchObject({
      tej_status: 'REJECTED',
      tej_action: 'MODIFY'
    });

    const retry = await generate();
    expect(retry.body).toMatchObject({
      acte_depot: 1,
      modify_count: 1
    });
  });

  it('rejects invalid transitions and empty periods', async () => {
    const empty = await generate();
    expect(empty.status).toBe(422);

    const certificate = await createIssuedCertificate();
    const generated = await generate();
    expect(generated.status).toBe(201);

    const skipFiled = await setDeclarationStatus(generated.body.id, 'ACCEPTED');
    expect(skipFiled.status).toBe(409);

    const invalidStatus = await setDeclarationStatus(generated.body.id, 'DRAFT');
    expect(invalidStatus.status).toBe(409);

    await setDeclarationStatus(generated.body.id, 'FILED');
    const missingReason = await setDeclarationStatus(generated.body.id, 'REJECTED');
    expect(missingReason.status).toBe(400);

    const cert = certificateRow(certificate.id);
    expect(cert.tej_status).toBe('FILED');
  });

  it.skipIf(!fs.existsSync('/usr/bin/xmllint'))(
    'validates a combined add/modify/cancel file against the pinned XSD',
    async () => {
      const added = await createIssuedCertificate({ party_name: 'Fournisseur Ajout' });
      const modified = await createIssuedCertificate({ party_name: 'Fournisseur Modif' });
      const cancelled = await createIssuedCertificate({ party_name: 'Fournisseur Annule' });

      const db = getDb();
      db.prepare("UPDATE withholding_certificates SET tej_action = 'MODIFY', tej_status = 'DRAFT' WHERE id = ?")
        .run(modified.id);
      db.prepare("UPDATE withholding_certificates SET tej_action = 'CANCEL', tej_status = 'DRAFT', status = 'CANCELLED' WHERE id = ?")
        .run(cancelled.id);

      const generated = await generate();
      expect(generated.status).toBe(201);
      expect(generated.body).toMatchObject({ add_count: 1, modify_count: 1, cancel_count: 1 });

      const xml = await request(app).get(`/api/withholding/declarations/${generated.body.id}/xml`);
      expect(xml.status).toBe(200);
      expect(xml.text.indexOf('<AjouterCertificats>')).toBeLessThan(xml.text.indexOf('<ModifierCertificats>'));
      expect(xml.text.indexOf('<ModifierCertificats>')).toBeLessThan(xml.text.indexOf('<AnnulerCertificats>'));
      expect(xml.text).toContain(added.certificate_number);
      expect(xml.text).toContain(modified.certificate_number);
      expect(xml.text).toContain(cancelled.certificate_number);

      validateAgainstTejXsd(xml.text);
    }
  );

  it('keeps the legacy export endpoint working with declaration headers', async () => {
    await createIssuedCertificate();
    const { year, month } = currentPeriod();
    const exported = await request(app).post(
      `/api/withholding/export/tej-xml?year=${year}&month=${month}`
    );
    expect(exported.status).toBe(200);
    expect(exported.headers['content-type']).toContain('application/xml');
    expect(exported.headers['x-tej-declaration-id']).toBeTruthy();
    expect(exported.headers['x-tej-file-hash']).toMatch(/^[a-f0-9]{64}$/);
    expect(exported.text).toContain('<AjouterCertificats>');
  });
});
