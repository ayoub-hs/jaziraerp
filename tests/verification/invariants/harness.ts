import os from 'os';
import path from 'path';
import { round3 } from '../../oracle/money.js';
import { businessDateISO } from '../../../server/utils/businessDate.js';

if (!process.env.DATABASE_PATH || !process.env.DATABASE_PATH.startsWith(os.tmpdir())) {
  process.env.DATABASE_PATH = path.join(os.tmpdir(), `erp-invariants-v2-${process.pid}.sqlite`);
}
process.env.NODE_ENV = 'test';

const { resetTestDb, app, request, getDb } = await import('../../testApp.js');
const { seedSku } = await import('../../fixtures/catalogV2.js');
const { recordStockMove } = await import('../../../server/services/stockLedgerService.js');

export class PRNG {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  nextInt(min: number, max: number): number {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }
  pick<T>(items: T[]): T {
    return items[this.nextInt(0, items.length - 1)];
  }
  chance(probability: number): boolean {
    return this.next() < probability;
  }
}

export interface InvariantFailure {
  invariant: string;
  step: number;
  operation: string;
  details: string;
  seed: number;
  request?: unknown;
}

const SEEDED_NOW = '2026-01-01T00:00:00.000Z';

function m(value: unknown): number {
  return Math.round((Number(value) + Number.EPSILON) * 1000);
}

function money(millimes: number): number {
  return millimes / 1000;
}

function parseJson(value: unknown): any[] {
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Seeds the 13%/0% sale profiles and the purchase VAT+timbre profile. */
function seedProfiles(db: any) {
  const now = SEEDED_NOW;
  const insertComponent = db.prepare(`
    INSERT INTO tax_components (
      id, code, label, kind, calc_type, rate, fixed_amount, base,
      price_includes, in_vat_base, recoverable, applies_to,
      legal_reference, verification_status, active, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'test', 'DRAFT', 1, NULL, ?, ?)
  `);
  insertComponent.run(
    'tva-13', 'TVA_13', 'TVA 13% (test)', 'VAT', 'PERCENT', 13, null, 'LINE_GROSS',
    1, 1, 'SALE', now, now
  );
  insertComponent.run(
    'tva-p19', 'TVA_P19', 'TVA achat 19% (test)', 'VAT', 'PERCENT', 19, null, 'LINE_NET',
    0, 1, 'PURCHASE', now, now
  );
  insertComponent.run(
    'timbre-p', 'TIMBRE_P', 'Timbre achat (test)', 'TIMBRE', 'FIXED', null, 1, 'DOCUMENT_NET',
    0, 0, 'PURCHASE', now, now
  );

  const insertProfile = db.prepare(`
    INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, NULL, ?, ?)
  `);
  insertProfile.run('profile-13', 'SALE_13_TEST', 'Ventes 13% (test)', 'SALE', now, now);
  insertProfile.run('profile-0', 'SALE_0_TEST', 'Ventes 0% (test)', 'SALE', now, now);
  insertProfile.run('profile-purchase', 'PURCHASE_STD_TEST', 'Achats TVA+timbre (test)', 'PURCHASE', now, now);

  const link = db.prepare(
    'INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES (?, ?, ?)'
  );
  link.run('profile-13', 'tva-13', 10);
  link.run('profile-purchase', 'tva-p19', 10);
  link.run('profile-purchase', 'timbre-p', 20);

  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('default_purchase_tax_profile_id', 'profile-purchase')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run();
}

export function seedWorld(db: any) {
  seedProfiles(db);

  const customer = db.prepare(`
    INSERT INTO customers (id, name, type, reseller_discount_percent, wallet_balance, credit_limit, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  customer.run('cust-retail', 'Client détail', 'RETAIL', 0, 1000, null, SEEDED_NOW, SEEDED_NOW);
  customer.run('cust-reseller', 'Client revendeur', 'RESELLER', 10, 1000, 50000, SEEDED_NOW, SEEDED_NOW);
  const walletSeed = db.prepare(`
    INSERT INTO customer_wallet_transactions
      (id, customer_id, date, type, amount, payment_method, channel, notes, created_at)
    VALUES (?, ?, ?, 'TOP_UP', 1000, 'CASH', 'BACKOFFICE', 'Solde initial invariant', ?)
  `);
  walletSeed.run('seed-wallet-retail', 'cust-retail', SEEDED_NOW, SEEDED_NOW);
  walletSeed.run('seed-wallet-reseller', 'cust-reseller', SEEDED_NOW, SEEDED_NOW);

  db.prepare(`
    INSERT INTO suppliers (
      id, name, phone, address, matricule_fiscal, email, credit_balance,
      default_purchase_tax_profile_id, beneficiary_category, beneficiary_id_type,
      beneficiary_activity, beneficiary_phone, default_tej_operation_code, created_at, updated_at
    ) VALUES ('sup-harness', 'Fournisseur Test', '+21670000000', 'Tunis', '1168830PAM000',
      'sup@example.test', 0, 'profile-purchase', 'PM', 'MF', 'Commerce', '+21670000000',
      'RS7_000002', ?, ?)
  `).run(SEEDED_NOW, SEEDED_NOW);

  db.prepare(`
    INSERT INTO container_types (id, name, capacity_liters, stock_quantity, created_at)
    VALUES ('ct-5l', 'Bidon 5L', 5, 1000, ?)
  `).run(SEEDED_NOW);

  seedSku(db, {
    skuId: 'sku-a',
    productName: 'Produit A',
    retailPrice: 10,
    wholesalePrice: 8,
    stockQty: 500,
    stockCost: 4,
    purchaseTaxProfileId: 'profile-purchase'
  });
  seedSku(db, {
    skuId: 'sku-b',
    productName: 'Produit B',
    retailPrice: 20,
    wholesalePrice: 16,
    stockQty: 500,
    stockCost: 7,
    taxProfileId: 'profile-13',
    purchaseTaxProfileId: 'profile-purchase'
  });
  seedSku(db, {
    skuId: 'sku-zero',
    productName: 'Produit exonéré',
    retailPrice: 3,
    wholesalePrice: 2.5,
    stockQty: 100,
    stockCost: 1,
    taxProfileId: 'profile-0'
  });
  seedSku(db, {
    skuId: 'sku-pack',
    productName: 'Produit pack',
    retailPrice: 2.5,
    wholesalePrice: 2,
    stockQty: 400,
    stockCost: 1.5,
    uoms: [{ uom: 'carton', factorToBase: 12 }],
    barcodes: [{ barcode: 'PACK12', uom: 'carton' }]
  });
  seedSku(db, {
    skuId: 'sku-service',
    productName: 'Service livraison',
    retailPrice: 5,
    stockQty: 0,
    stockCost: 0,
    itemType: 'SERVICE'
  });
  seedSku(db, {
    skuId: 'sku-block',
    productName: 'Produit bloqué',
    retailPrice: 4,
    stockQty: 2,
    stockCost: 1,
    stockPolicy: 'BLOCK'
  });
  seedSku(db, {
    skuId: 'raw-1',
    productName: 'Matière 1',
    retailPrice: 0,
    stockQty: 500,
    stockCost: 2,
    isSellable: false,
    stockRole: 'RAW_MATERIAL',
    purchaseTaxProfileId: 'profile-purchase'
  });
  seedSku(db, {
    skuId: 'raw-2',
    productName: 'Matière 2',
    retailPrice: 0,
    stockQty: 500,
    stockCost: 3,
    isSellable: false,
    stockRole: 'RAW_MATERIAL',
    purchaseTaxProfileId: 'profile-purchase'
  });
  seedSku(db, {
    skuId: 'output-1',
    productName: 'Produit fini',
    retailPrice: 25,
    wholesalePrice: 20,
    stockQty: 0,
    stockCost: 0,
    stockRole: 'FINISHED'
  });
  seedSku(db, {
    skuId: 'bundle-1',
    productName: 'Pack virtuel',
    retailPrice: 30,
    wholesalePrice: 24,
    stockQty: 0,
    stockCost: 0,
    itemType: 'BUNDLE',
    trackStock: false,
    isSellable: true
  });
  db.prepare("UPDATE products SET bundle_mode = 'VIRTUAL' WHERE id = 'bundle-1'").run();
  db.prepare(`
    INSERT INTO bundle_items (bundle_sku_id, component_sku_id, qty_base) VALUES
      ('bundle-1', 'sku-a', 2), ('bundle-1', 'sku-b', 1)
  `).run();

  // A default lot is created lazily; record two opening moves so the ledger
  // checker has data even before the first operation.
  db.prepare(`
    INSERT INTO stock_locations (id, name, type, parent_id, active, created_at)
    VALUES ('loc-main', 'Magasin', 'STORE', NULL, 1, ?)
    ON CONFLICT(id) DO NOTHING
  `).run(SEEDED_NOW);
}

export async function openSession(): Promise<string> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Guichet invariant',
    opening_cash: 100
  });
  if (res.status !== 201) throw new Error(`register open failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id;
}

interface RunState {
  sessionId: string;
  createdSales: string[];
  purchaseIds: string[];
  adjustmentIds: string[];
  paperIds: string[];
  offlinePayloads: Map<string, { payload: any; responses: any[] }>;
  taxProfileRate: number;
}

export async function runHarness(seed: number, numSteps = 120): Promise<{ failures: InvariantFailure[]; totalSteps: number }> {
  const rng = new PRNG(seed);
  const db = resetTestDb();
  const failures: InvariantFailure[] = [];
  const fail = (
    invariant: string,
    step: number,
    operation: string,
    details: string,
    requestBody?: unknown
  ) => failures.push({ invariant, step, operation, details, seed, request: requestBody });

  seedWorld(db);
  const bom = await request(app).post('/api/production/boms').send({
    output_sku_id: 'output-1',
    output_qty: 1,
    lines: [
      { component_sku_id: 'raw-1', qty_base: 2 },
      { component_sku_id: 'raw-2', qty_base: 1 }
    ]
  });
  if (bom.status !== 201) throw new Error(`BOM setup failed: ${bom.status} ${JSON.stringify(bom.body)}`);

  const state: RunState = {
    sessionId: await openSession(),
    createdSales: [],
    purchaseIds: [],
    adjustmentIds: [],
    paperIds: [],
    offlinePayloads: new Map(),
    taxProfileRate: 19
  };

  const goods = ['sku-a', 'sku-b', 'sku-zero', 'sku-pack'];
  const retailPrice: Record<string, number> = {
    'sku-a': 10,
    'sku-b': 20,
    'sku-zero': 3,
    'sku-pack': 30,
    'sku-service': 5
  };

  const api = async (method: 'get' | 'post' | 'put' | 'delete', url: string, body?: any) => {
    const agent: any = request(app)[method](url);
    return body === undefined ? agent : agent.send(body);
  };

  const computeSaleCash = (lines: Array<{ sku_id: string; quantity: number; unit_price: number }>, discount = 0) =>
    round3(lines.reduce((sum, line) => sum + line.quantity * line.unit_price, 0) - discount);

  const unique = (prefix: string, step: number) => `${prefix}-${seed}-${step}`;

  const operations: Array<{ name: string; weight: number; run: (step: number) => Promise<void> }> = [
    {
      name: 'CASH_SALE',
      weight: 0.2,
      run: async (step) => {
        const lineCount = rng.nextInt(1, 2);
        const picked = [...goods].sort(() => rng.next() - 0.5).slice(0, lineCount);
        const lines = picked.map(skuId => ({
          sku_id: skuId,
          quantity: rng.nextInt(1, 3),
          unit_price: retailPrice[skuId]
        }));
        const discount = rng.chance(0.25) ? rng.nextInt(1, 3) / 2 : 0;
        const total = computeSaleCash(lines, discount);
        const tendered = round3(total + (rng.chance(0.4) ? 5 : 0));
        const res = await api('post', '/api/sales', {
          session_id: state.sessionId,
          items: lines,
          total_discount: discount,
          cash_paid: total,
          cash_tendered: tendered
        });
        if (res.status !== 201) throw new Error(`CASH_SALE ${res.status} ${JSON.stringify(res.body)}`);
        state.createdSales.push(res.body.sale_id);
      }
    },
    {
      name: 'PACK_SALE',
      weight: 0.05,
      run: async () => {
        const qty = rng.nextInt(1, 2);
        const total = round3(qty * 30);
        const res = await api('post', '/api/sales', {
          session_id: state.sessionId,
          items: [{ sku_id: 'sku-pack', uom_id: 'sku-pack::carton', quantity: qty, unit_price: 30 }],
          cash_paid: total
        });
        if (res.status !== 201) throw new Error(`PACK_SALE ${res.status} ${JSON.stringify(res.body)}`);
        state.createdSales.push(res.body.sale_id);
      }
    },
    {
      name: 'SERVICE_SALE',
      weight: 0.04,
      run: async () => {
        const res = await api('post', '/api/sales', {
          session_id: state.sessionId,
          items: [{ sku_id: 'sku-service', quantity: 1, unit_price: 5 }],
          cash_paid: 5
        });
        if (res.status !== 201) throw new Error(`SERVICE_SALE ${res.status} ${JSON.stringify(res.body)}`);
        state.createdSales.push(res.body.sale_id);
      }
    },
    {
      name: 'QUICK_ADD_SALE',
      weight: 0.03,
      run: async (step) => {
        const res = await api('post', '/api/sales', {
          session_id: state.sessionId,
          items: [{ is_quick_add: true, quick_add_name: `Divers ${step}`, quantity: 1, unit_price: 2 }],
          cash_paid: 2
        });
        if (res.status !== 201) throw new Error(`QUICK_ADD ${res.status} ${JSON.stringify(res.body)}`);
        state.createdSales.push(res.body.sale_id);
      }
    },
    {
      name: 'TENDER_SALE',
      weight: 0.14,
      run: async (step) => {
        const line = { sku_id: 'sku-a', quantity: 1, unit_price: 10 };
        const tender = rng.pick(['CARD', 'TRANSFER', 'WALLET', 'CREDIT', 'CHEQUE', 'TRAITE', 'SPLIT']);
        const base: any = {
          session_id: state.sessionId,
          customer_id: rng.chance(0.5) ? 'cust-retail' : 'cust-reseller',
          items: [line]
        };
        if (tender === 'CARD') base.card_paid = 10;
        if (tender === 'TRANSFER') {
          base.transfer_paid = 10;
          base.transfer_reference = unique('TRF', step);
          base.transfer_bank = 'BIAT';
        }
        if (tender === 'WALLET') base.wallet_paid = 10;
        if (tender === 'CREDIT') base.credit_amount = 10;
        if (tender === 'CHEQUE') {
          base.check_paid = 10;
          base.check_number = unique('CHQ', step);
          base.check_bank = 'BIAT';
        }
        if (tender === 'TRAITE') {
          base.traite_paid = 10;
          base.traite_number = unique('TRT', step);
          base.traite_bank = 'BIAT';
        }
        if (tender === 'SPLIT') {
          base.cash_paid = 4;
          base.card_paid = 6;
        }
        const res = await api('post', '/api/sales', base);
        if (res.status !== 201) throw new Error(`TENDER_SALE ${tender} ${res.status} ${JSON.stringify(res.body)}`);
        state.createdSales.push(res.body.sale_id);
        if (res.body.debt_ticket) {
          for (const paper of db.prepare('SELECT id FROM commercial_paper WHERE sale_id = ?').all(res.body.sale_id) as any[]) {
            state.paperIds.push(paper.id);
          }
        }
      }
    },
    {
      name: 'BUNDLE_SALE',
      weight: 0.03,
      run: async () => {
        const res = await api('post', '/api/sales', {
          session_id: state.sessionId,
          items: [{ sku_id: 'bundle-1', quantity: 1, unit_price: 30 }],
          cash_paid: 30
        });
        if (res.status !== 201) throw new Error(`BUNDLE ${res.status} ${JSON.stringify(res.body)}`);
        state.createdSales.push(res.body.sale_id);
      }
    },
    {
      name: 'REFUND',
      weight: 0.1,
      run: async () => {
        const open = db.prepare(`
          SELECT si.id AS sale_item_id, si.sale_id, si.quantity, si.quantity_refunded
          FROM sale_items si JOIN sales s ON s.id = si.sale_id
          WHERE s.status != 'FULLY_REFUNDED'
            AND COALESCE(si.quantity_refunded, 0) < si.quantity
            AND si.is_quick_add = 0
            AND NOT EXISTS (
              SELECT 1 FROM skus sk JOIN products p ON p.id = sk.product_id
              WHERE sk.id = si.sku_id AND p.item_type = 'BUNDLE'
            )
          ORDER BY s.created_at DESC LIMIT 20
        `).all() as any[];
        if (open.length === 0) return;
        const target = rng.pick(open);
        const remaining = round3(Number(target.quantity) - Number(target.quantity_refunded));
        const qty = Number.isInteger(target.quantity) ? Math.min(1, remaining) : remaining;
        const res = await api('post', `/api/sales/${target.sale_id}/refund`, {
          session_id: state.sessionId,
          items: [{ sale_item_id: target.sale_item_id, quantity: qty }],
          reason: `Retour invariant ${seed}`
        });
        if (res.status !== 201) throw new Error(`REFUND ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'CUSTOMER_PAYMENT',
      weight: 0.06,
      run: async () => {
        const debt = db.prepare(`
          SELECT customer_id, ROUND(SUM(remaining_amount), 3) AS open FROM customer_debt_tickets
          WHERE status IN ('UNPAID','PARTIALLY_PAID') GROUP BY customer_id
        `).all() as any[];
        if (debt.length === 0) return;
        const target = rng.pick(debt);
        const amount = Math.min(Number(target.open), rng.nextInt(1, 20));
        if (amount <= 0) return;
        const res = await api('post', `/api/customers/${target.customer_id}/payments`, {
          amount,
          payment_method: 'Cash',
          channel: 'BACKOFFICE'
        });
        if (res.status !== 200) throw new Error(`CUSTOMER_PAYMENT ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'WALLET_TOPUP',
      weight: 0.03,
      run: async () => {
        const res = await api('post', '/api/customers/cust-retail/wallet/top-up', {
          amount: 20,
          payment_method: 'CASH',
          channel: 'BACKOFFICE'
        });
        if (res.status !== 201) throw new Error(`WALLET_TOPUP ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'PURCHASE',
      weight: 0.12,
      run: async (step) => {
        const lines = rng.chance(0.5)
          ? [{ sku_id: 'sku-a', quantity: rng.nextInt(1, 5), unit_cost: rng.nextInt(2, 5) }]
          : [
              { sku_id: 'sku-b', quantity: rng.nextInt(1, 4), unit_cost: rng.nextInt(4, 8) },
              { sku_id: 'raw-1', quantity: rng.nextInt(1, 5), unit_cost: rng.nextInt(1, 3) }
            ];
        const res = await api('post', '/api/purchases', {
          supplier_id: 'sup-harness',
          supplier_invoice_number: unique('FA', step),
          payment_status: rng.chance(0.5) ? 'PAID' : 'CREDIT',
          items: lines
        });
        if (res.status !== 201) throw new Error(`PURCHASE ${res.status} ${JSON.stringify(res.body)}`);
        state.purchaseIds.push(res.body.id);
      }
    },
    {
      name: 'PURCHASE_RETURN',
      weight: 0.05,
      run: async () => {
        const line = db.prepare(`
          SELECT pi.id AS purchase_item_id, pi.purchase_id, pi.quantity,
            COALESCE((SELECT SUM(quantity_returned) FROM purchase_return_items pri WHERE pri.purchase_item_id = pi.id), 0) AS returned
          FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
          WHERE p.voided_at IS NULL
          ORDER BY p.created_at DESC LIMIT 20
        `).all() as any[];
        const target = line.find(row => Number(row.quantity) - Number(row.returned) >= 1);
        if (!target) return;
        const res = await api('post', `/api/purchases/${target.purchase_id}/returns`, {
          items: [{ purchase_item_id: target.purchase_item_id, quantity: 1 }],
          reason: `Retour fournisseur ${seed}`
        });
        if (res.status !== 201) throw new Error(`PURCHASE_RETURN ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'PURCHASE_VOID',
      weight: 0.02,
      run: async () => {
        const candidate = db.prepare(`
          SELECT p.id FROM purchases p
          WHERE p.voided_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM purchase_returns pr WHERE pr.purchase_id = p.id)
            AND NOT EXISTS (SELECT 1 FROM commercial_paper cp WHERE cp.purchase_id = p.id AND cp.status != 'ANNULE')
          ORDER BY p.created_at DESC LIMIT 1
        `).get() as any;
        if (!candidate) return;
        const res = await api('post', `/api/purchases/${candidate.id}/void`, {
          reason: `Annulation invariant ${seed}`
        });
        if (res.status !== 201) throw new Error(`PURCHASE_VOID ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'SUPPLIER_PAYMENT',
      weight: 0.05,
      run: async () => {
        const debt: any = db.prepare(`
          SELECT ROUND(COALESCE(SUM(remaining_amount), 0), 3) AS open FROM supplier_debt_tickets
          WHERE supplier_id = 'sup-harness' AND status IN ('UNPAID','PARTIALLY_PAID')
        `).get();
        const amount = Math.min(Number(debt?.open || 0), rng.nextInt(1, 20));
        if (amount <= 0) return;
        const res = await api('post', '/api/suppliers/sup-harness/payments', {
          amount,
          payment_method: 'Cash'
        });
        if (res.status !== 200) throw new Error(`SUPPLIER_PAYMENT ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'SUPPLIER_CREDIT_APPLY',
      weight: 0.03,
      run: async () => {
        const supplier: any = db.prepare("SELECT credit_balance FROM suppliers WHERE id = 'sup-harness'").get();
        const debt: any = db.prepare(`
          SELECT ROUND(COALESCE(SUM(remaining_amount), 0), 3) AS open FROM supplier_debt_tickets
          WHERE supplier_id = 'sup-harness' AND status IN ('UNPAID','PARTIALLY_PAID')
        `).get();
        const amount = Math.min(Number(supplier?.credit_balance || 0), Number(debt?.open || 0));
        if (amount <= 0) return;
        const res = await api('post', '/api/suppliers/sup-harness/credit/apply', { amount });
        if (res.status !== 200) throw new Error(`SUPPLIER_CREDIT ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'ADJUSTMENT',
      weight: 0.06,
      run: async () => {
        const skuId = rng.pick(['sku-a', 'sku-b', 'raw-1']);
        const delta = rng.nextInt(-3, 3) || 1;
        const res = await api('post', '/api/inventory/adjust', {
          sku_id: skuId,
          quantity_delta: delta,
          reason: `Comptage invariant ${seed}`
        });
        if (res.status !== 201) throw new Error(`ADJUSTMENT ${res.status} ${JSON.stringify(res.body)}`);
        state.adjustmentIds.push(res.body.id);
        if (rng.chance(0.5)) {
          const reverse = await api('delete', `/api/inventory/adjustments/${res.body.id}`, {
            reason: `Contre-comptage ${seed}`
          });
          if (reverse.status !== 200) throw new Error(`ADJUSTMENT_REVERSAL ${reverse.status} ${JSON.stringify(reverse.body)}`);
        }
      }
    },
    {
      name: 'PRODUCTION',
      weight: 0.04,
      run: async () => {
        const res = await api('post', '/api/production/batches', {
          bom_id: bom.body.id,
          qty_planned: 1
        });
        if (res.status !== 201) throw new Error(`PRODUCTION ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'CONTAINER',
      weight: 0.04,
      run: async () => {
        const loan: any = db.prepare(
          "SELECT quantity_owed FROM customer_container_loans WHERE customer_id = 'cust-retail' AND container_type_id = 'ct-5l'"
        ).get();
        if (Number(loan?.quantity_owed || 0) > 0) {
          const res = await api('post', '/api/containers/transactions', {
            customer_id: 'cust-retail',
            container_type_id: 'ct-5l',
            action: 'RETURN',
            quantity: 1
          });
          if (res.status !== 201) throw new Error(`CONTAINER_RETURN ${res.status} ${JSON.stringify(res.body)}`);
        } else {
          const res = await api('post', '/api/containers/transactions', {
            customer_id: 'cust-retail',
            container_type_id: 'ct-5l',
            action: 'GIVE',
            quantity: 1
          });
          if (res.status !== 201) throw new Error(`CONTAINER_GIVE ${res.status} ${JSON.stringify(res.body)}`);
        }
      }
    },
    {
      name: 'REGISTER_CASH',
      weight: 0.04,
      run: async () => {
        const type = rng.chance(0.5) ? 'CASH_IN' : 'CASH_OUT';
        const res = await api('post', '/api/register/movement', {
          session_id: state.sessionId,
          type,
          amount: 10,
          reason: `Mouvement invariant ${seed}`
        });
        if (res.status !== 201) throw new Error(`REGISTER_CASH ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'DEFERRED_INVOICE',
      weight: 0.02,
      run: async () => {
        if (state.createdSales.length === 0) return;
        const saleId = rng.pick(state.createdSales);
        const line: any = db.prepare(`
          SELECT si.id, si.invoice_qty, si.invoiced_qty, si.invoice_qty_returned, si.invoiced_qty_returned
          FROM sale_items si JOIN sales s ON s.id = si.sale_id
          WHERE si.sale_id = ? AND s.document_type = 'TICKET'
            AND si.invoice_qty - si.invoiced_qty -
              MAX(0, si.invoice_qty_returned - si.invoiced_qty_returned) > 0.0005
          ORDER BY si.rowid ASC LIMIT 1
        `).get(saleId);
        if (!line) return;
        const remaining = Math.round((
          Number(line.invoice_qty) - Number(line.invoiced_qty) -
          Math.max(0, Number(line.invoice_qty_returned) - Number(line.invoiced_qty_returned))
        ) * 1000) / 1000;
        if (!(remaining > 0)) return;
        const res = await api('post', '/api/fiscal-invoices', {
          sale_id: saleId,
          date: new Date().toISOString(),
          items: [{ sale_item_id: line.id, quantity: remaining }]
        });
        if (res.status !== 201) throw new Error(`DEFERRED_INVOICE ${res.status} ${JSON.stringify(res.body)}`);
        if (rng.chance(0.1)) {
          const cancel = await api('post', `/api/fiscal-invoices/${res.body.id}/cancel`, { reason: 'Annulation invariant' });
          if (cancel.status !== 200) throw new Error(`DEFERRED_INVOICE_CANCEL ${cancel.status} ${JSON.stringify(cancel.body)}`);
        }
      }
    },
    {
      name: 'INVOICE',
      weight: 0.03,
      run: async () => {
        if (state.createdSales.length === 0) return;
        const saleId = rng.pick(state.createdSales);
        const target: any = db.prepare('SELECT document_type FROM sales WHERE id = ?').get(saleId);
        if (target?.document_type !== 'FACTURE') return;
        const res = await api('post', `/api/sales/${saleId}/invoice`, {});
        if (res.status !== 200) throw new Error(`INVOICE ${res.status} ${JSON.stringify(res.body)}`);
        if (rng.chance(0.2)) {
          const cancel = await api('post', `/api/sales/${saleId}/invoice/cancel`, { reason: 'Annulation test' });
          if (cancel.status !== 200) throw new Error(`INVOICE_CANCEL ${cancel.status} ${JSON.stringify(cancel.body)}`);
        }
      }
    },
    {
      name: 'DELIVERY_NOTE',
      weight: 0.03,
      run: async () => {
        if (state.createdSales.length === 0) return;
        const saleId = rng.pick(state.createdSales);
        const res = await api('post', `/api/sales/${saleId}/delivery-note`, {});
        if (![200, 201].includes(res.status)) throw new Error(`BL ${res.status} ${JSON.stringify(res.body)}`);
        if (rng.chance(0.2)) {
          const cancel = await api('post', `/api/sales/${saleId}/delivery-note/cancel`, { reason: 'Annulation test' });
          if (cancel.status !== 200 && !(cancel.status === 409 && String(cancel.body?.error || '').includes('déjà annulé'))) {
            throw new Error(`BL_CANCEL ${cancel.status} ${JSON.stringify(cancel.body)}`);
          }
        }
      }
    },
    {
      name: 'PAPER_SETTLE',
      weight: 0.03,
      run: async () => {
        const paper = db.prepare(`
          SELECT id, status FROM commercial_paper
          WHERE direction = 'RECEIVED' AND status IN ('EN_PORTEFEUILLE','DEPOSE')
          ORDER BY created_at ASC LIMIT 1
        `).get() as any;
        if (!paper) return;
        if (paper.status === 'EN_PORTEFEUILLE') {
          const deposit = await api('put', `/api/commercial-paper/${paper.id}/status`, { status: 'DEPOSE' });
          if (deposit.status !== 200) throw new Error(`PAPER_DEPOSE ${deposit.status} ${JSON.stringify(deposit.body)}`);
        }
        const res = await api('put', `/api/commercial-paper/${paper.id}/status`, {
          status: rng.chance(0.7) ? 'ENCAISSE' : 'IMPAYE'
        });
        if (res.status !== 200) throw new Error(`PAPER_SETTLE ${res.status} ${JSON.stringify(res.body)}`);
      }
    },
    {
      name: 'OFFLINE_SYNC',
      weight: 0.04,
      run: async (step) => {
        const tempId = `offline-${seed}-${step}`;
        const payload = {
          session_id: state.sessionId,
          items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
          cash_paid: 10,
          date: new Date().toISOString(),
          device_id: 'DEV1',
          receipt_number: `REC-DEV1-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(step).padStart(4, '0')}`,
          tax_snapshot: {
            subtotal_ht: 8.403,
            tva_amount: 1.597,
            total_ttc: 10,
            lines: [{
              net_total: 10,
              tax_total: 1.597,
              tax_profile_id: 'tax-profile-sale-standard',
              tax_profile_code: 'SALE_STANDARD',
              tax_breakdown: [{
                component_id: 'tax-component-tva-19',
                code: 'TVA_19',
                label: 'TVA 19%',
                kind: 'VAT',
                rate: 19,
                amount: 1.597
              }]
            }]
          }
        };
        const first = await api('post', '/api/sync/flush', {
          operations: [{ temp_client_id: tempId, action_type: 'SALE', payload }]
        });
        if (first.status !== 200) throw new Error(`SYNC ${first.status} ${JSON.stringify(first.body)}`);
        state.offlinePayloads.set(tempId, { payload, responses: [first.body] });
        // Duplicate replay must reconcile, not create a second sale.
        const second = await api('post', '/api/sync/flush', {
          operations: [{ temp_client_id: tempId, action_type: 'SALE', payload }]
        });
        if (second.status !== 200) throw new Error(`SYNC_DUP ${second.status} ${JSON.stringify(second.body)}`);
        state.offlinePayloads.get(tempId)!.responses.push(second.body);
        const replay = state.offlinePayloads.get(tempId)!;
        const saleIds = new Set(
          replay.responses.flatMap((body: any) =>
            (body.reconciled || []).map((row: any) => row.server_id)
          )
        );
        if (saleIds.size !== 1) {
          throw new Error(`SYNC_IDEMPOTENCY expected one sale, got ${saleIds.size}`);
        }
      }
    }
  ];

  const totalWeight = operations.reduce((sum, op) => sum + op.weight, 0);
  const pickOperation = () => {
    let roll = rng.next() * totalWeight;
    for (const operation of operations) {
      roll -= operation.weight;
      if (roll <= 0) return operation;
    }
    return operations[operations.length - 1];
  };

  const moveSignatures = new Map<string, string>();
  for (let step = 1; step <= numSteps; step += 1) {
    const operation = pickOperation();
    try {
      await operation.run(step);
    } catch (err: any) {
      fail('operation_did_not_throw', step, operation.name, err.message);
    }

    // Cheap checks after every step: ledger/cache equality (S1), the absolute
    // change feed (S3) and append-only ledger rows (S2).
    checkStockLevels(db, fail, step, operation.name);
    checkStockChanges(db, fail, step, operation.name);
    checkStockMovesAppendOnly(db, fail, step, operation.name, moveSignatures);
  }

  // Full end-of-run checks.
  await checkSales(db, fail, state);
  await checkRefunds(db, fail);
  await checkWalletAndDebt(db, fail);
  await checkRegister(db, fail, state);
  await checkPurchases(db, fail);
  await checkSupplierLedger(db, fail);
  await checkNumbering(db, fail);
  await checkAudit(db, fail);
  await checkFiscalOrigin(db, fail);
  await checkReports(db, fail);
  checkWeightedAverage(db, fail);
  checkProductionConservation(db, fail);
  checkPaperSettlement(db, fail);

  const rebuild: any = await api('post', '/api/catalog-v2/stock/rebuild', { apply: false });
  if (rebuild.status !== 200 || (Array.isArray(rebuild.body.differences) && rebuild.body.differences.length > 0)) {
    fail('S9_ledger_rebuild_has_no_diff', numSteps, 'REBUILD', JSON.stringify(rebuild.body).slice(0, 2000));
  }

  return { failures, totalSteps: numSteps };
}

function checkStockLevels(db: any, fail: any, step: number, operation: string) {
  const levels: any[] = db.prepare('SELECT sku_id, location_id, lot_id, qty, value FROM stock_levels').all();
  for (const level of levels) {
    const ledger: any = db.prepare(`
      SELECT ROUND(COALESCE(SUM(qty_base), 0), 3) AS qty,
             ROUND(COALESCE(SUM(qty_base * unit_cost), 0), 3) AS value
      FROM stock_moves WHERE sku_id = ? AND location_id = ? AND lot_id = ?
    `).get(level.sku_id, level.location_id, level.lot_id);
    if (m(ledger?.qty) !== m(level.qty)) {
      fail('S1_cached_stock_matches_ledger', step, operation,
        `${level.sku_id}: cached=${level.qty} ledger=${ledger?.qty}`);
    }
    if (m(ledger?.value) !== m(level.value)) {
      fail('S1_cached_value_matches_ledger', step, operation,
        `${level.sku_id}: cached=${level.value} ledger=${ledger?.value}`);
    }
  }
}

function checkStockChanges(db: any, fail: any, step: number, operation: string) {
  const rows: any[] = db.prepare(`
    SELECT sc.sku_id, sc.location_id, sc.lot_id, sc.qty, sc.value
    FROM stock_changes sc
    JOIN (SELECT sku_id, location_id, lot_id, MAX(rev) AS rev FROM stock_changes GROUP BY 1,2,3) last
      ON last.sku_id = sc.sku_id AND last.location_id = sc.location_id
      AND last.lot_id = sc.lot_id AND last.rev = sc.rev
  `).all();
  for (const row of rows) {
    const level: any = db.prepare(`
      SELECT qty, value FROM stock_levels WHERE sku_id = ? AND location_id = ? AND lot_id = ?
    `).get(row.sku_id, row.location_id, row.lot_id);
    if (!level || m(level.qty) !== m(row.qty) || m(level.value) !== m(row.value)) {
      fail('S3_latest_stock_change_matches_level', step, operation,
        `${row.sku_id}: change=${row.qty}/${row.value} level=${level?.qty}/${level?.value}`);
    }
  }
}

/**
 * S2 — stock_moves is append-only. Rows may be added between steps, but an
 * existing row's id, type, quantity, cost or source must never change.
 */
function checkStockMovesAppendOnly(
  db: any,
  fail: any,
  step: number,
  operation: string,
  signatures: Map<string, string>
) {
  const rows: any[] = db.prepare(
    'SELECT id, qty_base, unit_cost, move_type, source_type, source_id, source_line_id, idempotency_key FROM stock_moves ORDER BY rowid ASC'
  ).all();
  if (rows.length < signatures.size) {
    fail('S2_stock_moves_not_deleted', step, operation,
      `moves dropped from ${signatures.size} to ${rows.length}`);
  }
  for (const row of rows) {
    const signature = [
      row.qty_base, row.unit_cost, row.move_type,
      row.source_type, row.source_id, row.source_line_id, row.idempotency_key
    ].join('|');
    const previous = signatures.get(row.id);
    if (previous !== undefined && previous !== signature) {
      fail('S2_stock_moves_not_edited', step, operation,
        `${row.id}: ${previous} -> ${signature}`);
    }
    signatures.set(row.id, signature);
  }
}

/** S6 — replay the ledger independently with weighted-average costing. */
function checkWeightedAverage(db: any, fail: any) {
  const skus: any[] = db.prepare(
    'SELECT DISTINCT sku_id FROM stock_moves'
  ).all();
  for (const { sku_id } of skus) {
    const moves: any[] = db.prepare(
      'SELECT qty_base, unit_cost, move_type FROM stock_moves WHERE sku_id = ? ORDER BY rowid ASC'
    ).all(sku_id);
    let qtyM = 0;
    let valueM = 0;
    for (const move of moves) {
      const qty = m(move.qty_base);
      const unit = m(move.unit_cost);
      if (qty > 0) {
        valueM += Math.round((qty * unit) / 1000);
      } else {
        const expectedUnit = qtyM > 0 ? Math.round((valueM * 1000) / qtyM) : unit;
        // A purchase return deliberately reverses the original receipt cost,
        // not the current average (see DEFECTS.md D-07).
        if (move.move_type !== 'PURCHASE_RETURN' && expectedUnit !== unit) {
          fail('S6_outbound_average_cost', 0, 'STOCK',
            `${sku_id}: move unit ${move.unit_cost} expected ${money(expectedUnit)} (${move.move_type})`);
        }
        valueM += Math.round((qty * unit) / 1000);
      }
      qtyM += qty;
    }
    const level: any = db.prepare(
      'SELECT ROUND(COALESCE(SUM(qty), 0), 3) AS qty, ROUND(COALESCE(SUM(value), 0), 3) AS value FROM stock_levels WHERE sku_id = ?'
    ).get(sku_id);
    if (m(level.qty) !== qtyM || m(level.value) !== valueM) {
      fail('S6_weighted_average_replay', 0, 'STOCK',
        `${sku_id}: level=${level.qty}/${level.value} replay=${money(qtyM)}/${money(valueM)}`);
    }
  }
}

/** S8 — production consumes BOM × scale and the output value equals inputs. */
function checkProductionConservation(db: any, fail: any) {
  const orders: any[] = db.prepare('SELECT * FROM production_orders').all();
  for (const order of orders) {
    const bom: any = db.prepare('SELECT * FROM boms WHERE id = ?').get(order.bom_id);
    const lines: any[] = db.prepare('SELECT * FROM bom_lines WHERE bom_id = ?').all(order.bom_id);
    const batches = Number(order.qty_planned) / Number(bom.output_qty);
    let consumedValue = 0;
    for (const line of lines) {
      const expectedQty = Math.round(Number(line.qty_base) * batches * (1 + Number(line.loss_pct || 0) / 100) * 1000) / 1000;
      const move: any = db.prepare(`
        SELECT qty_base, total_cost FROM stock_moves
        WHERE source_type = 'PRODUCTION_ORDER' AND source_id = ?
          AND move_type = 'PRODUCTION_CONSUME' AND sku_id = ?
      `).get(order.id, line.component_sku_id);
      if (!move || Math.abs(Number(move.qty_base) + expectedQty) > 0.0005) {
        fail('S8_bom_quantity_consumed', 0, 'PRODUCTION',
          `${order.id}: ${line.component_sku_id} expected -${expectedQty} got ${move?.qty_base}`);
      }
      consumedValue += m(move?.total_cost);
    }
    const output: any = db.prepare(`
      SELECT total_cost FROM stock_moves
      WHERE source_type = 'PRODUCTION_ORDER' AND source_id = ? AND move_type = 'PRODUCTION_OUTPUT'
    `).get(order.id);
    if (Math.abs(m(output?.total_cost)) !== Math.abs(consumedValue)) {
      fail('S8_output_value_equals_consumed', 0, 'PRODUCTION',
        `${order.id}: input=${money(consumedValue)} output=${output?.total_cost}`);
    }
  }
}

/** M9 — a cleared RECEIVED paper settles through an INSTRUMENT payment. */
function checkPaperSettlement(db: any, fail: any) {
  const papers: any[] = db.prepare(
    "SELECT * FROM commercial_paper WHERE direction = 'RECEIVED' AND status = 'ENCAISSE' AND customer_id IS NOT NULL"
  ).all();
  for (const paper of papers) {
    const payment: any = db.prepare(`
      SELECT amount FROM customer_payments
      WHERE customer_id = ? AND channel = 'INSTRUMENT' AND notes LIKE ?
      ORDER BY created_at DESC LIMIT 1
    `).get(paper.customer_id, `%${paper.paper_number}%`);
    if (!payment || m(payment.amount) !== m(paper.amount)) {
      fail('M9_cleared_paper_settles_instrument', 0, 'PAPER',
        `${paper.paper_number}: amount=${paper.amount} payment=${JSON.stringify(payment)}`);
    }
  }
}

async function checkSales(db: any, fail: any, state: RunState) {
  const sales: any[] = db.prepare('SELECT * FROM sales').all();
  for (const sale of sales) {
    const items: any[] = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(sale.id);
    const netSum = items.reduce((sum, item) => sum + m(item.net_total), 0);
    const taxSum = items.reduce((sum, item) => sum + m(item.tax_total), 0);
    const fodecSum = items.reduce((sum, item) => sum + m(item.fodec_amount), 0);
    const tvaSum = items.reduce((sum, item) => sum + m(item.tva_amount), 0);
    const breakdown = parseJson(sale.tax_breakdown_json);
    const breakdownTax = breakdown.reduce((sum: number, row: any) => sum + m(row.amount), 0);

    if (m(sale.subtotal_ht) + m(sale.fodec_amount) + m(sale.tva_amount) !== m(sale.total_ttc)) {
      fail('M1_sale_tax_reconciles', 0, 'SALES',
        `${sale.receipt_number}: HT ${sale.subtotal_ht} + FODEC ${sale.fodec_amount} + TVA ${sale.tva_amount} != ${sale.total_ttc}`);
    }
    if (netSum !== m(sale.total_ttc)) {
      fail('M1_line_nets_sum_to_sale_total', 0, 'SALES',
        `${sale.receipt_number}: lines ${money(netSum)} != ${sale.total_ttc}`);
    }
    if (taxSum !== m(sale.fodec_amount) + m(sale.tva_amount) || fodecSum !== m(sale.fodec_amount) ||
        tvaSum !== m(sale.tva_amount) || breakdownTax !== taxSum) {
      fail('M1_line_and_breakdown_vat_sum', 0, 'SALES',
        `${sale.receipt_number}: line FODEC/TVA ${money(fodecSum)}/${money(tvaSum)}, ` +
        `breakdown ${money(breakdownTax)}, header ${sale.fodec_amount}/${sale.tva_amount}`);
    }

    const tenders = m(sale.cash_paid) + m(sale.check_paid) + m(sale.card_paid) +
      m(sale.wallet_paid) + m(sale.credit_amount) + m(sale.traite_paid) + m(sale.transfer_paid);
    if (tenders !== m(sale.total_ttc) + m(sale.timbre_amount)) {
      fail('M2_tender_identity', 0, 'SALES',
        `${sale.receipt_number}: tenders ${money(tenders)} != total+timbre ${sale.total_ttc}+${sale.timbre_amount}`);
    }
    if (m(sale.change_given) < 0) {
      fail('M2_change_non_negative', 0, 'SALES', `${sale.receipt_number}: change ${sale.change_given}`);
    }

    for (const item of items) {
      const deducted = m(item.base_stock_deducted);
      if (deducted > 0) {
        const skuRow: any = item.sku_id
          ? db.prepare('SELECT item_type, bundle_mode FROM skus s JOIN products p ON p.id = s.product_id WHERE s.id = ?').get(item.sku_id)
          : null;
        if (skuRow?.item_type === 'BUNDLE' && skuRow?.bundle_mode === 'VIRTUAL') {
          const componentMoves: any[] = db.prepare(`
            SELECT qty_base FROM stock_moves
            WHERE source_type = 'SALE' AND source_id = ? AND source_line_id = ? AND move_type = 'SALE_BUNDLE_COMPONENT'
          `).all(sale.id, item.id);
          if (componentMoves.length === 0) {
            fail('S4_bundle_sale_moves_components', 0, 'SALES',
              `${sale.receipt_number}/${item.id}: no component move`);
          }
        } else {
          const moves: any[] = db.prepare(`
            SELECT qty_base FROM stock_moves
            WHERE source_type = 'SALE' AND source_id = ? AND source_line_id = ? AND move_type = 'SALE'
          `).all(sale.id, item.id);
          if (moves.length !== 1 || m(moves[0].qty_base) !== -deducted) {
            const allMoves = db.prepare(
              "SELECT move_type, source_line_id, qty_base FROM stock_moves WHERE source_type = 'SALE' AND source_id = ?"
            ).all(sale.id);
            fail('S4_one_out_move_per_sale_line', 0, 'SALES',
              `${sale.receipt_number}/${item.id} sku=${item.sku_id}: deducted=${item.base_stock_deducted} ` +
              `moves=${JSON.stringify(moves)} allSaleMoves=${JSON.stringify(allMoves)}`);
          }
        }
      } else if (item.sku_id && item.is_quick_add === 0) {
        const sku: any = db.prepare(
          'SELECT s.track_stock, p.item_type FROM skus s JOIN products p ON p.id = s.product_id WHERE s.id = ?'
        ).get(item.sku_id);
        if (sku && Number(sku.track_stock) === 1 && sku.item_type !== 'BUNDLE' && sku.item_type !== 'SERVICE') {
          fail('S4_stocked_line_has_out_move', 0, 'SALES',
            `${sale.receipt_number}/${item.id} sku=${item.sku_id}: stocked line with zero deduction`);
        }
      }
      if (m(item.quantity_refunded) > m(item.quantity)) {
        fail('S5_refunded_qty_le_sold', 0, 'SALES',
          `${sale.receipt_number}/${item.id}: refunded ${item.quantity_refunded}/${item.quantity}`);
      }
    }

    if (m(sale.wallet_paid) > 0) {
      const tx: any[] = db.prepare(`
        SELECT amount FROM customer_wallet_transactions WHERE reference_id = ? AND type = 'SALE_PAYMENT'
      `).all(sale.id);
      if (tx.length !== 1 || m(tx[0].amount) !== m(sale.wallet_paid)) {
        fail('M3_one_wallet_debit_per_sale', 0, 'SALES',
          `${sale.receipt_number}: wallet ${sale.wallet_paid} tx=${JSON.stringify(tx)}`);
      }
    }
    const receivable = m(sale.credit_amount) + m(sale.check_paid) + m(sale.traite_paid);
    if (receivable > 0) {
      const ticket: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE sale_id = ?').get(sale.id);
      if (!ticket || m(ticket.total_amount) !== receivable) {
        fail('M3_one_debt_ticket_per_receivable_sale', 0, 'SALES',
          `${sale.receipt_number}: receivable=${money(receivable)} ticket=${JSON.stringify(ticket)}`);
      }
    }
  }
}

async function checkRefunds(db: any, fail: any) {
  const refunds: any[] = db.prepare('SELECT * FROM refunds ORDER BY created_at ASC').all();
  const refundedBySale = new Map<string, number>();
  for (const refund of refunds) {
    const sale: any = db.prepare('SELECT * FROM sales WHERE id = ?').get(refund.sale_id);
    const prior = refundedBySale.get(refund.sale_id) || 0;
    refundedBySale.set(refund.sale_id, prior + m(refund.total_refunded));
    if (prior + m(refund.total_refunded) > m(sale.total_ttc)) {
      fail('M6_refunds_le_sale_total', 0, 'REFUNDS',
        `${refund.refund_number}: ${money(prior + m(refund.total_refunded))} > ${sale.total_ttc}`);
    }
    if (m(refund.refunded_ht) + m(refund.refunded_fodec) + m(refund.refunded_tva) !== m(refund.total_refunded)) {
      fail('M6_refund_tax_reconciles', 0, 'REFUNDS',
        `${refund.refund_number}: HT+FODEC+TVA != total`);
    }
    const notes: any[] = db.prepare('SELECT id, total_ttc, subtotal_ht, fodec_amount, tva_amount FROM credit_notes WHERE refund_id = ?').all(refund.id);
    if (notes.length !== 1 || m(notes[0].total_ttc) !== m(refund.total_refunded) ||
        m(notes[0].subtotal_ht) !== m(refund.refunded_ht) ||
        m(notes[0].fodec_amount) !== m(refund.refunded_fodec) ||
        m(notes[0].tva_amount) !== m(refund.refunded_tva)) {
      fail('M6_exactly_one_avoir_per_refund', 0, 'REFUNDS',
        `${refund.refund_number}: avoirs=${JSON.stringify(notes)}`);
    }
    const items: any[] = db.prepare('SELECT * FROM refund_items WHERE refund_id = ?').all(refund.id);
    for (const item of items) {
      const saleItem: any = db.prepare('SELECT * FROM sale_items WHERE id = ?').get(item.sale_item_id);
      const allRefunded: any = db.prepare(`
        SELECT ROUND(COALESCE(SUM(quantity_refunded), 0), 3) AS qty FROM refund_items WHERE sale_item_id = ?
      `).get(item.sale_item_id);
      if (m(allRefunded.qty) !== m(saleItem.quantity_refunded)) {
        fail('S5_item_quantity_refunded_sum', 0, 'REFUNDS',
          `${saleItem.id}: column=${saleItem.quantity_refunded} rows=${allRefunded.qty}`);
      }
    }
  }

  const sales: any[] = db.prepare('SELECT * FROM sales').all();
  for (const sale of sales) {
    const items: any[] = db.prepare('SELECT quantity, quantity_refunded FROM sale_items WHERE sale_id = ?').all(sale.id);
    const all = items.every((item: any) => m(item.quantity_refunded) >= m(item.quantity));
    const some = items.some((item: any) => m(item.quantity_refunded) > 0);
    const expected = all ? 'FULLY_REFUNDED' : (some ? 'PARTIALLY_REFUNDED' : 'COMPLETED');
    if (sale.status !== expected) {
      fail('S5_sale_status_matches_refunds', 0, 'REFUNDS',
        `${sale.receipt_number}: status=${sale.status} expected=${expected}`);
    }
    if (m(sale.cash_paid) > 0 || m(sale.card_paid) > 0 || m(sale.wallet_paid) > 0) {
      const cashWallet: any = db.prepare(`
        SELECT ROUND(COALESCE(SUM(cash_refunded + wallet_refunded), 0), 3) AS paid FROM refunds WHERE sale_id = ?
      `).get(sale.id);
      const actualPaid = m(sale.cash_paid) + m(sale.card_paid) + m(sale.wallet_paid) + m(sale.transfer_paid);
      if (m(cashWallet.paid) > actualPaid) {
        fail('M6_cash_wallet_refund_cap', 0, 'REFUNDS',
          `${sale.receipt_number}: refunded cash+wallet ${cashWallet.paid} > paid ${money(actualPaid)}`);
      }
    }
  }
}

async function checkWalletAndDebt(db: any, fail: any) {
  const customers: any[] = db.prepare('SELECT id, wallet_balance FROM customers').all();
  for (const customer of customers) {
    const rows: any[] = db.prepare(
      'SELECT type, amount FROM customer_wallet_transactions WHERE customer_id = ?'
    ).all(customer.id);
    let balance = 0;
    for (const row of rows) {
      balance += row.type === 'SALE_PAYMENT' ? -m(row.amount) : m(row.amount);
    }
    if (balance !== m(customer.wallet_balance)) {
      fail('M4_wallet_balance_sum', 0, 'WALLET',
        `${customer.id}: balance=${customer.wallet_balance} ledger=${money(balance)}`);
    }
  }

  const tickets: any[] = db.prepare('SELECT * FROM customer_debt_tickets').all();
  for (const ticket of tickets) {
    if (m(ticket.remaining_amount) < 0 || m(ticket.remaining_amount) > m(ticket.total_amount)) {
      fail('M4_ticket_remaining_bounds', 0, 'DEBT',
        `${ticket.ticket_number}: remaining=${ticket.remaining_amount} total=${ticket.total_amount}`);
    }
    const expectedStatus = m(ticket.remaining_amount) === 0
      ? 'PAID'
      : (m(ticket.remaining_amount) === m(ticket.total_amount) ? 'UNPAID' : 'PARTIALLY_PAID');
    if (ticket.status !== expectedStatus) {
      fail('M4_ticket_status_matches_remaining', 0, 'DEBT',
        `${ticket.ticket_number}: status=${ticket.status} expected=${expectedStatus}`);
    }
    const allocations: any = db.prepare(`
      SELECT ROUND(COALESCE(SUM(amount_allocated), 0), 3) AS allocated
      FROM customer_payment_allocations WHERE ticket_id = ?
    `).get(ticket.id);
    const creditRefunds: any = db.prepare(`
      SELECT ROUND(COALESCE(SUM(credit_reduced), 0), 3) AS reduced FROM refunds WHERE sale_id = ?
    `).get(ticket.sale_id);
    if (m(ticket.total_amount) - m(allocations.allocated) - m(creditRefunds.reduced) !== m(ticket.remaining_amount)) {
      fail('M4_ticket_allocations_reconcile', 0, 'DEBT',
        `${ticket.ticket_number}: total=${ticket.total_amount} allocated=${allocations.allocated} ` +
        `creditReduced=${creditRefunds.reduced} remaining=${ticket.remaining_amount}`);
    }
  }

  const payments: any[] = db.prepare('SELECT * FROM customer_payments ORDER BY created_at ASC, rowid ASC').all();
  for (const payment of payments) {
    const allocations: any[] = db.prepare(`
      SELECT a.amount_allocated, t.date, t.created_at
      FROM customer_payment_allocations a JOIN customer_debt_tickets t ON t.id = a.ticket_id
      WHERE a.payment_id = ? ORDER BY a.rowid ASC
    `).all(payment.id);
    const allocated = allocations.reduce((sum, row) => sum + m(row.amount_allocated), 0);
    const wallet: any = db.prepare(`
      SELECT ROUND(COALESCE(SUM(amount), 0), 3) AS amount
      FROM customer_wallet_transactions WHERE reference_id = ? AND type = 'OVERPAYMENT_DEPOSIT'
    `).get(payment.id);
    if (allocated + m(wallet.amount) !== m(payment.amount)) {
      fail('M4_payment_allocations_plus_surplus', 0, 'DEBT',
        `${payment.id}: allocated=${money(allocated)} wallet=${wallet.amount} payment=${payment.amount}`);
    }
    for (let index = 1; index < allocations.length; index += 1) {
      const previous = allocations[index - 1];
      const current = allocations[index];
      if (String(current.date) < String(previous.date) ||
          (String(current.date) === String(previous.date) && String(current.created_at) < String(previous.created_at))) {
        fail('M4_fifo_order', 0, 'DEBT', `${payment.id}: allocation order broke FIFO`);
      }
    }
  }
}

async function checkRegister(db: any, fail: any, state: RunState) {
  const sessions: any[] = db.prepare('SELECT * FROM register_sessions').all();
  for (const session of sessions) {
    const opening = m(session.opening_cash);
    const salesCash: any = db.prepare(
      'SELECT ROUND(COALESCE(SUM(cash_paid), 0), 3) AS amount FROM sales WHERE session_id = ?'
    ).get(session.id);
    const refundsCash: any = db.prepare(
      'SELECT ROUND(COALESCE(SUM(cash_refunded), 0), 3) AS amount FROM refunds WHERE session_id = ?'
    ).get(session.id);
    const cashIn: any = db.prepare(
      "SELECT ROUND(COALESCE(SUM(amount), 0), 3) AS amount FROM register_cash_movements WHERE session_id = ? AND type = 'CASH_IN'"
    ).get(session.id);
    const cashOut: any = db.prepare(
      "SELECT ROUND(COALESCE(SUM(amount), 0), 3) AS amount FROM register_cash_movements WHERE session_id = ? AND type = 'CASH_OUT'"
    ).get(session.id);
    const expected = opening + m(salesCash.amount) - m(refundsCash.amount) + m(cashIn.amount) - m(cashOut.amount);
    if (session.status === 'CLOSED') {
      if (m(session.expected_cash) !== expected) {
        fail('M5_closed_expected_cash', 0, 'REGISTER',
          `${session.session_number}: stored=${session.expected_cash} oracle=${money(expected)}`);
      }
      if (m(session.counted_cash) - m(session.expected_cash) !== m(session.difference)) {
        fail('M5_variance', 0, 'REGISTER', `${session.session_number}: variance mismatch`);
      }
    }
  }
  const open = db.prepare("SELECT id FROM register_sessions WHERE status = 'OPEN'").get() as any;
  if (open) {
    const payload = await request(app).get(`/api/register/sessions/${open.id}`);
    if (payload.status === 200 && payload.body && Object.prototype.hasOwnProperty.call(payload.body, 'expected_cash')) {
      if (payload.body.expected_cash !== null && payload.body.expected_cash !== undefined) {
        fail('M5_blind_open_session', 0, 'REGISTER', 'open session payload exposed expected_cash');
      }
    }
  }
}

async function checkPurchases(db: any, fail: any) {
  const purchases: any[] = db.prepare('SELECT * FROM purchases').all();
  for (const purchase of purchases) {
    const items: any[] = db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ?').all(purchase.id);
    const ht = items.reduce((sum, item) => sum + m(item.subtotal_ht), 0);
    const tax = items.reduce((sum, item) => sum + m(item.tax_total), 0);
    const timbre = parseJson(purchase.tax_breakdown_json)
      .filter((component: any) => component.kind === 'TIMBRE')
      .reduce((sum: number, component: any) => sum + m(component.amount), 0);
    if (m(purchase.subtotal_ht) + m(purchase.tax_amount) !== m(purchase.total_amount)) {
      fail('M7_payable_reconciles', 0, 'PURCHASE',
        `${purchase.purchase_number}: HT+TVA+timbre != total`);
    }
    if (m(purchase.tax_amount) !== tax + timbre || m(purchase.subtotal_ht) !== ht) {
      fail('M7_purchase_lines_sum_to_header', 0, 'PURCHASE',
        `${purchase.purchase_number}: lines HT=${money(ht)} tax=${money(tax)} timbre=${money(timbre)} ` +
        `header=${purchase.subtotal_ht}/${purchase.tax_amount}`);
    }
    const stockGain: any = db.prepare(`
      SELECT ROUND(COALESCE(SUM(total_cost), 0), 3) AS value
      FROM stock_moves WHERE source_type = 'PURCHASE' AND source_id = ?
    `).get(purchase.id);
    const expectedGain = items.reduce(
      (sum, item) => sum + m(item.subtotal_ht) + m(item.non_recoverable_tax_total),
      0
    );
    if (m(stockGain.value) !== expectedGain) {
      fail('M7_landed_stock_value', 0, 'PURCHASE',
        `${purchase.purchase_number}: moves=${stockGain.value} expected=${money(expectedGain)}`);
    }

    if (purchase.payment_status === 'CREDIT') {
      const ticket: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE purchase_id = ?').get(purchase.id);
      if (!ticket) {
        fail('M7_credit_purchase_has_ticket', 0, 'PURCHASE', purchase.purchase_number);
      } else if (m(ticket.total_amount) !== m(purchase.total_amount)) {
        fail('M7_supplier_debt_equals_payable', 0, 'PURCHASE',
          `${purchase.purchase_number}: ticket=${ticket.total_amount} payable=${purchase.total_amount}`);
      }
    }
  }

  const returns: any[] = db.prepare('SELECT * FROM purchase_returns').all();
  for (const row of returns) {
    const items: any[] = db.prepare('SELECT * FROM purchase_return_items WHERE return_id = ?').all(row.id);
    const lineSum = items.reduce((sum, item) => sum + m(item.line_total_ttc), 0);
    if (m(row.total_ttc) !== lineSum) {
      fail('M7_avf_header_equals_lines', 0, 'PURCHASE_RETURN',
        `${row.return_number}: header=${row.total_ttc} lines=${money(lineSum)}`);
    }
    if (m(row.debt_reduced) + m(row.credit_added) !== m(row.total_ttc)) {
      fail('M7_avf_debt_plus_credit', 0, 'PURCHASE_RETURN', row.return_number);
    }
  }

  const suppliers: any[] = db.prepare('SELECT * FROM suppliers').all();
  for (const supplier of suppliers) {
    const credits: any = db.prepare(
      'SELECT ROUND(COALESCE(SUM(credit_added), 0), 3) AS added FROM purchase_returns WHERE supplier_id = ?'
    ).get(supplier.id);
    const applied: any = db.prepare(
      'SELECT ROUND(COALESCE(SUM(amount), 0), 3) AS used FROM supplier_credit_applications WHERE supplier_id = ?'
    ).get(supplier.id);
    if (m(credits.added) - m(applied.used) !== m(supplier.credit_balance)) {
      fail('M7_supplier_credit_balance', 0, 'SUPPLIER',
        `${supplier.id}: added=${credits.added} applied=${applied.used} balance=${supplier.credit_balance}`);
    }
  }
}

async function checkSupplierLedger(db: any, fail: any) {
  const suppliers: any[] = db.prepare('SELECT * FROM suppliers').all();
  for (const supplier of suppliers) {
    const statement = await request(app).get(`/api/suppliers/${supplier.id}/statement`);
    if (statement.status !== 200) {
      fail('M8_supplier_statement_readable', 0, 'SUPPLIER', `${supplier.id}: ${statement.status}`);
      continue;
    }
    const summary = statement.body.summary;
    if (!summary.reconciled) {
      fail('M8_supplier_statement_reconciles', 0, 'SUPPLIER',
        `${supplier.id}: document_net=${summary.document_net} net_position=${summary.net_position}`);
    }
  }
}

async function checkNumbering(db: any, fail: any) {
  const unique = (table: string, column: string, label: string) => {
    const rows: any[] = db.prepare(`SELECT ${column} AS value, COUNT(*) AS c FROM ${table} WHERE ${column} IS NOT NULL GROUP BY ${column} HAVING c > 1`).all();
    if (rows.length > 0) fail('N1_unique_numbers', 0, 'NUMBERING', `${label}: ${JSON.stringify(rows.slice(0, 5))}`);
  };
  unique('sales', 'receipt_number', 'receipt');
  unique('sales', 'invoice_number', 'invoice');
  unique('refunds', 'refund_number', 'refund');
  unique('credit_notes', 'credit_note_number', 'avoir');
  unique('purchase_returns', 'return_number', 'AVF');
  unique('delivery_notes', 'number', 'BL');

  const duplicateSync: any[] = db.prepare(`
    SELECT synced_from_client_id, COUNT(*) AS c FROM sales
    WHERE synced_from_client_id IS NOT NULL GROUP BY synced_from_client_id HAVING c > 1
  `).all();
  if (duplicateSync.length > 0) {
    fail('I1_duplicate_sync_one_sale', 0, 'SYNC', JSON.stringify(duplicateSync.slice(0, 5)));
  }
  for (const row of duplicateSync) {
    const moves: any = db.prepare(`
      SELECT COUNT(*) AS c FROM stock_moves WHERE source_type = 'SALE' AND source_id IN
      (SELECT id FROM sales WHERE synced_from_client_id = ?)
    `).get(row.synced_from_client_id);
    if (Number(moves.c) > 1) fail('I1_duplicate_sync_one_move', 0, 'SYNC', row.synced_from_client_id);
  }
}

async function checkAudit(db: any, fail: any) {
  const checks: Array<[string, string, string]> = [
    ['sales', "status != 'CANCELLED'", 'SALE_CREATED'],
    ['refunds', '1=1', 'REFUND_CREATED']
  ];
  for (const [table, where, action] of checks) {
    const rows: any = db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${where}`).get();
    const audit: any = db.prepare('SELECT COUNT(*) AS c FROM audit_log WHERE action = ?').get(action);
    if (Number(rows.c) > 0 && Number(audit.c) === 0) {
      fail('AU1_money_writes_audited', 0, 'AUDIT', `${table}: ${rows.c} rows, ${action} audit rows: ${audit.c}`);
    }
  }
  const purchases: any = db.prepare('SELECT COUNT(*) AS c FROM purchases').get();
  const purchaseAudit: any = db.prepare(
    "SELECT COUNT(*) AS c FROM audit_log WHERE action IN ('PURCHASE_CREATED','CATALOG_V2_PURCHASE_CREATED')"
  ).get();
  if (Number(purchases.c) > 0 && Number(purchaseAudit.c) === 0) {
    fail('AU1_purchases_audited', 0, 'AUDIT', `${purchases.c} purchases, no audit row`);
  }

  const actions: Array<[string, string, string]> = [
    ['customer_payments', 'CUSTOMER_PAYMENT_RECORDED', 'customer payment'],
    ['customer_wallet_transactions', 'CUSTOMER_WALLET_TOP_UP', 'wallet transaction'],
    ['inventory_adjustments', 'INVENTORY_ADJUSTMENT_CREATED', 'inventory adjustment'],
    ['production_orders', 'PRODUCTION_ORDER_COMPLETED', 'production order'],
    ['register_cash_movements', 'REGISTER_CASH_MOVEMENT_CREATED', 'register cash movement']
  ];
  for (const [table, action, label] of actions) {
    const rows: any = table === 'customer_wallet_transactions'
      ? db.prepare("SELECT COUNT(*) AS c FROM customer_wallet_transactions WHERE type = 'TOP_UP' AND id NOT LIKE 'seed-wallet-%'").get()
      : db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get();
    const audit: any = db.prepare('SELECT COUNT(*) AS c FROM audit_log WHERE action = ?').get(action);
    if (Number(rows.c) > 0 && Number(audit.c) === 0) {
      fail('AU1_money_writes_audited', 0, 'AUDIT', `${label}: ${rows.c} rows, no ${action}`);
    }
  }
}

async function checkFiscalOrigin(db: any, fail: any) {
  const levels: any[] = db.prepare('SELECT sku_id, location_id, lot_id, qty, value FROM stock_levels').all();
  const pools: any[] = db.prepare('SELECT sku_id, location_id, lot_id, origin, qty, value FROM stock_origin_levels').all();
  const poolMap = new Map<string, { qty: number; value: number }>();
  for (const pool of pools) {
    const key = `${pool.sku_id}|${pool.location_id}|${pool.lot_id}`;
    const current = poolMap.get(key) || { qty: 0, value: 0 };
    current.qty = Math.round((current.qty + Number(pool.qty || 0)) * 1000) / 1000;
    current.value = Math.round((current.value + Number(pool.value || 0)) * 1000) / 1000;
    poolMap.set(key, current);
  }
  for (const level of levels) {
    const key = `${level.sku_id}|${level.location_id}|${level.lot_id}`;
    const pooled = poolMap.get(key) || { qty: 0, value: 0 };
    if (Math.abs(Number(level.qty) - pooled.qty) > 0.001) {
      fail('M9_origin_qty_reconciles', 0, 'STOCK',
        `${key}: total ${money(level.qty)} != origin ${money(pooled.qty)}`);
      return;
    }
    if (Math.abs(Number(level.value) - pooled.value) > 0.001) {
      fail('M9_origin_value_reconciles', 0, 'STOCK',
        `${key}: total value ${money(level.value)} != origin ${money(pooled.value)}`);
      return;
    }
  }

  const splitRows: any[] = db.prepare(`
    SELECT id, quantity, invoice_qty, libre_qty FROM sale_items
    WHERE ABS(quantity - invoice_qty - libre_qty) > 0.001
  `).all();
  if (splitRows.length > 0) {
    fail('M10_sale_split_reconciles', 0, 'SALE',
      `${splitRows.length} line(s) where quantity != invoice_qty + libre_qty`);
  }

  const invoices: any[] = db.prepare('SELECT * FROM fiscal_invoices').all();
  for (const invoice of invoices) {
    const items: any[] = db.prepare('SELECT * FROM fiscal_invoice_items WHERE invoice_id = ?').all(invoice.id);
    const sources: any[] = db.prepare('SELECT * FROM fiscal_invoice_sources WHERE invoice_id = ?').all(invoice.id);
    const itemsQty = items.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const sourcesQty = sources.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const itemsTtc = items.reduce((sum, row) => sum + Number(row.line_ttc || 0), 0);
    if (Math.abs(itemsQty - sourcesQty) > 0.001) {
      fail('M11_fiscal_invoice_sources', 0, 'INVOICE', `${invoice.invoice_number}: items ${money(itemsQty)} != sources ${money(sourcesQty)}`);
      return;
    }
    if (Math.abs(itemsTtc - Number(invoice.total_ttc || 0)) > 0.001) {
      fail('M11_fiscal_invoice_total', 0, 'INVOICE', `${invoice.invoice_number}: items TTC ${money(itemsTtc)} != header ${money(invoice.total_ttc)}`);
      return;
    }
    const expectedNet = Math.round((Number(invoice.total_ttc || 0) + Number(invoice.timbre_amount || 0) - Number(invoice.vat_retention_paid || 0)) * 1000) / 1000;
    if (Math.abs(expectedNet - Number(invoice.net_to_collect || 0)) > 0.001) {
      fail('M11_fiscal_invoice_net', 0, 'INVOICE', `${invoice.invoice_number}: net ${money(invoice.net_to_collect)} != ${money(expectedNet)}`);
      return;
    }
  }
  const overInvoiced: any[] = db.prepare(`
    SELECT id FROM sale_items WHERE invoiced_qty > invoice_qty + 0.001
  `).all();
  if (overInvoiced.length > 0) {
    fail('M11_invoiced_qty_bounded', 0, 'INVOICE', `${overInvoiced.length} line(s) with invoiced_qty > invoice_qty`);
  }
}

async function checkReports(db: any, fail: any) {
  const sales: any[] = db.prepare(`
    SELECT subtotal_ht, tva_amount, total_ttc, tax_breakdown_json
    FROM sales
    WHERE document_type = 'FACTURE' AND COALESCE(invoice_status, 'NONE') != 'CANCELLED'
  `).all();
  const fiscalInvoices: any[] = db.prepare(`
    SELECT subtotal_ht, tva_amount, total_ttc FROM fiscal_invoices WHERE status = 'ISSUED'
  `).all();
  const salesHt = sales.reduce((sum, row) => sum + m(row.subtotal_ht), 0)
    + fiscalInvoices.reduce((sum, row) => sum + m(row.subtotal_ht), 0);
  const salesVat = sales.reduce((sum, row) => sum + m(row.tva_amount), 0)
    + fiscalInvoices.reduce((sum, row) => sum + m(row.tva_amount), 0);
  // Business dates are Africa/Tunis; the UTC date is still yesterday between
  // 00:00 and 01:00 local and the report would exclude today's rows.
  const today = businessDateISO();
  const vat = await request(app).get(`/api/reports/vat-return?from=${today}&to=${today}`);
  if (vat.status !== 200) {
    fail('M8_vat_return_readable', 0, 'REPORT', `${vat.status} ${JSON.stringify(vat.body)}`);
    return;
  }
  if (m(vat.body.sales.ht) !== salesHt || m(vat.body.sales.vat) !== salesVat) {
    fail('M8_vat_return_reconciles', 0, 'REPORT',
      `sales HT=${money(salesHt)} VAT=${money(salesVat)} report=${JSON.stringify(vat.body.sales)}`);
  }
  const z = await request(app).get('/api/reports/sales-by-register');
  if (z.status !== 200) {
    fail('M8_sales_by_register_readable', 0, 'REPORT', `${z.status}`);
  }
}
