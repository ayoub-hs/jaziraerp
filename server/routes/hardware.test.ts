import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import child_process from 'child_process';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import {
  buildReceiptEscPosBuffer,
  findSerialPort,
  kickSerialDrawer,
  checkPrinterStatus,
  checkScannerStatus,
  printHardwareReceipt
} from './hardware.js';

describe('Hardware Router & USB Serial Cash Drawer (HTTP Routes)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('rejects unauthenticated hardware writes', async () => {
    const drawer = await unauthenticatedRequest(app)
      .post('/api/hardware/drawer/kick')
      .send({ port: '/dev/ttyUSB0' });
    expect(drawer.status).toBe(401);
    expect(drawer.body.code).toBe('AUTH_REQUIRED');

    const print = await unauthenticatedRequest(app)
      .post('/api/hardware/printer/print')
      .send({ sale_id: 'missing' });
    expect(print.status).toBe(401);
    expect(print.body.code).toBe('AUTH_REQUIRED');
  });

  it('GET /api/hardware/scanner/status returns barcode scanner status', async () => {
    const res = await request(app).get('/api/hardware/scanner/status');
    expect(res.status).toBe(200);
    expect(typeof res.body.connected).toBe('boolean');
    expect('device_name' in res.body).toBe(true);
    expect('type' in res.body).toBe(true);
  });

  it('GET /api/hardware/drawer/status returns detected serial port status', async () => {
    const res = await request(app).get('/api/hardware/drawer/status');
    expect(res.status).toBe(200);
    expect(typeof res.body.detected).toBe('boolean');
    expect('port' in res.body).toBe(true);
    expect('device_name' in res.body).toBe(true);
  });

  it('POST /api/hardware/drawer/kick safely fails with 500 when port is nonexistent', async () => {
    const previous = process.env.HARDWARE_DISABLED;
    delete process.env.HARDWARE_DISABLED;
    try {
      const res = await request(app)
        .post('/api/hardware/drawer/kick')
        .send({ port: '/dev/ttyUSB99' });

      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('introuvable');
    } finally {
      if (previous === undefined) delete process.env.HARDWARE_DISABLED;
      else process.env.HARDWARE_DISABLED = previous;
    }
  });

  it('returns a soft disabled result instead of 500 when the drawer is intentionally disabled', async () => {
    const previous = process.env.HARDWARE_DISABLED;
    process.env.HARDWARE_DISABLED = '1';
    try {
      const res = await request(app)
        .post('/api/hardware/drawer/kick')
        .send({});
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: false, disabled: true });
    } finally {
      if (previous === undefined) delete process.env.HARDWARE_DISABLED;
      else process.env.HARDWARE_DISABLED = previous;
    }
  });

  it('POST /api/hardware/drawer/kick ignores non-serial paths and does not overwrite arbitrary files', async () => {
    // If an attacker supplies an arbitrary file path, it must be ignored rather than truncated/opened
    const res = await request(app)
      .post('/api/hardware/drawer/kick')
      .send({ port: '/etc/passwd' });

    // It falls back to default serial device rather than targeting /etc/passwd
    expect(res.body.port).not.toBe('/etc/passwd');
  });

  it('GET /api/hardware/printer/status returns printer hardware status', async () => {
    const res = await request(app).get('/api/hardware/printer/status');
    expect(res.status).toBe(200);
    expect(typeof res.body.connected).toBe('boolean');
    expect(res.body.vendor_id).toBe('0x0483');
    expect(res.body.product_id).toBe('0x5840');
  });

  it('POST /api/hardware/printer/print with sample sale exercises printer route', async () => {
    const sampleSale = {
      receipt_number: 'REC-TEST-99',
      date: new Date().toISOString(),
      customer_name: 'Test Client',
      items: [
        { description: 'Savon Liquide 5L', quantity: 2, unit_price: 12000, total_line: 24000 }
      ],
      subtotal_ht: 20168,
      tva_amount: 3832,
      total_ttc: 24000,
      cash_paid: 30000
    };

    const res = await request(app)
      .post('/api/hardware/printer/print')
      .send({ sale: sampleSale });

    // With HARDWARE_DISABLED=1, printer is simulated as not found (503) without touching device
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toContain('Imprimante introuvable');
  });

  it('does not touch hardware (openSync, writeSync, spawnSync) when HARDWARE_DISABLED=1', async () => {
    const fsOpenSpy = vi.spyOn(fs, 'openSync');
    const fsWriteSpy = vi.spyOn(fs, 'writeSync');
    const spawnSyncSpy = vi.spyOn(child_process, 'spawnSync');

    try {
      // 1. Drawer detection & kick operations
      findSerialPort();
      kickSerialDrawer();
      kickSerialDrawer('/dev/ttyUSB0');
      kickSerialDrawer('/etc/passwd');
      await request(app).get('/api/hardware/drawer/status');
      await request(app).post('/api/hardware/drawer/kick').send({ port: '/dev/ttyUSB0' });
      await request(app).post('/api/hardware/drawer/kick').send({ port: '/etc/passwd' });

      // 2. Printer detection & print operations
      checkPrinterStatus();
      printHardwareReceipt(Buffer.from([0x1b, 0x40]));
      await request(app).get('/api/hardware/printer/status');
      const rawPrint = await request(app).post('/api/hardware/printer/print').send({ rawBytes: [0x1b, 0x40] });
      expect(rawPrint.status).toBe(400);

      const hardwareRegex = /^\/dev\/(tty|usb|lp)/;

      // Assert fs.openSync is never called with hardware paths
      for (const call of fsOpenSpy.mock.calls) {
        const pathArg = String(call[0]);
        expect(pathArg).not.toMatch(hardwareRegex);
      }

      // Assert fs.writeSync is never called
      expect(fsWriteSpy).not.toHaveBeenCalled();

      // Assert spawnSync is never called with usb_printer.py or hardware paths
      for (const call of spawnSyncSpy.mock.calls) {
        const cmd = String(call[0]);
        const args = Array.isArray(call[1]) ? call[1].map(String).join(' ') : '';
        const fullCall = `${cmd} ${args}`;
        expect(fullCall).not.toContain('usb_printer.py');
        expect(fullCall).not.toMatch(hardwareRegex);
      }
    } finally {
      fsOpenSpy.mockRestore();
      fsWriteSpy.mockRestore();
      spawnSyncSpy.mockRestore();
    }
  });

  it('POST /api/hardware/printer/print returns 404 for unknown sale_id', async () => {
    const res = await request(app)
      .post('/api/hardware/printer/print')
      .send({ sale_id: 'non-existent-uuid' });

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toContain('Vente introuvable');
  });

  it('builds valid ESC/POS byte buffer for thermal receipt', () => {
    const sampleSale = {
      receipt_number: 'REC-TEST-99',
      date: new Date().toISOString(),
      customer_name: 'Test Client',
      items: [
        { description: 'Savon Liquide 5L', quantity: 2, unit_price: 12000, total_line: 24000 }
      ],
      subtotal_ht: 20168,
      tva_amount: 3832,
      total_ttc: 24000,
      cash_paid: 30000
    };
    const buffer = buildReceiptEscPosBuffer(sampleSale);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(50);
    // Begins with ESC @ (0x1B 0x40)
    expect(buffer[0]).toBe(0x1b);
    expect(buffer[1]).toBe(0x40);
  });

it('T13: server ticket prints each non-zero tender once, plus change and remaining due', () => {
    const cardSale = {
      receipt_number: 'REC-T13-CARD',
      date: new Date().toISOString(),
      customer_name: 'Client',
      items: [{ description: 'Article', quantity: 1, unit_price: 10, line_total: 10 }],
      subtotal_ht: 8.403,
      tva_amount: 1.597,
      total_ttc: 10,
      card_paid: 10
    };
    const cardText = buildReceiptEscPosBuffer(cardSale).toString('latin1');
    expect(cardText).toContain('Carte:');
    expect(cardText).not.toContain('Especes:');
    expect(cardText).not.toContain('Portefeuille:');

    const cashSale = {
      ...cardSale,
      receipt_number: 'REC-T13-CASH',
      card_paid: 0,
      cash_paid: 10,
      change_given: 5
    };
    const cashText = buildReceiptEscPosBuffer(cashSale).toString('latin1');
    expect(cashText).toContain('Especes:');
    expect(cashText).toContain('Recu:');
    expect(cashText).toContain('Rendu:');
    expect(cashText).not.toContain('Carte:');

    const creditSale = {
      ...cardSale,
      receipt_number: 'REC-T13-CREDIT',
      card_paid: 0,
      credit_amount: 10
    };
    const creditText = buildReceiptEscPosBuffer(creditSale).toString('latin1');
    expect(creditText).toContain('Bon de Credit:');
    expect(creditText).toContain('Reste du:');
  });

  it('prints each VAT rate from the frozen breakdown instead of a hard-coded 19%', () => {
    const sale = {
      receipt_number: 'REC-TAX-1',
      date: new Date().toISOString(),
      customer_name: 'Client Mixte',
      items: [{ catalog_product_name: 'Article', quantity: 1, unit_price: 2.260, line_total: 2.260 }],
      subtotal_ht: 2.000,
      tva_rate: 0,
      tva_amount: 0.260,
      tax_breakdown: [
        { kind: 'VAT', rate: 7, amount: 0.070 },
        { kind: 'VAT', rate: 19, amount: 0.190 }
      ],
      total_ttc: 2.260,
      cash_paid: 2.260
    };

    const text = buildReceiptEscPosBuffer(sale).toString('latin1');
    expect(text).toContain('TVA (7%):');
    expect(text).toContain('TVA (19%):');
  });

it('T11: emits only ASCII bytes and aligned columns for accented French text', () => {
    const sale = {
      receipt_number: 'REC-T11-1',
      date: new Date().toISOString(),
      customer_name: 'Élodie Œuvre',
      items: [{ description: 'Épice œuf — spécialité', quantity: 1, unit_price: 10, line_total: 10 }],
      subtotal_ht: 8.403,
      tva_amount: 1.597,
      total_ttc: 10,
      cash_paid: 10
    };
    const buffer = buildReceiptEscPosBuffer(sale, 'Épicerie du Centre');
    // All bytes are ASCII except the ESC p drawer-kick pulse byte 0xFA.
    expect([...buffer].every(byte => byte < 128 || byte === 0xfa)).toBe(true);
    const text = buffer.toString('latin1');
    expect(text).toContain('Epicerie du Centre');
    expect(text).toContain('Epice oeuf - specialite');
    const rawTotal = text.split('\n').find(line => line.includes('TOTAL TTC:'));
    expect(rawTotal).toBeTruthy();
    const totalLine = rawTotal!.slice(rawTotal!.indexOf('TOTAL TTC:'));
    // Default test-DB printer width is 58mm → 32 columns (settings default).
    expect(totalLine.length).toBe(32);
  });

  it('builds ESC/POS buffer with line discount and global discount', () => {
    const discountedSale = {
      receipt_number: 'REC-TEST-DISC',
      date: new Date().toISOString(),
      customer_name: 'Client Remise',
      items: [
        {
          catalog_product_name: 'Bidon Vaisselle 10L',
          quantity: 2,
          unit_price: 15.000,
          discount_amount: 2.000,
          line_total: 28.000
        }
      ],
      subtotal_ht: 21.008,
      tva_amount: 3.992,
      total_discount: 3.000,
      total_ttc: 25.000,
      cash_paid: 30.000,
      change_given: 5.000
    };
    const buffer = buildReceiptEscPosBuffer(discountedSale);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    const text = buffer.toString('utf-8');
    expect(text).not.toContain('*** AL JAZIRA SHSP ***');
    expect(text).toContain('Bidon Vaisselle 10L');
    expect(text).toContain('30.000 DT');
    expect(text).toContain('Remise:');
    expect(text).toContain('-2.000 DT');
    expect(text).toContain('Remise globale:');
    expect(text).toContain('-3.000 DT');
    expect(text).toContain('TOTAL TTC:');
    expect(text).toContain('25.000 DT');
    expect(text).toContain('Rendu:');
    expect(text).toContain('5.000 DT');
  });

  it('reprint shows received cash (applied + change) and change for over-tendered cash sales', () => {
    const sale = {
      receipt_number: 'REC-TENDER-01',
      date: new Date().toISOString(),
      customer_name: 'Client Passager',
      items: [
        {
          catalog_product_name: 'Floor Cleaner 1L',
          quantity: 10,
          unit_price: 3.000,
          line_total: 30.000
        }
      ],
      subtotal_ht: 25.210,
      tva_amount: 4.790,
      total_ttc: 30.000,
      cash_paid: 30.000,
      change_given: 20.000
    };
    const buffer = buildReceiptEscPosBuffer(sale);
    const text = buffer.toString('utf-8');
    expect(text).toContain('Recu:');
    expect(text).toContain('50.000 DT');
    expect(text).toContain('Rendu:');
    expect(text).toContain('20.000 DT');
  });

  it('immediate print payload and DB reprint render identical received/change', () => {
    // Shape CheckoutModal.handlePrint58mm sends inline (applied cash + changeDue) ...
    const immediatePayload = {
      receipt_number: 'REC-TENDER-01',
      date: new Date().toISOString(),
      customer_name: 'Client Passager',
      items: [{ catalog_product_name: 'Floor Cleaner 1L', quantity: 10, unit_price: 3.0, line_total: 30.0 }],
      subtotal_ht: 25.21,
      tva_amount: 4.79,
      total_ttc: 30.0,
      cash_paid: 30.0, // applied, NOT the 50.000 tendered
      change_given: 20.0
    };
    // ... vs shape the reprint path loads from the sales row.
    const dbReprintRow = { ...immediatePayload };

    for (const shape of [immediatePayload, dbReprintRow]) {
      const text = buildReceiptEscPosBuffer(shape).toString('utf-8');
      expect(text).toContain('50.000 DT');
      expect(text).toContain('20.000 DT');
      expect(text).not.toContain('70.000 DT');
    }
  });

  it('c) server text receipt builder: blank values omit lines, filled values appear', () => {
    const db = getDb();
    const sale = {
      receipt_number: 'REC-BLANK-TEST',
      date: '2026-10-04T12:00:00Z',
      customer_name: 'Client C',
      items: [
        { name: 'Article C', quantity: 1, unit_price: 10.000, line_total: 10.000 }
      ],
      total_ttc: 10.000,
      cash_paid: 10.000
    };

    // 1. With blank settings in DB (explicitly clear the fixture MF)
    db.prepare("UPDATE settings SET value = '' WHERE key = 'tax_id'").run();
    const blankBuffer = buildReceiptEscPosBuffer(sale, undefined, db);
    const blankText = blankBuffer.toString('utf-8');
    expect(blankText).toContain('Mon Entreprise');
    expect(blankText).not.toContain('Route de Gabes');
    expect(blankText).not.toContain('Tel:');
    expect(blankText).not.toContain('MF:');

    // 2. With filled settings in DB
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_subtitle', 'Gros et Detail')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_address', 'Rue Principale, Djerba')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_phone', '+216 75 999 888')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('tax_id', '9988776/M/A/000')").run();

    const filledBuffer = buildReceiptEscPosBuffer(sale, undefined, db);
    const filledText = filledBuffer.toString('utf-8');
    expect(filledText).toContain('Gros et Detail');
    expect(filledText).toContain('Rue Principale, Djerba');
    expect(filledText).toContain('Tel: +216 75 999 888');
    expect(filledText).toContain('MF: 9988776/M/A/000');
  });
});
