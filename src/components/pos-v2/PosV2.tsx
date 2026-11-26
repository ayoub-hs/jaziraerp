import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CreditCard, Minus, Package, Plus, Printer, Search, ShoppingCart, Trash2, WifiOff, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { getDeviceId, reserveReceiptNumber, rememberReceiptNumber } from '../../services/deviceIdentity.js';
import { syncManager, type OfflineSaleInput, type SyncState } from '../../services/syncManager.js';
import { newRequestId } from '../../services/idempotency.js';
import type { LocalCustomer, LocalSku, LocalTaxCatalog } from '../../db/clientDb.js';
import { buildOfflineTaxSnapshot } from '../../services/offlineTax.js';
import { resolvePrice } from '../../../shared/pricing.js';
import { ReceiptPrintModal } from '../shared/ReceiptPrintModal.js';

interface V2Sku {
  id: string;
  code: string;
  name: string;
  variant_label?: string | null;
  base_uom: string;
  track_stock: number;
  stock_quantity?: number;
  stock_policy?: 'ALLOW_NEGATIVE' | 'BLOCK';
  is_sellable?: number;
  tax_profile_id?: string | null;
  retail_price: number;
  wholesale_price: number;
  active: number;
  uoms?: Array<{ id: string; uom: string; factor_to_base: number; retail_price_override?: number | null }>;
  barcodes?: Array<{ barcode: string; is_primary: number }>;
}

interface V2Product {
  id: string;
  name: string;
  item_type: string;
  category_id?: string | null;
  active: number;
  skus: V2Sku[];
}

interface CartLine {
  sku: V2Sku;
  productName: string;
  qty: number;
  unitPrice: number;
  priceSource: 'RETAIL' | 'WHOLESALE' | 'RESELLER' | 'RETAIL_UOM_OVERRIDE' | 'WHOLESALE_UOM_OVERRIDE';
}

const PRICE_SOURCE_LABELS: Record<CartLine['priceSource'], string> = {
  RETAIL: 'Détail',
  WHOLESALE: 'Gros',
  RESELLER: 'Revendeur',
  RETAIL_UOM_OVERRIDE: 'Prix spéc.',
  WHOLESALE_UOM_OVERRIDE: 'Prix spéc.'
};

function priceLine(line: Omit<CartLine, 'unitPrice' | 'priceSource'>, customer: LocalCustomer | null): CartLine {
  const resolved = resolvePrice({
    sku: line.sku,
    customerType: customer?.type,
    resellerDiscountPercent: customer?.reseller_discount_percent
  });
  return { ...line, unitPrice: resolved.unitPrice, priceSource: resolved.source };
}

function normalizeProductModels(input: unknown): V2Product[] {
  const models = Array.isArray(input) ? input : [];
  return models
    .filter(model => model && typeof model === 'object' && (model as any).id && (model as any).name)
    .map(model => {
      const source = model as any;
      const skus = Array.isArray(source.skus) ? source.skus : [];
      return {
        id: String(source.id),
        name: String(source.name),
        item_type: source.item_type || 'SIMPLE',
        category_id: source.category_id ?? null,
        active: Number(source.active) === 0 ? 0 : 1,
        skus: skus
          .filter((sku: any) => sku && typeof sku === 'object' && sku.id)
          .map((sku: any) => ({
            ...sku,
            id: String(sku.id),
            code: String(sku.code || ''),
            name: String(sku.name || source.name),
            base_uom: String(sku.base_uom || 'pc'),
            track_stock: Number(sku.track_stock) === 0 ? 0 : 1,
            is_sellable: sku.is_sellable === undefined || sku.is_sellable === null ? 1 : Number(sku.is_sellable),
            retail_price: Number(sku.retail_price) || 0,
            wholesale_price: Number(sku.wholesale_price) || 0,
            stock_quantity: Number(sku.stock_quantity) || 0,
            active: Number(sku.active) === 0 ? 0 : 1,
            barcodes: Array.isArray(sku.barcodes) ? sku.barcodes : []
          }))
      };
    });
}

function groupCachedSkus(skus: LocalSku[]): V2Product[] {
  const models = new Map<string, V2Product>();
  for (const sku of Array.isArray(skus) ? skus : []) {
    if (sku.active === 0) continue;
    let model = models.get(sku.product_id);
    if (!model) {
      model = {
        id: sku.product_id,
        name: sku.product_name,
        item_type: sku.item_type || 'SIMPLE',
        active: 1,
        skus: []
      };
      models.set(sku.product_id, model);
    }
    model.skus.push({
      id: sku.id,
      code: sku.code,
      name: sku.name,
      variant_label: sku.variant_label,
      base_uom: sku.base_uom,
      track_stock: sku.track_stock,
      stock_quantity: sku.stock_quantity,
      retail_price: sku.retail_price,
      wholesale_price: sku.wholesale_price,
      stock_policy: sku.stock_policy,
      is_sellable: sku.is_sellable,
      tax_profile_id: sku.tax_profile_id,
      barcodes: sku.barcode ? [{ barcode: sku.barcode, is_primary: 1 }] : [],
      active: sku.active
    });
  }
  return Array.from(models.values());
}

export const PosV2: React.FC = () => {
  const [products, setProducts] = useState<V2Product[]>([]);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [picker, setPicker] = useState<V2Product | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('');
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [receipt, setReceipt] = useState<any | null>(null);
  const [printReceiptId, setPrintReceiptId] = useState<string | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionLabel, setSessionLabel] = useState<string | null>(null);
  const [isOpeningSession, setIsOpeningSession] = useState(false);
  const [customers, setCustomers] = useState<LocalCustomer[]>([]);
  const [taxCatalog, setTaxCatalog] = useState<LocalTaxCatalog | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [wallet, setWallet] = useState('');
  const [credit, setCredit] = useState('');
  const [offline, setOffline] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>('ONLINE_SYNCED');
  const [pendingSync, setPendingSync] = useState(0);
  const [reviewSync, setReviewSync] = useState(0);

  useEffect(() => syncManager.subscribe((state, pending, review) => {
    setSyncState(state);
    setPendingSync(pending);
    setReviewSync(review);
  }), []);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    let alive = true;
    const loadCached = async (preserveError = false) => {
      const [cachedSkus, cachedCustomers, cachedTax] = await Promise.all([
        syncManager.getCachedCatalog(),
        syncManager.getCachedCustomers(),
        syncManager.getCachedTaxCatalog()
      ]);
      if (!alive) return;
      if (cachedSkus.length > 0) {
        setProducts(groupCachedSkus(cachedSkus));
        setCustomers(cachedCustomers);
        setTaxCatalog(cachedTax);
        setOffline(true);
      } else if (!preserveError) {
        setError('Catalogue indisponible hors-ligne : aucune copie locale.');
      }
    };

    (async () => {
      try {
        const [catalogRes, activeRes, pullRes, taxRes] = await Promise.all([
          fetch('/api/catalog-v2/bootstrap').catch(() => null),
          fetch('/api/register/active').catch(() => null),
          fetch('/api/sync/pull').catch(() => null),
          fetch('/api/tax/catalog').catch(() => null)
        ]);
        if (!alive) return;

        const catalog = catalogRes?.ok ? await catalogRes.json() : null;
        const active = activeRes?.ok ? await activeRes.json() : null;
        const pull = pullRes?.ok ? await pullRes.json() : null;
        const serverTax = taxRes?.ok ? await taxRes.json() : null;
        const models = Array.isArray(pull?.products) ? pull.products : catalog?.products;
        if (!Array.isArray(models)) {
          await loadCached();
          return;
        }

        const normalizedModels = normalizeProductModels(models);
        if (models.length > 0 && normalizedModels.every(model => model.skus.length === 0)) {
          setError('Le serveur ERP n’est pas à jour : l’API catalogue SKU v2 est indisponible. Redémarrez le serveur puis rechargez.');
          await loadCached(true);
          return;
        }

        const serverCustomers = Array.isArray(pull?.customers)
          ? pull.customers
          : await syncManager.getCachedCustomers();
        setProducts(normalizedModels);
        setCustomers(serverCustomers);
        if (serverTax && Array.isArray(serverTax.profiles)) {
          const cachedTax: LocalTaxCatalog = {
            key: 'catalog',
            default_sale_tax_profile_id: serverTax.default_sale_tax_profile_id ?? null,
            profiles: serverTax.profiles,
            cached_at: new Date().toISOString()
          };
          setTaxCatalog(cachedTax);
          await syncManager.cacheTaxCatalog(serverTax);
        } else {
          setTaxCatalog(await syncManager.getCachedTaxCatalog());
        }
        setOffline(false);
        const activeSession = pull?.open_sessions?.[0] || active?.active_session || active;
        setSessionId(activeSession?.id || null);
        setSessionLabel(activeSession?.session_number || null);
        await syncManager.cacheCatalog(normalizedModels, serverCustomers);
      } catch {
        await loadCached();
      }
    })();

    return () => { alive = false; };
  }, []);

  const filtered = useMemo(() => products.filter(product => {
    if (product.active === 0) return false;
    const productSkus = Array.isArray(product.skus) ? product.skus : [];
    const sellable = productSkus.filter(sku => sku.active !== 0 && sku.is_sellable !== 0);
    if (sellable.length === 0) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return product.name.toLowerCase().includes(q)
      || sellable.some(sku =>
        sku.name.toLowerCase().includes(q)
        || sku.code.toLowerCase().includes(q)
        || (sku.variant_label || '').toLowerCase().includes(q)
        || (sku.barcodes || []).some(barcode => barcode.barcode.toLowerCase().includes(q))
      );
  }), [products, search]);

  const total = cart.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
  const selectedCustomer = customers.find(customer => customer.id === customerId) || null;
  const tendered = (Number(cash) || 0) + (Number(card) || 0) + (Number(wallet) || 0) + (Number(credit) || 0);

  const addSku = (sku: V2Sku, productName: string) => {
    setCart(prev => {
      const existing = prev.find(line => line.sku.id === sku.id);
      if (existing) return prev.map(line => line.sku.id === sku.id ? { ...line, qty: line.qty + 1 } : line);
      return [...prev, priceLine({ sku, productName, qty: 1 }, selectedCustomer)];
    });
    setPicker(null);
    setSearch('');
    setTimeout(() => searchRef.current?.focus(), 20);
  };

  const changeCustomer = (id: string) => {
    setCustomerId(id);
    const customer = customers.find(row => row.id === id) || null;
    setCart(prev => prev.map(line => priceLine(line, customer)));
    setWallet('');
    setCredit('');
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    const term = search.trim().toLowerCase();
    if (!term) return;
    const rows = products.flatMap(product =>
      (Array.isArray(product.skus) ? product.skus : [])
        .filter(sku => sku.active !== 0 && sku.is_sellable !== 0)
        .map(sku => ({ product, sku }))
    );
    const exact = rows.find(({ sku }) =>
      sku.code.toLowerCase() === term
      || (sku.barcodes || []).some(barcode => barcode.barcode.toLowerCase() === term)
    );
    const onlyMatch = rows.length === 1 ? rows[0] : null;
    const target = exact || onlyMatch;
    if (target) {
      event.preventDefault();
      addSku(target.sku, target.product.name);
    }
  };

  const handleProductClick = (product: V2Product) => {
    const productSkus = Array.isArray(product.skus) ? product.skus : [];
    const sellable = productSkus.filter(sku => sku.active !== 0 && sku.is_sellable !== 0);
    if (sellable.length === 1) {
      addSku(sellable[0], product.name);
      return;
    }
    if (sellable.length === 0) return;
    setPicker(product);
  };

  const changeQty = (skuId: string, delta: number) => {
    setCart(prev => prev
      .map(line => line.sku.id === skuId ? { ...line, qty: Math.max(0, line.qty + delta) } : line)
      .filter(line => line.qty > 0));
  };

  const openSession = async () => {
    setError(null);
    setIsOpeningSession(true);
    try {
      const res = await fetch('/api/register/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ counter_name: 'Caisse v2', opening_cash: 0 })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Impossible d’ouvrir la session.');
      setSessionId(data.id);
      setSessionLabel(data.session_number || null);
    } catch (err: any) {
      setError(err.message || 'Impossible d’ouvrir la session.');
    } finally {
      setIsOpeningSession(false);
    }
  };

  const applySoldQuantities = (items: Array<{ sku_id: string; quantity: number }>) => {
    setProducts(prev => prev.map(product => ({
      ...product,
      skus: (Array.isArray(product.skus) ? product.skus : []).map(sku => {
        if (sku.track_stock !== 1) return sku;
        const sold = items.filter(item => item.sku_id === sku.id).reduce((sum, item) => sum + item.quantity, 0);
        return sold > 0 ? { ...sku, stock_quantity: (sku.stock_quantity || 0) - sold } : sku;
      })
    })));
  };

  const checkout = async () => {
    setError(null);
    if (cart.length === 0) return;
    if (!sessionId) {
      setError('La caisse est fermée. Ouvrez une session avant d’encaisser.');
      return;
    }
    if (tendered + 0.001 < total) {
      setError('Le règlement est inférieur au total.');
      return;
    }
    if ((Number(wallet) || 0) > 0 && !customerId) {
      setError('Sélectionnez un client pour utiliser le portefeuille.');
      return;
    }
    if ((Number(credit) || 0) > 0 && !customerId) {
      setError('Sélectionnez un client pour vendre à crédit.');
      return;
    }

    setIsCheckingOut(true);
    try {
      const receiptNumber = await reserveReceiptNumber();
      const clientRequestId = newRequestId();
      const salePayload: OfflineSaleInput = {
        session_id: sessionId,
        customer_id: customerId || null,
        date: new Date().toISOString(),
        device_id: getDeviceId(),
        receipt_number: receiptNumber,
        items: cart.map(line => ({
          sku_id: line.sku.id,
          quantity: line.qty,
          unit_price: line.unitPrice,
          description: line.productName,
          product_name_snapshot: line.productName,
          size_label_snapshot: line.sku.variant_label || null,
          barcode_snapshot: line.sku.barcodes?.[0]?.barcode || null,
          tax_profile_id: line.sku.tax_profile_id || null
        })),
        cash_paid: Number(cash) || 0,
        card_paid: Number(card) || 0,
        wallet_paid: Number(wallet) || 0,
        credit_amount: Number(credit) || 0,
        total_ttc: total
      };

      const queueOffline = async () => {
        if (!taxCatalog) {
          throw new Error('Catalogue fiscal indisponible hors-ligne. Synchronisez avant d’encaisser.');
        }
        const tax = buildOfflineTaxSnapshot({
          items: salePayload.items.map(item => ({
            tax_profile_id: item.tax_profile_id,
            line_total: item.unit_price * item.quantity
          })),
          profiles: taxCatalog.profiles,
          defaultSaleTaxProfileId: taxCatalog.default_sale_tax_profile_id,
          date: salePayload.date
        });
        salePayload.tax_snapshot = tax.snapshot;
        salePayload.subtotal_ht = tax.subtotal_ht;
        salePayload.tva_amount = tax.tva_amount;
        salePayload.tva_rate = tax.tva_rate;
        salePayload.tax_breakdown = tax.tax_breakdown;
        salePayload.total_ttc = tax.total_ttc;
        const tempId = await syncManager.queueOfflineSale(salePayload, clientRequestId);
        const soldItems = salePayload.items;
        applySoldQuantities(soldItems);
        const cached = await syncManager.getCachedCatalog();
        if (cached.length > 0) setProducts(groupCachedSkus(cached));
        setOffline(true);
        setReceipt({
          id: tempId,
          receipt_number: receiptNumber,
          subtotal_ht: tax.subtotal_ht,
          tva_amount: tax.tva_amount,
          tva_rate: tax.tva_rate,
          total_ttc: tax.total_ttc,
          change_given: Math.max(0, tendered - tax.total_ttc),
          offline: true
        });
        setCart([]);
        setCash('');
        setCard('');
        setWallet('');
        setCredit('');
        setMobileCartOpen(false);
        setNotice(`Vente ${receiptNumber} enregistrée hors-ligne.`);
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueOffline();
        return;
      }

      let res: Response;
      try {
        res = await fetch('/api/catalog-v2/sales', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: sessionId,
            customer_id: customerId || null,
            client_request_id: clientRequestId,
            device_id: getDeviceId(),
            receipt_number: receiptNumber,
            items: salePayload.items.map(item => ({
              sku_id: item.sku_id,
              quantity: item.quantity,
              unit_price: item.unit_price
            })),
            cash_paid: Number(cash) || 0,
            card_paid: Number(card) || 0,
            wallet_paid: Number(wallet) || 0,
            credit_amount: Number(credit) || 0
          })
        });
      } catch {
        await queueOffline();
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 500) {
          await queueOffline();
          return;
        }
        throw new Error(data.error || 'Échec du paiement.');
      }
      rememberReceiptNumber(data.receipt_number);
      await syncManager.recordCompletedSale(salePayload).catch(() => {});
      applySoldQuantities(salePayload.items);
      setOffline(false);
      setReceipt(data);
      setCart([]);
      setCash('');
      setCard('');
      setWallet('');
      setCredit('');
      setMobileCartOpen(false);
      setNotice(`Vente ${data.receipt_number} enregistrée.`);
    } catch (err: any) {
      setError(err.message || 'Échec du paiement.');
    } finally {
      setIsCheckingOut(false);
    }
  };

  return (
    <div className="h-dvh bg-surface text-on-surface flex flex-col overflow-hidden">
      <header className="shrink-0 bg-surface-container-low border-b border-surface-container-highest/60 px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center font-black">V2</div>
          <div>
            <div className="font-headline font-bold text-sm whitespace-nowrap">Caisse v2</div>
            <div className="hidden sm:block text-[11px] text-on-surface-variant">Produits → SKU</div>
          </div>
        </div>
        <div className="flex flex-1 min-w-0 sm:flex-none items-center justify-end gap-1.5 sm:gap-2">
          <div className="relative flex-1 min-w-0 sm:flex-none">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input
              ref={searchRef}
              value={search}
              onChange={event => setSearch(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Rechercher ou scanner..."
              className="pl-9 pr-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-xs w-full sm:w-64"
            />
          </div>
          {sessionId ? (
            <span className="hidden sm:inline max-w-[180px] truncate text-[11px] font-mono text-on-surface-variant">Session {sessionLabel || sessionId.slice(-6)}</span>
          ) : (
            <button
              type="button"
              onClick={() => void openSession()}
              disabled={isOpeningSession}
              className="text-xs font-bold px-3 py-2 rounded-xl bg-secondary text-on-secondary disabled:opacity-50"
            >
              {isOpeningSession ? 'Ouverture...' : 'Ouvrir la caisse'}
            </button>
          )}
          {(offline || syncState === 'OFFLINE_PENDING') && (
            <span data-testid="pos-offline-badge" className="text-[11px] font-bold px-2 py-1 rounded-lg bg-warning/15 text-warning border border-warning/30 flex items-center gap-1">
              <WifiOff className="w-3 h-3" /> Hors-ligne{pendingSync > 0 ? ` · ${pendingSync}` : ''}{reviewSync > 0 ? ` · ${reviewSync} à revoir` : ''}
            </span>
          )}
          <a href="/backoffice/catalog" className="hidden sm:inline text-xs font-bold text-primary hover:underline">Catalogue</a>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_360px] min-h-0 lg:overflow-hidden">
        <main className="min-h-0 p-4 pb-24 lg:pb-4 overflow-y-auto">
          {error && (
            <div className="mb-3 p-3 rounded-xl bg-error-container/20 border border-error/30 text-error text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4" /> {error}
            </div>
          )}
          {notice && <div className="mb-3 p-3 rounded-xl bg-primary/10 border border-primary/30 text-primary text-xs">{notice}</div>}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {filtered.map(product => {
              const sellable = (Array.isArray(product.skus) ? product.skus : []).filter(sku => sku.active !== 0 && sku.is_sellable !== 0);
              const prices = sellable.map(sku => sku.retail_price);
              const minPrice = prices.length ? Math.min(...prices) : 0;
              const stock = sellable.reduce((sum, sku) => sum + (sku.stock_quantity || 0), 0);
              const allServices = sellable.every(sku => !sku.track_stock);
              return (
                <button
                  key={product.id}
                  type="button"
                  data-testid="pos-product-card"
                  aria-label={`Ajouter ${product.name}`}
                  onClick={() => handleProductClick(product)}
                  className="text-left bg-surface-container border border-surface-container-highest/70 hover:border-primary/50 rounded-xl p-3 min-h-[120px] flex flex-col"
                >
                  <div className="flex items-center justify-between text-[11px] text-on-surface-variant">
                    <span>{product.item_type === 'SIMPLE' ? 'Article' : product.item_type === 'VARIABLE' ? 'Variable' : product.item_type === 'SERVICE' ? 'Service' : product.item_type === 'BUNDLE' ? 'Pack' : product.item_type}</span>
                    <span>{stock > 0 ? stock : allServices ? 'Service' : 'Rupture'}</span>
                  </div>
                  <div className="font-bold text-sm mt-2 leading-snug flex-1">{product.name}</div>
                  <div className="flex items-center justify-between mt-3">
                    <span className="font-mono font-bold text-primary">{formatMoney(minPrice)}</span>
                    <span className="w-7 h-7 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center">
                      <Plus className="w-4 h-4" />
                    </span>
                  </div>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <div className="col-span-full p-16 text-center text-on-surface-variant text-xs">
                <Package className="w-8 h-8 mx-auto mb-2 opacity-40" />
                Aucun produit v2. Créez-en dans Catalogue v2.
              </div>
            )}
          </div>
        </main>

        <aside className={`bg-surface-container-low border-t lg:border-t-0 lg:border-l border-surface-container-highest/60 p-4 flex-col min-h-0 overflow-hidden ${mobileCartOpen ? 'flex fixed inset-x-0 bottom-0 z-40 max-h-[calc(100dvh-1rem)] rounded-t-2xl shadow-2xl' : 'hidden'} lg:static lg:flex lg:max-h-none lg:rounded-none lg:shadow-none`}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-primary" />
              <h2 className="font-bold text-sm">Panier ({cart.reduce((sum, line) => sum + line.qty, 0)})</h2>
            </div>
            <button type="button" onClick={() => setMobileCartOpen(false)} aria-label="Fermer le panier" className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-surface-container-high text-on-surface-variant">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto space-y-2">
            {cart.map(line => (
              <div key={line.sku.id} data-testid="pos-cart-line" className="p-2.5 rounded-xl bg-surface-container border border-surface-container-highest/50 text-xs">
                <div className="flex justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold truncate">{line.sku.name}</div>
                    <div className="text-on-surface-variant font-mono text-[11px] flex items-center gap-1.5 flex-wrap">
                      <span>{line.sku.code} · {line.sku.variant_label || line.sku.base_uom}</span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                        line.priceSource === 'RETAIL'
                          ? 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
                          : 'bg-primary/10 text-primary border-primary/30'
                      }`}>{PRICE_SOURCE_LABELS[line.priceSource]}{line.priceSource === 'RESELLER' && selectedCustomer?.reseller_discount_percent ? ` -${selectedCustomer.reseller_discount_percent}%` : ''}</span>
                      <span>{formatMoney(line.unitPrice)} / {line.sku.base_uom}</span>
                    </div>
                  </div>
                  <button type="button" aria-label={`Retirer ${line.sku.name}`} onClick={() => changeQty(line.sku.id, -line.qty)} className="min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 flex items-center justify-center text-on-surface-variant hover:text-error">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between mt-2">
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label={`Diminuer ${line.sku.name}`} onClick={() => changeQty(line.sku.id, -1)} className="w-11 h-11 lg:w-7 lg:h-7 rounded-lg bg-surface-container-high flex items-center justify-center"><Minus className="w-3 h-3" /></button>
                    <span className="w-7 text-center font-mono">{line.qty}</span>
                    <button type="button" aria-label={`Augmenter ${line.sku.name}`} onClick={() => changeQty(line.sku.id, 1)} className="w-11 h-11 lg:w-7 lg:h-7 rounded-lg bg-surface-container-high flex items-center justify-center"><Plus className="w-3 h-3" /></button>
                  </div>
                  <span className="font-mono font-bold">{formatMoney(line.unitPrice * line.qty)}</span>
                </div>
              </div>
            ))}
            {cart.length === 0 && <div className="text-center text-xs text-on-surface-variant py-10">Panier vide</div>}
          </div>
          <div className="border-t border-surface-container-highest/60 pt-3 mt-3 space-y-2 text-xs">
            <div className="flex justify-between text-base font-bold"><span>Total</span><span className="font-mono text-primary">{formatMoney(total)}</span></div>
            <label className="block space-y-1">
              <span className="text-on-surface-variant">Client</span>
              <select
                value={customerId}
                onChange={event => changeCustomer(event.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60"
              >
                <option value="">Client passager</option>
                {customers.map(customer => (
                  <option key={customer.id} value={customer.id}>{customer.name}</option>
                ))}
              </select>
            </label>
            {selectedCustomer && (
              <div className="flex justify-between text-[11px] text-on-surface-variant">
                <span>Portefeuille : {formatMoney(selectedCustomer.wallet_balance || 0)}</span>
                <span>Encours : {formatMoney(selectedCustomer.total_debt || 0)}</span>
              </div>
            )}
            <label className="block space-y-1">
              <span className="text-on-surface-variant">Espèces</span>
              <input aria-label="Espèces" value={cash} onChange={e => setCash(e.target.value)} inputMode="decimal" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono" />
            </label>
            <label className="block space-y-1">
              <span className="text-on-surface-variant">Carte</span>
              <input aria-label="Carte" value={card} onChange={e => setCard(e.target.value)} inputMode="decimal" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono" />
            </label>
            {selectedCustomer && (
              <>
                <label className="block space-y-1">
                  <span className="text-on-surface-variant">Portefeuille</span>
                  <input aria-label="Portefeuille" value={wallet} onChange={e => setWallet(e.target.value)} inputMode="decimal" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono" />
                </label>
                <label className="block space-y-1">
                  <span className="text-on-surface-variant">Crédit</span>
                  <input aria-label="Crédit" value={credit} onChange={e => setCredit(e.target.value)} inputMode="decimal" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono" />
                </label>
              </>
            )}
            <div className="flex justify-between text-on-surface-variant">
              <span>Rendu</span><span className="font-mono">{formatMoney(Math.max(0, tendered - total))}</span>
            </div>
            <button
              type="button"
              disabled={isCheckingOut || cart.length === 0 || !sessionId}
              onClick={() => void checkout()}
              className="w-full min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-bold disabled:opacity-40 flex items-center justify-center gap-2"
            >
              <CreditCard className="w-4 h-4" />
              {isCheckingOut ? 'Encaissement...' : 'Encaisser'}
            </button>
          </div>
        </aside>
      </div>

      <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-surface-container-highest/60 bg-surface-container-low px-3 py-2 flex items-center gap-3">
        <div className="flex flex-col min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">Total</span>
          <span className="font-mono font-black text-primary text-lg leading-none">{formatMoney(total)}</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileCartOpen(true)}
          className="flex-1 min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-bold flex items-center justify-center gap-2"
        >
          <ShoppingCart className="w-4 h-4" />
          Panier ({cart.reduce((sum, line) => sum + line.qty, 0)})
        </button>
      </div>

      {picker && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface-container border border-surface-container-highest/60 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-headline font-bold text-base text-on-surface">{picker.name}</h3>
                <p className="text-xs text-on-surface-variant">Choisir le conditionnement</p>
              </div>
              <button type="button" onClick={() => setPicker(null)} className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high text-on-surface-variant" aria-label="Fermer">
                <X className="w-4 h-4 mx-auto" />
              </button>
            </div>
            <div className="space-y-2">
              {(Array.isArray(picker.skus) ? picker.skus : []).filter(sku => sku.active !== 0 && sku.is_sellable !== 0).map(sku => (
                <button
                  key={sku.id}
                  type="button"
                  onClick={() => addSku(sku, picker.name)}
                  className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 hover:border-primary/60 text-left"
                >
                  <span>
                    <span className="block font-bold text-on-surface">{sku.variant_label || sku.base_uom}</span>
                    <span className="block font-mono text-[11px] text-on-surface-variant">{sku.code}</span>
                  </span>
                  <span className="text-right">
                    <span className="block font-bold text-primary">{formatMoney(sku.retail_price)}</span>
                    <span className="block text-[11px] text-on-surface-variant">
                      {sku.track_stock ? `${sku.stock_quantity ?? 0} ${sku.base_uom}` : 'Service'}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {receipt && (
        <div data-testid="pos-receipt" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-surface-container border border-surface-container-highest/60 p-5 text-xs space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-base">{receipt.offline ? 'Vente enregistrée hors-ligne' : 'Vente enregistrée'}</h3>
              <button type="button" onClick={() => setReceipt(null)} aria-label="Fermer le ticket" className="text-on-surface-variant"><X className="w-4 h-4" /></button>
            </div>
            <div className="font-mono">{receipt.receipt_number}</div>
            {Number(receipt.subtotal_ht) > 0 && (
              <>
                <div className="flex justify-between text-on-surface-variant"><span>Total HT</span><span className="font-mono">{formatMoney(receipt.subtotal_ht)}</span></div>
                <div className="flex justify-between text-on-surface-variant"><span>TVA{Number(receipt.tva_rate) > 0 ? ` ${(Number(receipt.tva_rate) * 100).toFixed(0)}%` : ''}</span><span className="font-mono">{formatMoney(receipt.tva_amount)}</span></div>
              </>
            )}
            <div className="flex justify-between font-bold text-base"><span>Total</span><span>{formatMoney(receipt.total_ttc)}</span></div>
            {receipt.change_given > 0 && <div className="flex justify-between"><span>Rendu</span><span>{formatMoney(receipt.change_given)}</span></div>}
            <button
              type="button"
              onClick={() => setPrintReceiptId(receipt.id || receipt.sale_id || receipt.receipt_number)}
              className="w-full min-h-[44px] py-2 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-on-surface font-bold flex items-center justify-center gap-2"
            >
              <Printer className="w-4 h-4" /> Imprimer le ticket
            </button>
            <button type="button" onClick={() => setReceipt(null)} className="w-full py-2 rounded-xl bg-primary-container text-on-primary-container font-bold">Fermer</button>
          </div>
        </div>
      )}

      <ReceiptPrintModal
        isOpen={Boolean(printReceiptId)}
        onClose={() => setPrintReceiptId(null)}
        saleId={printReceiptId}
      />
    </div>
  );
};
