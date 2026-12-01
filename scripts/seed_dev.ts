import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { getInstallSalt, hashSecret } from '../server/routes/auth.js';
import { hashPin } from '../server/services/cashierPin.js';
import { recordStockMove } from '../server/services/stockLedgerService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function seedDevDatabase(targetDbPath?: string) {
  const dbPath = targetDbPath || process.env.DATABASE_PATH || path.join(__dirname, '../data/erp.sqlite');
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // Ensure schema is applied
  const schemaPath = path.join(__dirname, '../server/db/schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schemaSql);

  const now = new Date().toISOString();
  const yesterday = new Date(Date.now() - 86400000).toISOString();
  const twoDaysAgo = new Date(Date.now() - 172800000).toISOString();

  // Settings (Dev PIN: 1234, Dev Master Password: admin123)
  const salt = getInstallSalt(db);
  const devPinHash = hashSecret('1234', salt);
  const devMasterHash = hashSecret('admin123', salt);

  db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES 
    ('pin_hash', ?), 
    ('is_locked', 'false'), 
    ('master_password_hash', ?),
    ('is_auth_configured', 'true'),
    ('shop_name', 'Mon Entreprise'),
    ('shop_address', 'Zone Industrielle Charguia II, Tunis'),
    ('shop_phone', '+216 71 234 567'),
    ('tax_id', '1234567/R/A/M/000'),
    ('business_preset', 'MANUFACTURING'),
    ('modules_configured', '1'),
    ('enabled_modules', '["manufacturing","containers","management_reporting","commercial_paper","online_ordering","tej_withholding","reseller"]'),
    ('auth_failed_attempts', '0'),
    ('auth_locked_until', ''),
    ('seeded_cashiers_disabled_2026_11', '1')
  `).run(devPinHash, devMasterHash);

  // Dev-only explicit cashiers. Production never seeds these; the setup route
  // creates the first ADMIN cashier from the owner's chosen PIN.
  const insertDevCashier = db.prepare(`
    INSERT INTO cashiers (id, name, pin, role, active, created_at)
    VALUES (?, ?, ?, ?, 1, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      pin = excluded.pin,
      role = excluded.role,
      active = 1
  `);
  insertDevCashier.run('cashier-1', 'Caissier Principal', hashPin('1234'), 'CASHIER', now);
  insertDevCashier.run('cashier-admin', 'Administrateur', hashPin('0000'), 'ADMIN', now);

  // Categories
  const categories = [
    { id: 'cat-detergents', name: 'Détergents & Nettoyants' },
    { id: 'cat-hygiene', name: 'Hygiène & Soins' },
    { id: 'cat-auto', name: 'Lavage & Auto' },
    { id: 'cat-resale-goods', name: 'Articles de Revente' },
  ];
  for (const c of categories) {
    db.prepare(`
      INSERT INTO categories (id, name, type, created_at)
      VALUES (?, ?, 'PRODUCT', ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, type = excluded.type
    `).run(c.id, c.name, now);
  }

  // Containers
  const containers = [
    { id: 'ct-1', name: 'Bidon Plastique 5L Renforcé', capacity: 5.0, stock: 120 },
    { id: 'ct-2', name: 'Fût Plastique Bleu 20L avec Robinet', capacity: 20.0, stock: 45 },
    { id: 'ct-3', name: 'Fût Métallique Industriel 200L', capacity: 200.0, stock: 12 },
  ];
  for (const ct of containers) {
    db.prepare(`
      INSERT INTO container_types (id, name, capacity_liters, stock_quantity, active, created_at)
      VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        capacity_liters = excluded.capacity_liters,
        stock_quantity = excluded.stock_quantity,
        active = 1
    `).run(ct.id, ct.name, ct.capacity, ct.stock, now);
  }

  // Product models are created with their SKUs below.

  // 40 Realistic Products
  const productList = [
    { id: 'prod-01', fam: 'fam-javel', name: 'Javel Parfumée Citron Frais 1.5L Flacon Ergonomique', size: '1.5L', bar: '619100000001', stock: 150, low: 20, cost: 1.200, retail: 2.400, wholesale: 2.000, ct: null },
    { id: 'prod-02', fam: 'fam-javel', name: 'Eau de Javel Désinfectante Concentrée 12° Bidon 5L', size: '5L', bar: '619100000002', stock: 85, low: 15, cost: 3.100, retail: 5.800, wholesale: 4.900, ct: 'ct-1' },
    { id: 'prod-03', fam: 'fam-javel', name: 'Eau de Javel Industrielle 18° Fût Plastique 20L', size: '20L', bar: '619100000003', stock: 25, low: 5, cost: 12.000, retail: 22.500, wholesale: 19.000, ct: 'ct-2' },
    { id: 'prod-04', fam: 'fam-javel', name: 'Gel Javel Épais Surpuissant Océan Flacon Canard 750ml', size: '750ml', bar: '619100000004', stock: 60, low: 10, cost: 1.800, retail: 3.200, wholesale: 2.700, ct: null },
    { id: 'prod-05', fam: 'fam-vaisselle', name: 'Liquide Vaisselle Extra Dégraissant Pomme Verte 1L', size: '1L', bar: '619100000005', stock: 110, low: 20, cost: 1.500, retail: 3.100, wholesale: 2.600, ct: null },
    { id: 'prod-06', fam: 'fam-vaisselle', name: 'Liquide Vaisselle Concentré Citron Vert Antibactérien 1L', size: '1L', bar: '619100000006', stock: 95, low: 20, cost: 1.550, retail: 3.200, wholesale: 2.650, ct: null },
    { id: 'prod-07', fam: 'fam-vaisselle', name: 'Liquide Vaisselle Formule Pro Économique Bidon 5L', size: '5L', bar: '619100000007', stock: 45, low: 10, cost: 5.200, retail: 9.800, wholesale: 8.200, ct: 'ct-1' },
    { id: 'prod-08', fam: 'fam-vaisselle', name: 'Liquide Vaisselle Restauration Collective Fût 20L', size: '20L', bar: '619100000008', stock: 18, low: 5, cost: 18.000, retail: 34.000, wholesale: 29.500, ct: 'ct-2' },
    { id: 'prod-09', fam: 'fam-sol', name: 'Nettoyant Sols Fraîcheur Lavande Sauvage 1L Flacon', size: '1L', bar: '619100000009', stock: 130, low: 25, cost: 1.400, retail: 2.900, wholesale: 2.400, ct: null },
    { id: 'prod-10', fam: 'fam-sol', name: 'Nettoyant Désinfectant Pin Sylvestre Sol & Carrelage 5L', size: '5L', bar: '619100000010', stock: 55, low: 10, cost: 4.800, retail: 9.200, wholesale: 7.800, ct: 'ct-1' },
    { id: 'prod-11', fam: 'fam-sol', name: 'Nettoyant Brillance Marbre & Céramique Jasmin 1L', size: '1L', bar: '619100000011', stock: 80, low: 15, cost: 1.700, retail: 3.500, wholesale: 2.950, ct: null },
    { id: 'prod-12', fam: 'fam-sol', name: 'Dégraissant Sols Ateliers & Garages Super Décapant 20L', size: '20L', bar: '619100000012', stock: 14, low: 4, cost: 24.000, retail: 45.000, wholesale: 38.000, ct: 'ct-2' },
    { id: 'prod-13', fam: 'fam-lessive', name: 'Lessive Liquide Concentrée Textile Fleur de Coton 3L', size: '3L', bar: '619100000013', stock: 75, low: 15, cost: 6.500, retail: 12.800, wholesale: 10.900, ct: null },
    { id: 'prod-14', fam: 'fam-lessive', name: 'Lessive Liquide Spéciale Linge Noir & Couleurs 1.5L', size: '1.5L', bar: '619100000014', stock: 40, low: 10, cost: 3.800, retail: 7.500, wholesale: 6.200, ct: null },
    { id: 'prod-15', fam: 'fam-lessive', name: 'Assouplissant Textile Soin & Parfum Orchidée 2L', size: '2L', bar: '619100000015', stock: 65, low: 12, cost: 3.200, retail: 6.400, wholesale: 5.300, ct: null },
    { id: 'prod-16', fam: 'fam-lessive', name: 'Lessive Poudre Atomisée Sac Polypropylène 10kg', size: '10kg', bar: '619100000016', stock: 35, low: 8, cost: 14.500, retail: 26.000, wholesale: 22.500, ct: null },
    { id: 'prod-17', fam: 'fam-savon', name: 'Savon Liquide Mains Aloe Vera & Glycérine Végétale 500ml', size: '500ml', bar: '619100000017', stock: 140, low: 25, cost: 1.100, retail: 2.500, wholesale: 2.050, ct: null },
    { id: 'prod-18', fam: 'fam-savon', name: 'Recharge Savon Mains Antibactérien Amande Douce 1L', size: '1L', bar: '619100000018', stock: 90, low: 20, cost: 1.600, retail: 3.400, wholesale: 2.800, ct: null },
    { id: 'prod-19', fam: 'fam-savon', name: 'Savon Mains Crème Lavante Professionnelle Bidon 5L', size: '5L', bar: '619100000019', stock: 40, low: 10, cost: 6.200, retail: 11.500, wholesale: 9.800, ct: 'ct-1' },
    { id: 'prod-20', fam: 'fam-gel-hydro', name: 'Gel Hydroalcoolique 70% Flacon Pompe Hygiénique 500ml', size: '500ml', bar: '619100000020', stock: 120, low: 20, cost: 2.100, retail: 4.500, wholesale: 3.700, ct: null },
    { id: 'prod-21', fam: 'fam-gel-hydro', name: 'Solution Hydroalcoolique Antiseptique Bidon 5L', size: '5L', bar: '619100000021', stock: 30, low: 8, cost: 15.000, retail: 28.000, wholesale: 24.000, ct: 'ct-1' },
    { id: 'prod-22', fam: 'fam-auto', name: 'Shampoing Carrosserie Lustrant Anti-Statique 1L', size: '1L', bar: '619100000022', stock: 70, low: 15, cost: 2.200, retail: 4.800, wholesale: 3.900, ct: null },
    { id: 'prod-23', fam: 'fam-auto', name: 'Mousse Active Lavage Haute Pression Station Bidon 5L', size: '5L', bar: '619100000023', stock: 35, low: 10, cost: 7.800, retail: 15.500, wholesale: 13.000, ct: 'ct-1' },
    { id: 'prod-24', fam: 'fam-auto', name: 'Rénovateur Pneus & Plastiques Extérieurs Brillance 500ml', size: '500ml', bar: '619100000024', stock: 50, low: 10, cost: 2.900, retail: 6.200, wholesale: 5.100, ct: null },
    { id: 'prod-25', fam: 'fam-auto', name: 'Lave-Glace Démoustiquant Toutes Saisons Sécurité 3L', size: '3L', bar: '619100000025', stock: 85, low: 15, cost: 2.400, retail: 5.000, wholesale: 4.100, ct: null },
    { id: 'prod-26', fam: 'fam-vitres', name: 'Nettoyant Vitres & Glaces Vaporisateur Pistolet 750ml', size: '750ml', bar: '619100000026', stock: 95, low: 20, cost: 1.300, retail: 2.800, wholesale: 2.300, ct: null },
    { id: 'prod-27', fam: 'fam-vitres', name: 'Recharge Nettoyant Vitres Sans Traces Brillant 1.5L', size: '1.5L', bar: '619100000027', stock: 65, low: 15, cost: 1.600, retail: 3.300, wholesale: 2.750, ct: null },
    { id: 'prod-28', fam: 'fam-vitres', name: 'Nettoyant Vitres Concentré Baies Vitrées Bidon 5L', size: '5L', bar: '619100000028', stock: 28, low: 8, cost: 4.500, retail: 8.900, wholesale: 7.500, ct: 'ct-1' },
    { id: 'prod-29', fam: 'fam-wc', name: 'Gel Détartrant WC Triple Action Désinfectant 750ml', size: '750ml', bar: '619100000029', stock: 80, low: 15, cost: 1.750, retail: 3.600, wholesale: 3.000, ct: null },
    { id: 'prod-30', fam: 'fam-wc', name: 'Bloc Cuve WC Nettoyant & Parfumé Bleu Pack de 3', size: '3 pcs', bar: '619100000030', stock: 110, low: 25, cost: 1.200, retail: 2.600, wholesale: 2.100, ct: null },
    { id: 'prod-31', fam: 'fam-wc', name: 'Acide Chlorhydrique Technique Décapant Émail 1L', size: '1L', bar: '619100000031', stock: 60, low: 12, cost: 1.100, retail: 2.200, wholesale: 1.800, ct: null },
    { id: 'prod-32', fam: 'fam-degraissant', name: 'Dégraissant Puissant Fours & Plaques Spray 750ml', size: '750ml', bar: '619100000032', stock: 75, low: 15, cost: 2.100, retail: 4.600, wholesale: 3.800, ct: null },
    { id: 'prod-33', fam: 'fam-degraissant', name: 'Solvant Dégraissant Industriel Métaux Bidon 5L', size: '5L', bar: '619100000033', stock: 22, low: 6, cost: 8.500, retail: 16.800, wholesale: 14.000, ct: 'ct-1' },
    { id: 'prod-34', fam: 'fam-degraissant', name: 'Nettoyant Désincrustant Friteuses & Hottes Pro 1L', size: '1L', bar: '619100000034', stock: 48, low: 10, cost: 2.800, retail: 5.900, wholesale: 4.900, ct: null },
    { id: 'prod-35', fam: 'fam-javel', name: 'Pastilles de Chlore Effervescentes Boîte de 40', size: '40 pcs', bar: '619100000035', stock: 50, low: 10, cost: 3.000, retail: 6.500, wholesale: 5.400, ct: null },
    { id: 'prod-36', fam: 'fam-sol', name: 'Cire Lustrante Auto-Brillante Sols et Faïences 1L', size: '1L', bar: '619100000036', stock: 38, low: 8, cost: 2.700, retail: 5.800, wholesale: 4.700, ct: null },
    { id: 'prod-37', fam: 'fam-sol', name: 'Désodorisant Surodorant Concentré Fraise des Bois 1L', size: '1L', bar: '619100000037', stock: 45, low: 10, cost: 3.500, retail: 7.200, wholesale: 6.000, ct: null },
    { id: 'prod-38', fam: 'fam-savon', name: 'Savon Noir Liquide Végétal Naturel Multi-Usages 1L', size: '1L', bar: '619100000038', stock: 52, low: 10, cost: 2.000, retail: 4.200, wholesale: 3.500, ct: null },
    { id: 'prod-39', fam: 'fam-lessive', name: 'Eau Déminéralisée Purete Supérieure Fer & Vapeur 5L', size: '5L', bar: '619100000039', stock: 90, low: 20, cost: 1.000, retail: 2.300, wholesale: 1.900, ct: 'ct-1' },
    { id: 'prod-40', fam: 'fam-auto', name: 'Dégoudronnant Rapide Sécurité Carrosserie Spray 500ml', size: '500ml', bar: '619100000040', stock: 0, low: 10, cost: 3.400, retail: 7.000, wholesale: 5.900, ct: null },
  ];

  const categoryByFamily: Record<string, string> = {
    'fam-javel': 'cat-detergents',
    'fam-vaisselle': 'cat-detergents',
    'fam-sol': 'cat-detergents',
    'fam-lessive': 'cat-detergents',
    'fam-savon': 'cat-hygiene',
    'fam-gel-hydro': 'cat-hygiene',
    'fam-auto': 'cat-auto',
    'fam-vitres': 'cat-detergents',
    'fam-wc': 'cat-detergents',
    'fam-degraissant': 'cat-detergents'
  };
  for (const p of productList) {
    db.prepare(`
      INSERT INTO products (id, name, category_id, item_type, stock_role, active, created_at, updated_at)
      VALUES (?, ?, ?, 'SIMPLE', 'FINISHED', 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        category_id = excluded.category_id,
        active = 1,
        updated_at = excluded.updated_at
    `).run(p.id, p.name, categoryByFamily[p.fam] || 'cat-detergents', now, now);

    db.prepare(`
      INSERT INTO skus (
        id, product_id, code, name, variant_label, variant_key, base_uom,
        quantity_precision, container_type_id, track_stock, is_sellable,
        stock_policy, track_lots, min_stock, retail_price, wholesale_price,
        cost_reference, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'default', 'pc', 0, ?, 1, 1, 'ALLOW_NEGATIVE', 0, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        variant_label = excluded.variant_label,
        container_type_id = excluded.container_type_id,
        min_stock = excluded.min_stock,
        retail_price = excluded.retail_price,
        wholesale_price = excluded.wholesale_price,
        cost_reference = excluded.cost_reference,
        active = 1,
        updated_at = excluded.updated_at
    `).run(p.id, p.id, p.bar || `SKU-${p.id}`, p.name, p.size, p.ct, p.low, p.retail, p.wholesale, p.cost, now, now);

    db.prepare(`
      INSERT INTO sku_uoms (id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale, retail_price_override, wholesale_price_override, created_at)
      VALUES (?, ?, 'pc', 1, 0, 1, NULL, NULL, ?)
      ON CONFLICT(id) DO UPDATE SET factor_to_base = 1
    `).run(`uom-base-${p.id}`, p.id, now);

    if (p.bar) {
      db.prepare(`
        INSERT INTO barcodes (id, sku_id, sku_uom_id, barcode, barcode_type, is_primary, created_at)
        VALUES (?, ?, ?, ?, 'EAN', 1, ?)
        ON CONFLICT(barcode) DO NOTHING
      `).run(`bc-${p.id}`, p.id, `uom-base-${p.id}`, p.bar, now);
    }

    if (p.stock > 0) {
      recordStockMove(db, {
        skuId: p.id,
        qtyBase: p.stock,
        unitCost: p.cost,
        moveType: 'OPENING',
        idempotencyKey: `seed-dev:opening:${p.id}`
      });
    }
  }

  // Pack UoMs
  const packs = [
    { id: 'pack-1-6', sku: 'prod-01', label: 'Carton de 6 bouteilles', mult: 6, price: 13.5, bar: '619100000001-6' },
    { id: 'pack-1-12', sku: 'prod-01', label: 'Carton de 12 bouteilles', mult: 12, price: 26.0, bar: '619100000001-12' },
    { id: 'pack-5-12', sku: 'prod-05', label: 'Carton de 12 bidons 1L', mult: 12, price: 35.0, bar: '619100000005-12' }
  ];
  for (const ps of packs) {
    db.prepare(`
      INSERT INTO sku_uoms (id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale, retail_price_override, wholesale_price_override, created_at)
      VALUES (?, ?, ?, ?, 0, 1, ?, NULL, ?)
      ON CONFLICT(id) DO UPDATE SET
        sku_id = excluded.sku_id,
        uom = excluded.uom,
        factor_to_base = excluded.factor_to_base,
        retail_price_override = excluded.retail_price_override
    `).run(ps.id, ps.sku, ps.label, ps.mult, ps.price, now);
    db.prepare(`
      INSERT INTO barcodes (id, sku_id, sku_uom_id, barcode, barcode_type, is_primary, created_at)
      VALUES (?, ?, ?, ?, 'INTERNAL', 0, ?)
      ON CONFLICT(barcode) DO NOTHING
    `).run(`bc-${ps.id}`, ps.sku, ps.id, ps.bar, now);
  }

  // Customers
  const customersList = [
    { id: 'cust-1', name: 'Grossiste Ben Salem & Frères', phone: '+216 71 234 567', addr: 'Zone Industrielle Charguia II, Tunis', type: 'RESELLER', discount: 15.0, wallet: 0.0 },
    { id: 'cust-2', name: 'Mme Amel Trabelsi', phone: '+216 98 765 432', addr: '14 Rue Ibn Khaldoun, La Marsa', type: 'RETAIL', discount: 0.0, wallet: 45.000 },
    { id: 'cust-3', name: 'Mohamed Ali Ben Amor', phone: '+216 55 112 233', addr: 'Cité Ennasr 2, Ariana', type: 'RETAIL', discount: 0.0, wallet: 0.0 },
    { id: 'cust-4', name: 'Supérette El Baraka (M. Slim)', phone: '+216 72 345 678', addr: 'Avenue Habib Bourguiba, Nabeul', type: 'WHOLESALE', discount: 0.0, wallet: 12.500 },
    { id: 'cust-5', name: 'Société Propreté Plus SARL', phone: '+216 73 456 789', addr: 'Route de Ceinture, Sousse', type: 'WHOLESALE', discount: 0.0, wallet: 0.0 },
    { id: 'cust-6', name: 'Café Restaurant Le Jasmin', phone: '+216 97 889 900', addr: 'Port de Plaisance, Hammamet', type: 'RETAIL', discount: 0.0, wallet: 0.0 },
  ];

  for (const c of customersList) {
    db.prepare(`
      INSERT INTO customers (id, name, phone, address, type, reseller_discount_percent, wallet_balance, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        phone = excluded.phone,
        address = excluded.address,
        type = excluded.type,
        reseller_discount_percent = excluded.reseller_discount_percent,
        wallet_balance = excluded.wallet_balance,
        active = 1,
        updated_at = excluded.updated_at
    `).run(c.id, c.name, c.phone, c.addr, c.type, c.discount, c.wallet, now, now);
  }

  // Debt ticket
  db.prepare(`
    INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, sale_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES ('ticket-debt-1', 'CR-202610-001', 'cust-1', NULL, ?, 450.000, 280.000, 'PARTIALLY_PAID', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      ticket_number = excluded.ticket_number,
      customer_id = excluded.customer_id,
      total_amount = excluded.total_amount,
      remaining_amount = excluded.remaining_amount,
      status = excluded.status,
      updated_at = excluded.updated_at
  `).run(yesterday, yesterday, now);

  // Suppliers & Purchases
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, address, active, created_at, updated_at)
    VALUES 
      ('sup-1', 'Fournisseur Plastique & Emballage Tunis', '+216 71 888 999', 'Z.I. Ben Arous', 1, ?, ?),
      ('sup-2', 'Chimie Industrielle Du Sud Sfax', '+216 74 222 333', 'Route de Gabès km 3, Sfax', 1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      phone = excluded.phone,
      address = excluded.address,
      active = 1,
      updated_at = excluded.updated_at
  `).run(now, now, now, now);

  db.prepare(`
    INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, notes, created_at)
    VALUES ('pur-1', 'ACH-202610-001', 'sup-1', ?, 1200.000, 'CREDIT', 'Facture emballages bidons 5L et fûts 20L', ?)
    ON CONFLICT(id) DO UPDATE SET
      purchase_number = excluded.purchase_number,
      supplier_id = excluded.supplier_id,
      date = excluded.date,
      total_amount = excluded.total_amount,
      payment_status = excluded.payment_status,
      notes = excluded.notes
  `).run(yesterday, yesterday);

  db.prepare(`
    INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES ('sup-ticket-1', 'DET-FOURN-001', 'sup-1', 'pur-1', ?, 1200.000, 600.000, 'PARTIALLY_PAID', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      ticket_number = excluded.ticket_number,
      supplier_id = excluded.supplier_id,
      purchase_id = excluded.purchase_id,
      total_amount = excluded.total_amount,
      remaining_amount = excluded.remaining_amount,
      status = excluded.status,
      updated_at = excluded.updated_at
  `).run(yesterday, yesterday, now);

  // Raw-material SKUs
  const materials = [
    { id: 'mat-1', name: 'Tensioactif SLES 70% Sulfat', unit: 'kg', stock: 450, cost: 3.8, low: 50 },
    { id: 'mat-2', name: 'Parfum Citron Concentré Huileux', unit: 'L', stock: 28, cost: 42, low: 5 },
    { id: 'mat-3', name: 'Flacon PEHD Blanc 1L avec Poignée', unit: 'pc', stock: 1200, cost: 0.45, low: 200 },
    { id: 'mat-4', name: 'Bouchon Sécurité Enfant 28mm Rouge', unit: 'pc', stock: 2500, cost: 0.08, low: 500 }
  ];
  for (const material of materials) {
    db.prepare(`
      INSERT INTO products (id, name, item_type, stock_role, active, created_at, updated_at)
      VALUES (?, ?, 'SIMPLE', 'RAW_MATERIAL', 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, stock_role = 'RAW_MATERIAL', active = 1, updated_at = excluded.updated_at
    `).run(material.id, material.name, now, now);
    db.prepare(`
      INSERT INTO skus (
        id, product_id, code, name, variant_key, base_uom, quantity_precision,
        track_stock, is_sellable, stock_policy, track_lots, min_stock,
        retail_price, wholesale_price, cost_reference, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'default', ?, 3, 1, 0, 'ALLOW_NEGATIVE', 0, ?, 0, 0, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, base_uom = excluded.base_uom, min_stock = excluded.min_stock, cost_reference = excluded.cost_reference, active = 1, updated_at = excluded.updated_at
    `).run(material.id, material.id, `SKU-${material.id}`, material.name, material.unit, material.low, material.cost, now, now);
    db.prepare(`
      INSERT INTO sku_uoms (id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale, created_at)
      VALUES (?, ?, ?, 1, 1, 0, ?)
      ON CONFLICT(id) DO UPDATE SET factor_to_base = 1
    `).run(`uom-base-${material.id}`, material.id, material.unit, now);
    if (material.stock > 0) {
      recordStockMove(db, {
        skuId: material.id, qtyBase: material.stock, unitCost: material.cost,
        moveType: 'OPENING', idempotencyKey: `seed-dev:opening:${material.id}`
      });
    }
  }

  db.prepare(`
    INSERT INTO boms (id, output_sku_id, output_qty, version, active, created_at, updated_at)
    VALUES ('bom-prod-05', 'prod-05', 1, 1, 1, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `).run(now, now);
  for (const line of [
    { id: 'mat-1', qty: 0.1 },
    { id: 'mat-3', qty: 1 },
    { id: 'mat-4', qty: 1 }
  ]) {
    db.prepare(`
      INSERT INTO bom_lines (id, bom_id, component_sku_id, qty_base, loss_pct)
      VALUES (?, 'bom-prod-05', ?, ?, 0)
      ON CONFLICT(id) DO NOTHING
    `).run(`bl-prod-05-${line.id}`, line.id, line.qty);
  }

  // Register Sessions (Closed session from yesterday, and 1 open session)
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, closed_at, counted_cash, expected_cash, difference, status, notes)
    VALUES ('sess-closed-1', 'SESS-20261009-001', 'Countertop', ?, 200.000, ?, 480.000, 480.000, 0.000, 'CLOSED', 'Session clôturée avec succès')
    ON CONFLICT(id) DO UPDATE SET
      session_number = excluded.session_number,
      counter_name = excluded.counter_name,
      opened_at = excluded.opened_at,
      opening_cash = excluded.opening_cash,
      closed_at = excluded.closed_at,
      counted_cash = excluded.counted_cash,
      expected_cash = excluded.expected_cash,
      difference = excluded.difference,
      status = excluded.status,
      notes = excluded.notes
  `).run(yesterday, yesterday);

  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, closed_at, counted_cash, expected_cash, difference, status, notes)
    VALUES ('sess-counter-1', 'SESS-20261010-001', 'Countertop', ?, 150.000, NULL, NULL, 150.000, 0, 'OPEN', 'Ouverture caisse comptoir')
    ON CONFLICT(id) DO UPDATE SET
      session_number = excluded.session_number,
      counter_name = excluded.counter_name,
      opened_at = excluded.opened_at,
      opening_cash = excluded.opening_cash,
      expected_cash = excluded.expected_cash,
      status = excluded.status,
      notes = excluded.notes
  `).run(now);

  // Cash movements
  db.prepare(`
    INSERT INTO register_cash_movements (id, session_id, date, type, amount, reason, created_at)
    VALUES 
      ('mov-1', 'sess-counter-1', ?, 'CASH_IN', 50.000, 'Appoint monnaie supplémentaire', ?),
      ('mov-2', 'sess-counter-1', ?, 'CASH_OUT', 20.000, 'Achat fournitures d entretien', ?)
    ON CONFLICT(id) DO UPDATE SET
      session_id = excluded.session_id,
      date = excluded.date,
      type = excluded.type,
      amount = excluded.amount,
      reason = excluded.reason
  `).run(now, now, now, now);

  // Completed Sales across past 3 days for rich reports
  const salesData = [
    { id: 'sale-1', rec: 'REC-20261008-0001', sess: 'sess-closed-1', cust: 'cust-1', date: twoDaysAgo, total: 120.000, cash: 120.000, wallet: 0, credit: 0 },
    { id: 'sale-2', rec: 'REC-20261009-0001', sess: 'sess-closed-1', cust: 'cust-2', date: yesterday, total: 65.500, cash: 20.500, wallet: 45.000, credit: 0 },
    { id: 'sale-3', rec: 'REC-20261009-0002', sess: 'sess-closed-1', cust: 'cust-4', date: yesterday, total: 240.000, cash: 100.000, wallet: 0, credit: 140.000 },
    { id: 'sale-4', rec: 'REC-20261010-0001', sess: 'sess-counter-1', cust: 'cust-3', date: now, total: 45.200, cash: 45.200, wallet: 0, credit: 0 },
  ];

  for (const s of salesData) {
    db.prepare(`
      INSERT INTO sales (id, receipt_number, session_id, date, customer_id, subtotal_ht, tva_rate, tva_amount, total_ttc, total_discount, cash_paid, wallet_paid, credit_amount, change_given, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0.19, ?, ?, 0, ?, ?, ?, 0, 'COMPLETED', ?)
      ON CONFLICT(id) DO UPDATE SET
        receipt_number = excluded.receipt_number,
        session_id = excluded.session_id,
        date = excluded.date,
        customer_id = excluded.customer_id,
        subtotal_ht = excluded.subtotal_ht,
        tva_amount = excluded.tva_amount,
        total_ttc = excluded.total_ttc,
        cash_paid = excluded.cash_paid,
        wallet_paid = excluded.wallet_paid,
        credit_amount = excluded.credit_amount,
        status = excluded.status
    `).run(
      s.id, s.rec, s.sess, s.date, s.cust,
      s.total, 0, s.total,
      s.cash, s.wallet, s.credit, s.date
    );
  }

  // Sale items
  db.prepare(`
    INSERT INTO sale_items (id, sale_id, sku_id, is_quick_add, quick_add_name, uom_id, pack_multiplier, quantity, quantity_refunded, base_stock_deducted, unit_price, catalog_unit_price, discount_amount, line_total)
    VALUES 
      ('si-1', 'sale-1', 'prod-01', 0, NULL, NULL, 1, 5, 0, 5, 2.400, 2.400, 0, 12.000),
      ('si-2', 'sale-1', 'prod-02', 0, NULL, NULL, 1, 10, 0, 10, 5.800, 5.800, 0, 58.000),
      ('si-3', 'sale-2', 'prod-05', 0, NULL, NULL, 1, 10, 0, 10, 3.100, 3.100, 0, 31.000),
      ('si-4', 'sale-3', 'prod-07', 0, NULL, NULL, 1, 20, 0, 20, 9.800, 9.800, 0, 196.000),
      ('si-5', 'sale-4', 'prod-09', 0, NULL, NULL, 1, 10, 0, 10, 2.900, 2.900, 0, 29.000)
    ON CONFLICT(id) DO UPDATE SET
      sale_id = excluded.sale_id,
      sku_id = excluded.sku_id,
      quantity = excluded.quantity,
      unit_price = excluded.unit_price,
      line_total = excluded.line_total
  `).run();

  // Delivery Note
  db.prepare(`
    INSERT INTO delivery_notes (id, sale_id, number, created_at)
    VALUES ('dn-1', 'sale-1', 'BL-202610-0001', ?)
    ON CONFLICT(id) DO UPDATE SET
      sale_id = excluded.sale_id,
      number = excluded.number
  `).run(twoDaysAgo);

  db.close();
  console.log(`[SeedDev] Successfully populated database at: ${dbPath}`);
}

if (process.argv[1] && (process.argv[1].endsWith('seed_dev.ts') || process.argv[1].endsWith('seed_dev.js'))) {
  seedDevDatabase();
}
