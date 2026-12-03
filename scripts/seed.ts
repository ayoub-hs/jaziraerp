import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { recordStockMove } from '../server/services/stockLedgerService.js';
import { createProductModel } from '../server/services/catalogV2Service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function seed(dbPath: string = path.join(__dirname, '../data/erp.sqlite')) {
  console.log(`[Seed] Opening database at: ${dbPath}`);
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 10000');

  const now = new Date().toISOString();
  const yesterday = new Date(Date.now() - 86400000).toISOString();

  const runSeeding = db.transaction(() => {
    // 1. Settings (Only shop details, NEVER touch auth hashes/salt/lock status)
    const setShopSetting = db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
      WHERE key IN ('shop_name', 'shop_subtitle', 'shop_address', 'shop_phone', 'tax_id', 'business_preset', 'modules_configured', 'enabled_modules')
    `);
    setShopSetting.run('shop_name', 'Mon Entreprise');
    setShopSetting.run('shop_subtitle', 'Fabrication & Distribution de Produits d\'Entretien & Hygiène');
    setShopSetting.run('shop_address', 'Route El May - Midoun Km 1.5, El May, Djerba');
    setShopSetting.run('shop_phone', '+216 75 000 000');
    setShopSetting.run('tax_id', '1234567/R/A/M/000');
    setShopSetting.run('business_preset', 'MANUFACTURING');
    setShopSetting.run('modules_configured', '1');
    setShopSetting.run(
      'enabled_modules',
      JSON.stringify([
        'manufacturing',
        'containers',
        'management_reporting',
        'commercial_paper',
        'online_ordering',
        'tej_withholding',
        'reseller'
      ])
    );

    // 2. Categories
    const categories = [
      { id: 'cat-detergents', name: 'Détergents & Nettoyants' },
      { id: 'cat-hygiene', name: 'Hygiène & Soins' },
      { id: 'cat-auto', name: 'Lavage & Auto' },
      { id: 'cat-resale-goods', name: 'Articles de Revente' },
      { id: 'cat-stationery', name: 'Papeterie' },
      { id: 'cat-school', name: 'Fournitures Scolaires' },
      { id: 'cat-books', name: 'Livres & Manuels' },
      { id: 'cat-office', name: 'Bureautique' },
      { id: 'cat-services', name: 'Services Copie/Impression' },
    ];
    for (const c of categories) {
      db.prepare(`
        INSERT INTO categories (id, name, type, created_at)
        VALUES (?, ?, 'PRODUCT', ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name
      `).run(c.id, c.name, now);
    }

    // 3. Container Types
    const containers = [
      { id: 'ct-1', name: 'Bidon Plastique 5L Renforcé', capacity: 5.0, stock: 120 },
      { id: 'ct-2', name: 'Fût Plastique Bleu 20L avec Robinet', capacity: 20.0, stock: 45 },
      { id: 'ct-3', name: 'Fût Métallique Industriel 200L', capacity: 200.0, stock: 12 },
      { id: 'ct-4', name: 'Bouteille Plastique 1L Réutilisable', capacity: 1.0, stock: 250 },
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

    // 4. Suppliers
    const suppliers = [
      { id: 'sup-1', name: 'Fournisseur Plastique & Emballage Tunis', phone: '+216 71 888 999', address: 'Z.I. Ben Arous, Tunis' },
      { id: 'sup-2', name: 'Chimie Industrielle Du Sud Sfax', phone: '+216 74 222 333', address: 'Route de Gabès km 3, Sfax' },
      { id: 'sup-3', name: 'Djerba Distribution & Négoce', phone: '+216 75 654 321', address: 'Zone Artisanale, Houmt Souk, Djerba' },
    ];
    for (const s of suppliers) {
      db.prepare(`
        INSERT INTO suppliers (id, name, phone, address, active, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          phone = excluded.phone,
          address = excluded.address,
          active = 1,
          updated_at = excluded.updated_at
      `).run(s.id, s.name, s.phone, s.address, now, now);
    }

    // 5. Raw Materials
    const rawMaterials = [
      { id: 'mat-1', name: 'Tensioactif SLES 70% Sulfat', cat: 'surfactant', unit: 'kg', stock: 450.0, sup: 'sup-2', cost: 3.800, low: 50.0 },
      { id: 'mat-2', name: 'Acide Sulfonique LABSA 96%', cat: 'surfactant', unit: 'kg', stock: 380.0, sup: 'sup-2', cost: 4.500, low: 40.0 },
      { id: 'mat-3', name: 'Soude Caustique Liquide 50%', cat: 'chemical', unit: 'kg', stock: 200.0, sup: 'sup-2', cost: 1.800, low: 30.0 },
      { id: 'mat-4', name: 'Parfum Citron Concentré Huileux', cat: 'fragrance', unit: 'L', stock: 28.0, sup: 'sup-2', cost: 42.000, low: 5.0 },
      { id: 'mat-5', name: 'Parfum Lavande Sauvage Méditerranée', cat: 'fragrance', unit: 'L', stock: 18.0, sup: 'sup-2', cost: 38.000, low: 4.0 },
      { id: 'mat-6', name: 'Flacon PEHD Blanc 1L avec Poignée', cat: 'bottle', unit: 'pcs', stock: 1200.0, sup: 'sup-1', cost: 0.450, low: 200.0 },
      { id: 'mat-7', name: 'Bidon PEHD 5L Naturel Épais', cat: 'bottle', unit: 'pcs', stock: 450.0, sup: 'sup-1', cost: 1.200, low: 80.0 },
      { id: 'mat-8', name: 'Bouchon Sécurité Enfant 28mm Rouge', cat: 'cap', unit: 'pcs', stock: 2500.0, sup: 'sup-1', cost: 0.080, low: 500.0 },
      { id: 'mat-9', name: 'Étiquette Autocollante Vinyle 1L', cat: 'label', unit: 'pcs', stock: 3000.0, sup: 'sup-1', cost: 0.070, low: 500.0 },
    ];
    for (const m of rawMaterials) {
      db.prepare(`
        INSERT INTO products (id, name, category_id, item_type, stock_role, active, created_at, updated_at)
        VALUES (?, ?, NULL, 'SIMPLE', 'RAW_MATERIAL', 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          stock_role = 'RAW_MATERIAL',
          active = 1,
          updated_at = excluded.updated_at
      `).run(m.id, m.name, now, now);
      db.prepare(`
        INSERT INTO skus (
          id, product_id, code, name, variant_label, variant_key, base_uom,
          quantity_precision, track_stock, is_sellable, stock_policy, track_lots,
          min_stock, retail_price, wholesale_price, cost_reference, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, 'default', ?, 3, 1, 0, 'ALLOW_NEGATIVE', 0, ?, 0, 0, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          base_uom = excluded.base_uom,
          min_stock = excluded.min_stock,
          cost_reference = excluded.cost_reference,
          active = 1,
          updated_at = excluded.updated_at
      `).run(m.id, m.id, `SKU-${m.id}`, m.name, m.unit, m.low, m.cost, now, now);
      db.prepare(`
        INSERT INTO sku_uoms (id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale, retail_price_override, wholesale_price_override, created_at)
        VALUES (?, ?, ?, 1, 1, 0, NULL, NULL, ?)
        ON CONFLICT(id) DO UPDATE SET factor_to_base = 1
      `).run(`uom-base-${m.id}`, m.id, m.unit, now);
      if (m.stock > 0) {
        recordStockMove(db, {
          skuId: m.id,
          qtyBase: m.stock,
          unitCost: m.cost,
          moveType: 'OPENING',
          idempotencyKey: `seed:opening:${m.id}`
        });
      }
    }

    // 6. Formulations
    const recipes = [
      { id: 'form-1', name: 'Formule Liquide Vaisselle Standard 1000L', notes: 'Recette certifiée pH neutre avec mousse abondante', yield: 1000.0, unit: 'L' },
      { id: 'form-2', name: 'Formule Eau de Javel 12° 1000L', notes: 'Formulation javel désinfectante classique', yield: 1000.0, unit: 'L' },
      { id: 'form-3', name: 'Formule Nettoyant Sols Lavande 500L', notes: 'Nettoyant neutre parfumé longue durée', yield: 500.0, unit: 'L' },
    ];
    // Formulation Items
    const formItems = [
      { id: 'fi-1', form: 'form-1', mat: 'mat-1', qty: 80.0 },
      { id: 'fi-2', form: 'form-1', mat: 'mat-2', qty: 40.0 },
      { id: 'fi-3', form: 'form-1', mat: 'mat-3', qty: 12.0 },
      { id: 'fi-4', form: 'form-1', mat: 'mat-4', qty: 2.5 },
      { id: 'fi-5', form: 'form-3', mat: 'mat-1', qty: 25.0 },
      { id: 'fi-6', form: 'form-3', mat: 'mat-5', qty: 2.0 },
    ];
    // 7. Product models are created together with their SKUs below.

    // 8. Products (44 items)
    const products = [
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
      { id: 'prod-39', fam: 'fam-lessive', name: 'Eau Déminéralisée Pureté Supérieure Fer & Vapeur 5L', size: '5L', bar: '619100000039', stock: 90, low: 20, cost: 1.000, retail: 2.300, wholesale: 1.900, ct: 'ct-1' },
      { id: 'prod-40', fam: 'fam-auto', name: 'Dégoudronnant Rapide Sécurité Carrosserie Spray 500ml', size: '500ml', bar: '619100000040', stock: 30, low: 10, cost: 3.400, retail: 7.000, wholesale: 5.900, ct: null },
      { id: 'prod-41', fam: 'fam-resale', name: 'Éponge Abrasive Professionnelle Gros Travaux (Lot de 3)', size: '3 pcs', bar: '619100000041', stock: 120, low: 25, cost: 0.850, retail: 1.900, wholesale: 1.500, ct: null },
      { id: 'prod-42', fam: 'fam-resale', name: 'Balai Brosse Poils Durs avec Manche Renforcé 120cm', size: 'Piece', bar: '619100000042', stock: 40, low: 10, cost: 3.500, retail: 6.800, wholesale: 5.500, ct: null },
      { id: 'prod-43', fam: 'fam-stationery', name: 'Cahier Grand Format 96 pages Spirale Séyès', size: 'Piece', bar: '619100000043', stock: 200, low: 30, cost: 0.950, retail: 2.100, wholesale: 1.700, ct: null },
      { id: 'prod-44', fam: 'fam-stationery', name: 'Rame Papier A4 80g Extra Blanc 500 Feuilles', size: '500f', bar: '619100000044', stock: 80, low: 15, cost: 8.500, retail: 14.500, wholesale: 12.800, ct: null },
    ];

    const familyById = new Map<string, { cat: string; type: string }>([
      ['fam-javel', { cat: 'cat-detergents', type: 'MANUFACTURED' }],
      ['fam-vaisselle', { cat: 'cat-detergents', type: 'MANUFACTURED' }],
      ['fam-sol', { cat: 'cat-detergents', type: 'MANUFACTURED' }],
      ['fam-lessive', { cat: 'cat-detergents', type: 'MANUFACTURED' }],
      ['fam-savon', { cat: 'cat-hygiene', type: 'MANUFACTURED' }],
      ['fam-gel-hydro', { cat: 'cat-hygiene', type: 'MANUFACTURED' }],
      ['fam-auto', { cat: 'cat-auto', type: 'MANUFACTURED' }],
      ['fam-vitres', { cat: 'cat-detergents', type: 'MANUFACTURED' }],
      ['fam-wc', { cat: 'cat-detergents', type: 'MANUFACTURED' }],
      ['fam-degraissant', { cat: 'cat-detergents', type: 'MANUFACTURED' }],
      ['fam-resale', { cat: 'cat-resale-goods', type: 'RESALE' }],
      ['fam-stationery', { cat: 'cat-stationery', type: 'RESALE' }]
    ]);

    for (const p of products) {
      const family = familyById.get(p.fam) || { cat: 'cat-detergents', type: 'RESALE' };
      const itemType = 'SIMPLE';
      const stockRole = family.type === 'MANUFACTURED' ? 'FINISHED' : 'GOODS';
      db.prepare(`
        INSERT INTO products (id, name, category_id, item_type, stock_role, active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          category_id = excluded.category_id,
          item_type = excluded.item_type,
          stock_role = excluded.stock_role,
          active = 1,
          updated_at = excluded.updated_at
      `).run(p.id, p.name, family.cat, itemType, stockRole, now, now);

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
        // Demo both pools: tickets consume stock libre first, while factures
        // need the invoiced pool. A 70/30 split keeps the deferred-invoice
        // workflow visible in the seeded data.
        const libreQty = Math.round(p.stock * 0.7 * 1000) / 1000;
        const invoiceQty = Math.round((p.stock - libreQty) * 1000) / 1000;
        if (libreQty > 0) {
          recordStockMove(db, {
            skuId: p.id,
            qtyBase: libreQty,
            unitCost: p.cost,
            moveType: 'OPENING',
            stockOrigin: 'NO_INVOICE',
            idempotencyKey: `seed:opening:libre:${p.id}`
          });
        }
        if (invoiceQty > 0) {
          recordStockMove(db, {
            skuId: p.id,
            qtyBase: invoiceQty,
            unitCost: p.cost,
            moveType: 'OPENING',
            stockOrigin: 'INVOICE',
            idempotencyKey: `seed:opening:invoice:${p.id}`
          });
        }
      }
    }

    // 8a. A genuine VARIABLE product (size picker at the POS), with options
    // and three SKUs. Existing demo DBs are not duplicated on re-seed.
    const variableName = 'Savon Liquide Mains Aloe Vera & Glycérine Végétale';
    const variableSkus = [
      { code: 'SKU-DEMO-SAVON-500', value: '500ML', label: '500 ml', price: 2.5, wholesale: 2.05, cost: 1.1, barcode: '619100009001', stock: 80, container: null },
      { code: 'SKU-DEMO-SAVON-1L', value: '1L', label: '1 L', price: 4.2, wholesale: 3.5, cost: 1.9, barcode: '619100009002', stock: 60, container: null },
      { code: 'SKU-DEMO-SAVON-5L', value: '5L', label: '5 L', price: 14.9, wholesale: 12.5, cost: 7.2, barcode: '619100009003', stock: 25, container: 'ct-1' }
    ];
    const existingVariable: any = db.prepare(
      "SELECT id FROM products WHERE name = ? AND item_type = 'VARIABLE'"
    ).get(variableName);
    const variableModel: any = existingVariable
      ? { skus: db.prepare('SELECT id, code FROM skus WHERE product_id = ?').all(existingVariable.id) }
      : createProductModel(db, {
          name: variableName,
          item_type: 'VARIABLE',
          stock_role: 'FINISHED',
          category_id: 'cat-hygiene',
          options: [{
            code: 'SIZE',
            name: 'Format',
            values: variableSkus.map((variant, index) => ({
              code: variant.value,
              value: variant.label,
              position: index
            }))
          }],
          skus: variableSkus.map(variant => ({
            code: variant.code,
            base_uom: 'pc',
            retail_price: variant.price,
            wholesale_price: variant.wholesale,
            cost_reference: variant.cost,
            container_type_id: variant.container,
            option_values: { SIZE: variant.value },
            barcodes: [{ barcode: variant.barcode, is_primary: true }]
          }))
        });
    for (const variant of variableSkus) {
      const sku: any = (variableModel.skus || []).find((row: any) => row.code === variant.code)
        || db.prepare('SELECT id, code FROM skus WHERE code = ?').get(variant.code);
      if (!sku) continue;
      const alreadyOpened = db.prepare(
        "SELECT 1 FROM stock_moves WHERE sku_id = ? AND move_type = 'OPENING' LIMIT 1"
      ).get(sku.id);
      if (alreadyOpened) continue;
      const libreQty = Math.round(variant.stock * 0.7 * 1000) / 1000;
      const invoiceQty = Math.round((variant.stock - libreQty) * 1000) / 1000;
      if (libreQty > 0) {
        recordStockMove(db, {
          skuId: sku.id,
          qtyBase: libreQty,
          unitCost: variant.cost,
          moveType: 'OPENING',
          stockOrigin: 'NO_INVOICE',
          idempotencyKey: `seed:opening:libre:${variant.code}`
        });
      }
      if (invoiceQty > 0) {
        recordStockMove(db, {
          skuId: sku.id,
          qtyBase: invoiceQty,
          unitCost: variant.cost,
          moveType: 'OPENING',
          stockOrigin: 'INVOICE',
          idempotencyKey: `seed:opening:invoice:${variant.code}`
        });
      }
    }

    // 8b. BOMs derived from the seed recipes, scaled to each SKU size.
    const familyFormulation: Record<string, string> = {
      'fam-javel': 'form-2',
      'fam-vaisselle': 'form-1',
      'fam-sol': 'form-3'
    };
    const sizeVolumeOf = (size: string | null | undefined): number => {
      if (!size) return 1;
      const match = String(size).match(/(\d+(?:\.\d+)?)\s*(L|ml|kg|g|pcs|piece)/i);
      if (!match) return 1;
      const value = Number(match[1]);
      const unit = match[2].toLowerCase();
      if (unit === 'ml' || unit === 'g') return value / 1000;
      if (unit === 'pcs' || unit === 'piece') return 1;
      return value;
    };
    for (const p of products) {
      const formulationId = familyFormulation[p.fam];
      if (!formulationId) continue;
      const formulation = recipes.find(f => f.id === formulationId);
      if (!formulation) continue;
      const bomId = `bom-${p.id}`;
      db.prepare(`
        INSERT INTO boms (id, output_sku_id, output_qty, version, active, created_at, updated_at)
        VALUES (?, ?, 1, 1, 1, ?, ?)
        ON CONFLICT(id) DO NOTHING
      `).run(bomId, p.id, now, now);
      const volume = sizeVolumeOf(p.size);
      for (const fi of formItems.filter(item => item.form === formulationId)) {
        const qty = Math.max(0.001, Number(((fi.qty / formulation.yield) * volume).toFixed(3)));
        db.prepare(`
          INSERT INTO bom_lines (id, bom_id, component_sku_id, qty_base, loss_pct)
          VALUES (?, ?, ?, ?, 0)
          ON CONFLICT(id) DO NOTHING
        `).run(`bl-${p.id}-${fi.mat}`, bomId, fi.mat, qty);
      }
    }

    // 9. Pack Sizes
    const packSizes = [
      { id: 'pack-1-6', prod: 'prod-01', label: 'Carton de 6 bouteilles', mult: 6, price: 13.500, bar: '619100000001-6' },
      { id: 'pack-1-12', prod: 'prod-01', label: 'Carton de 12 bouteilles', mult: 12, price: 26.000, bar: '619100000001-12' },
      { id: 'pack-5-12', prod: 'prod-05', label: 'Carton de 12 bidons 1L', mult: 12, price: 35.000, bar: '619100000005-12' },
      { id: 'pack-10-4', prod: 'prod-10', label: 'Carton de 4 bidons 5L Pin Sylvestre', mult: 4, price: 35.000, bar: '619100000010-4' },
    ];
    for (const ps of packSizes) {
      db.prepare(`
        INSERT INTO sku_uoms (id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale, retail_price_override, wholesale_price_override, created_at)
        VALUES (?, ?, ?, ?, 0, 1, ?, NULL, ?)
        ON CONFLICT(id) DO UPDATE SET
          sku_id = excluded.sku_id,
          uom = excluded.uom,
          factor_to_base = excluded.factor_to_base,
          retail_price_override = excluded.retail_price_override
      `).run(ps.id, ps.prod, ps.label, ps.mult, ps.price, now);
      if (ps.bar) {
        db.prepare(`
          INSERT INTO barcodes (id, sku_id, sku_uom_id, barcode, barcode_type, is_primary, created_at)
          VALUES (?, ?, ?, ?, 'INTERNAL', 0, ?)
          ON CONFLICT(barcode) DO NOTHING
        `).run(`bc-${ps.id}`, ps.prod, ps.id, ps.bar, now);
      }
    }

    // 10. Customers
    const customers = [
      { id: 'cust-1', name: 'Grossiste Ben Salem & Frères', phone: '75123456', addr: 'Zone Industrielle Houmt Souk', type: 'RESELLER', discount: 15.0, wallet: 0.0, limit: 1500.000 },
      { id: 'cust-2', name: 'Mme Amel Trabelsi', phone: '98765432', addr: 'Avenue Habib Bourguiba, Midoun', type: 'RETAIL', discount: 0.0, wallet: 45.000, limit: null },
      { id: 'cust-3', name: 'Mohamed Ali Ben Amor', phone: '55112233', addr: 'Centre Ville, El May', type: 'RETAIL', discount: 0.0, wallet: 0.0, limit: null },
      { id: 'cust-4', name: 'Supérette El Baraka (M. Slim)', phone: '75234567', addr: 'Route Principale, Zarzis', type: 'WHOLESALE', discount: 0.0, wallet: 12.500, limit: 600.000 },
      { id: 'cust-5', name: 'Société Propreté Plus SARL', phone: '75345678', addr: 'Zone Touristique Djerba Midoun', type: 'WHOLESALE', discount: 0.0, wallet: 0.0, limit: 800.000 },
      { id: 'cust-6', name: 'Hôtel Les Palmiers Djerba', phone: '75456789', addr: 'Zone Touristique Sidi Mahrez, Djerba', type: 'WHOLESALE', discount: 0.0, wallet: 0.0, limit: 2500.000 },
      { id: 'cust-7', name: 'Station Lavage Auto El May', phone: '22334455', addr: 'Route Ajim km 1, El May', type: 'RETAIL', discount: 0.0, wallet: 20.000, limit: 300.000 },
      { id: 'cust-8', name: 'Épicerie Du Coin (Habib)', phone: '28112233', addr: 'Cedghiane, Midoun', type: 'RESELLER', discount: 10.0, wallet: 0.0, limit: 400.000 },
    ];
    for (const c of customers) {
      db.prepare(`
        INSERT INTO customers (id, name, phone, address, type, reseller_discount_percent, wallet_balance, credit_limit, active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          phone = excluded.phone,
          address = excluded.address,
          type = excluded.type,
          reseller_discount_percent = excluded.reseller_discount_percent,
          wallet_balance = excluded.wallet_balance,
          credit_limit = excluded.credit_limit,
          active = 1,
          updated_at = excluded.updated_at
      `).run(c.id, c.name, c.phone, c.addr, c.type, c.discount, c.wallet, c.limit, now, now);
    }

    // Debt tickets for customers
    db.prepare(`
      INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, sale_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        ticket_number = excluded.ticket_number,
        total_amount = excluded.total_amount,
        remaining_amount = excluded.remaining_amount,
        status = excluded.status,
        updated_at = excluded.updated_at
    `).run('ticket-debt-1', 'CR-202610-001', 'cust-1', yesterday, 450.000, 280.000, 'PARTIALLY_PAID', yesterday, now);

    db.prepare(`
      INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, sale_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        ticket_number = excluded.ticket_number,
        total_amount = excluded.total_amount,
        remaining_amount = excluded.remaining_amount,
        status = excluded.status,
        updated_at = excluded.updated_at
    `).run('ticket-debt-2', 'CR-202610-002', 'cust-4', yesterday, 180.000, 180.000, 'UNPAID', yesterday, now);

    // Customer container loans
    db.prepare(`
      INSERT INTO customer_container_loans (id, customer_id, container_type_id, quantity_owed)
      VALUES ('loan-1', 'cust-5', 'ct-1', 5)
      ON CONFLICT(customer_id, container_type_id) DO UPDATE SET quantity_owed = excluded.quantity_owed
    `).run();

    db.prepare(`
      INSERT INTO customer_container_loans (id, customer_id, container_type_id, quantity_owed)
      VALUES ('loan-2', 'cust-1', 'ct-2', 3)
      ON CONFLICT(customer_id, container_type_id) DO UPDATE SET quantity_owed = excluded.quantity_owed
    `).run();

    // 11. Purchases & Supplier Debt
    db.prepare(`
      INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        purchase_number = excluded.purchase_number,
        total_amount = excluded.total_amount,
        payment_status = excluded.payment_status,
        notes = excluded.notes
    `).run('pur-1', 'ACH-202610-001', 'sup-1', yesterday, 1200.000, 'CREDIT', 'Facture emballages bidons 5L et fûts 20L', yesterday);

    db.prepare(`
      INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        ticket_number = excluded.ticket_number,
        total_amount = excluded.total_amount,
        remaining_amount = excluded.remaining_amount,
        status = excluded.status,
        updated_at = excluded.updated_at
    `).run('sup-ticket-1', 'DET-FOURN-001', 'sup-1', 'pur-1', yesterday, 1200.000, 600.000, 'PARTIALLY_PAID', yesterday, now);

    // 12. Delivery Zones
    const zones = [
      { id: 'zone-hs', name: 'Djerba - Houmt Souk', min: 30.000, fee: 5.000, days: 'TUE,THU,SAT' },
      { id: 'zone-midoun', name: 'Djerba - Midoun', min: 30.000, fee: 5.000, days: 'MON,WED,FRI' },
      { id: 'zone-ajim', name: 'Djerba - Ajim / El May', min: 20.000, fee: 3.000, days: null },
      { id: 'zone-zarzis', name: 'Zarzis', min: 50.000, fee: 8.000, days: 'TUE,FRI' },
      { id: 'zone-medenine', name: 'Médenine', min: 60.000, fee: 10.000, days: 'WED' },
      { id: 'zone-benguerdane', name: 'Ben Guerdane', min: 70.000, fee: 12.000, days: 'THU' },
    ];
    for (const z of zones) {
      db.prepare(`
        INSERT INTO delivery_zones (id, name, min_order_amount, delivery_fee, delivery_days, active, created_at)
        VALUES (?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          min_order_amount = excluded.min_order_amount,
          delivery_fee = excluded.delivery_fee,
          delivery_days = excluded.delivery_days,
          active = 1
      `).run(z.id, z.name, z.min, z.fee, z.days, now);
    }

    // 13. Register Sessions (Ensure Livraison session exists and is OPEN)
    const existingLivraison = db.prepare(`SELECT id FROM register_sessions WHERE counter_name = 'Livraison' AND status = 'OPEN'`).get();
    if (!existingLivraison) {
      db.prepare(`
        INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, closed_at, counted_cash, expected_cash, difference, status, notes)
        VALUES ('sess-livraison-open', 'SES-LIV-20261025-0001', 'Livraison', ?, 50.000, NULL, NULL, 50.000, 0, 'OPEN', 'Session caisse livraisons et tournées')
        ON CONFLICT(id) DO NOTHING
      `).run(now);
    }

    // 14. Sample Client Orders
    // Order 1: NEW (cust-1, Reseller portal)
    db.prepare(`
      INSERT INTO client_orders (
        id, order_number, source, customer_id, customer_name, customer_phone,
        delivery_address, delivery_zone_id, subtotal_ttc, delivery_fee, total_ttc,
        payment_preference, loan_containers_requested, notes, status,
        idempotency_key, access_token, created_at, updated_at
      ) VALUES (
        'ord-seed-001', 'CMD-202610-001', 'RESELLER_PORTAL', 'cust-1', 'Grossiste Ben Salem & Frères', '75123456',
        'Zone Industrielle Houmt Souk', 'zone-hs', 90.000, 5.000, 95.000,
        'CREDIT_ACCOUNT', 2, 'Livraison matin de préférence', 'NEW',
        'seed-ord-001-idem', 'seed-token-ord-001', ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        subtotal_ttc = excluded.subtotal_ttc,
        delivery_fee = excluded.delivery_fee,
        total_ttc = excluded.total_ttc,
        updated_at = excluded.updated_at
    `).run(now, now);

    db.prepare(`
      INSERT INTO client_order_items (id, order_id, sku_id, uom_id, container_type_id, ordered_quantity, pack_multiplier, unit_price_ttc, catalog_unit_price_snapshot, line_total_ttc, notes)
      VALUES
        ('oi-seed-001-1', 'ord-seed-001', 'prod-02', NULL, 'ct-1', 10, 1, 4.900, 4.900, 49.000, NULL),
        ('oi-seed-001-2', 'ord-seed-001', 'prod-07', NULL, 'ct-1', 5, 1, 8.200, 8.200, 41.000, NULL)
      ON CONFLICT(id) DO NOTHING
    `).run();

    // Order 2: CONFIRMED (cust-4, Public web)
    db.prepare(`
      INSERT INTO client_orders (
        id, order_number, source, customer_id, customer_name, customer_phone,
        delivery_address, delivery_zone_id, subtotal_ttc, delivery_fee, total_ttc,
        payment_preference, loan_containers_requested, notes, status,
        idempotency_key, access_token, created_at, updated_at
      ) VALUES (
        'ord-seed-002', 'CMD-202610-002', 'PUBLIC_WEB', 'cust-4', 'Supérette El Baraka (M. Slim)', '75234567',
        'Route Principale, Zarzis', 'zone-zarzis', 87.000, 8.000, 95.000,
        'CASH_ON_DELIVERY', 0, 'Appeler avant de partir de Djerba', 'CONFIRMED',
        'seed-ord-002-idem', 'seed-token-ord-002', ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        subtotal_ttc = excluded.subtotal_ttc,
        delivery_fee = excluded.delivery_fee,
        total_ttc = excluded.total_ttc,
        updated_at = excluded.updated_at
    `).run(now, now);

    db.prepare(`
      INSERT INTO client_order_items (id, order_id, sku_id, uom_id, container_type_id, ordered_quantity, pack_multiplier, unit_price_ttc, catalog_unit_price_snapshot, line_total_ttc, notes)
      VALUES
        ('oi-seed-002-1', 'ord-seed-002', 'prod-01', 'pack-1-12', NULL, 2, 12, 26.000, 26.000, 52.000, '2 cartons de 12'),
        ('oi-seed-002-2', 'ord-seed-002', 'prod-05', 'pack-5-12', NULL, 1, 12, 35.000, 35.000, 35.000, '1 carton de 12')
      ON CONFLICT(id) DO NOTHING
    `).run();

    // Order 3: PREPARING (cust-5, Manual entry)
    db.prepare(`
      INSERT INTO client_orders (
        id, order_number, source, customer_id, customer_name, customer_phone,
        delivery_address, delivery_zone_id, subtotal_ttc, delivery_fee, total_ttc,
        payment_preference, loan_containers_requested, notes, status,
        idempotency_key, access_token, created_at, updated_at
      ) VALUES (
        'ord-seed-003', 'CMD-202610-003', 'MANUAL_ENTRY', 'cust-5', 'Société Propreté Plus SARL', '75345678',
        'Zone Touristique Djerba Midoun', 'zone-midoun', 98.700, 5.000, 103.700,
        'CASH_ON_DELIVERY', 1, 'Commande hebdomadaire résidences touristiques', 'PREPARING',
        'seed-ord-003-idem', 'seed-token-ord-003', ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        subtotal_ttc = excluded.subtotal_ttc,
        delivery_fee = excluded.delivery_fee,
        total_ttc = excluded.total_ttc,
        updated_at = excluded.updated_at
    `).run(now, now);

    db.prepare(`
      INSERT INTO client_order_items (id, order_id, sku_id, uom_id, container_type_id, ordered_quantity, pack_multiplier, unit_price_ttc, catalog_unit_price_snapshot, line_total_ttc, notes)
      VALUES
        ('oi-seed-003-1', 'ord-seed-003', 'prod-03', NULL, 'ct-2', 2, 1, 19.000, 19.000, 38.000, NULL),
        ('oi-seed-003-2', 'ord-seed-003', 'prod-08', NULL, 'ct-2', 1, 1, 29.500, 29.500, 29.500, NULL),
        ('oi-seed-003-3', 'ord-seed-003', 'prod-10', NULL, 'ct-1', 4, 1, 7.800, 7.800, 31.200, NULL)
      ON CONFLICT(id) DO NOTHING
    `).run();

    // Order 4: OUT_FOR_DELIVERY (Guest, Public web)
    db.prepare(`
      INSERT INTO client_orders (
        id, order_number, source, customer_id, customer_name, customer_phone,
        delivery_address, delivery_zone_id, subtotal_ttc, delivery_fee, total_ttc,
        payment_preference, loan_containers_requested, notes, status, delivered_by,
        idempotency_key, access_token, created_at, updated_at
      ) VALUES (
        'ord-seed-004', 'CMD-202610-004', 'PUBLIC_WEB', NULL, 'Karim Jaziri', '21334455',
        'Route touristique Sidi Mahrez, près mosquée', 'zone-midoun', 33.100, 5.000, 38.100,
        'CASH_ON_DELIVERY', 0, 'Paiement espèces à la livraison', 'OUT_FOR_DELIVERY', 'Chauffeur Ali',
        'seed-ord-004-idem', 'seed-token-ord-004', ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        subtotal_ttc = excluded.subtotal_ttc,
        delivery_fee = excluded.delivery_fee,
        total_ttc = excluded.total_ttc,
        updated_at = excluded.updated_at
    `).run(now, now);

    db.prepare(`
      INSERT INTO client_order_items (id, order_id, sku_id, uom_id, container_type_id, ordered_quantity, pack_multiplier, unit_price_ttc, catalog_unit_price_snapshot, line_total_ttc, notes)
      VALUES
        ('oi-seed-004-1', 'ord-seed-004', 'prod-05', NULL, NULL, 3, 1, 3.100, 3.100, 9.300, NULL),
        ('oi-seed-004-2', 'ord-seed-004', 'prod-09', NULL, NULL, 2, 1, 2.900, 2.900, 5.800, NULL),
        ('oi-seed-004-3', 'ord-seed-004', 'prod-20', NULL, NULL, 4, 1, 4.500, 4.500, 18.000, NULL)
      ON CONFLICT(id) DO NOTHING
    `).run();

    // 15. Completed historical sale with delivery note (for reports & testing)
    const existingSale = db.prepare(`SELECT id FROM sales WHERE id = 'sale-prev-1'`).get();
    if (!existingSale) {
      db.prepare(`
        INSERT INTO sales (
          id, receipt_number, session_id, date, customer_id, subtotal_ht,
          tva_rate, tva_amount, total_ttc, total_discount, cash_paid,
          wallet_paid, credit_amount, change_given, status, created_at
        ) VALUES (
          'sale-prev-1', 'REC-20261024-0001', 'sess-livraison-open', ?, 'cust-1', 84.034,
          0.19, 15.966, 100.000, 5.500, 100.000,
          0.0, 0.0, 0.000, 'COMPLETED', ?
        )
      `).run(yesterday, yesterday);

      db.prepare(`
        INSERT INTO sale_items (
          id, sale_id, sku_id, is_quick_add, quick_add_name, uom_id,
          pack_multiplier, quantity, quantity_refunded, base_stock_deducted,
          unit_price, catalog_unit_price, discount_amount, line_total
        ) VALUES 
          ('si-1', 'sale-prev-1', 'prod-01', 0, NULL, NULL, 1, 2, 0, 2, 2.400, 2.400, 0, 4.800),
          ('si-2', 'sale-prev-1', 'prod-02', 0, NULL, NULL, 1, 1, 0, 1, 5.800, 5.800, 0, 5.800),
          ('si-3', 'sale-prev-1', 'prod-03', 0, NULL, NULL, 1, 1, 0, 1, 22.500, 22.500, 0, 22.500),
          ('si-4', 'sale-prev-1', 'prod-04', 0, NULL, NULL, 1, 3, 0, 3, 3.200, 3.200, 0, 9.600),
          ('si-5', 'sale-prev-1', 'prod-05', 0, NULL, NULL, 1, 2, 0, 2, 3.100, 3.100, 0, 6.200),
          ('si-6', 'sale-prev-1', 'prod-06', 0, NULL, NULL, 1, 4, 0, 4, 3.200, 3.200, 0, 12.800),
          ('si-7', 'sale-prev-1', 'prod-07', 0, NULL, NULL, 1, 1, 0, 1, 9.800, 9.800, 0, 9.800),
          ('si-8', 'sale-prev-1', 'prod-08', 0, NULL, NULL, 1, 1, 0, 1, 34.000, 34.000, 0, 34.000)
      `).run();

      db.prepare(`
        INSERT INTO delivery_notes (id, sale_id, number, created_at)
        VALUES ('dn-prev-1', 'sale-prev-1', 'BL-202610-0001', ?)
      `).run(yesterday);
    }
  });

  runSeeding();
  db.close();
  console.log(`[Seed] Seeded database successfully at: ${dbPath}`);
}

if (process.argv[1] && (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'))) {
  const targetDb = process.env.DATABASE_PATH || path.join(__dirname, '../data/erp.sqlite');
  seed(targetDb);
}
