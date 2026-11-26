import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CreditCard, Minus, Package, Plus, Search, ShoppingCart, Trash2, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { getDeviceId, reserveReceiptNumber, rememberReceiptNumber } from '../../services/deviceIdentity.js';

interface V2Sku {
  id: string;
  code: string;
  name: string;
  variant_label?: string | null;
  base_uom: string;
  track_stock: number;
  stock_quantity?: number;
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
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionLabel, setSessionLabel] = useState<string | null>(null);
  const [isOpeningSession, setIsOpeningSession] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch('/api/catalog-v2/bootstrap').then(res => res.json()),
      fetch('/api/register/active').then(res => res.ok ? res.json() : null).catch(() => null)
    ]).then(([catalog, active]) => {
      if (!alive) return;
      setProducts(Array.isArray(catalog?.products) ? catalog.products : []);
      const activeSession = active?.active_session || active;
      setSessionId(activeSession?.id || null);
      setSessionLabel(activeSession?.session_number || null);
    }).catch(err => {
      if (alive) setError(err.message || 'Catalogue indisponible.');
    });
    return () => { alive = false; };
  }, []);

  const filtered = useMemo(() => products.filter(product => {
    if (product.active === 0) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return product.name.toLowerCase().includes(q)
      || product.skus.some(sku =>
        sku.name.toLowerCase().includes(q)
        || sku.code.toLowerCase().includes(q)
        || (sku.variant_label || '').toLowerCase().includes(q)
        || (sku.barcodes || []).some(barcode => barcode.barcode.toLowerCase().includes(q))
      );
  }), [products, search]);

  const total = cart.reduce((sum, line) => sum + line.sku.retail_price * line.qty, 0);
  const tendered = (Number(cash) || 0) + (Number(card) || 0);

  const addSku = (sku: V2Sku, productName: string) => {
    setCart(prev => {
      const existing = prev.find(line => line.sku.id === sku.id);
      if (existing) return prev.map(line => line.sku.id === sku.id ? { ...line, qty: line.qty + 1 } : line);
      return [...prev, { sku, productName, qty: 1 }];
    });
    setPicker(null);
  };

  const handleProductClick = (product: V2Product) => {
    if (product.skus.length === 1) {
      addSku(product.skus[0], product.name);
      return;
    }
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

  const checkout = async () => {
    setError(null);
    if (cart.length === 0) return;
    if (tendered + 0.001 < total) {
      setError('Le règlement est inférieur au total.');
      return;
    }
    setIsCheckingOut(true);
    try {
      const receiptNumber = await reserveReceiptNumber();
      const res = await fetch('/api/catalog-v2/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          device_id: getDeviceId(),
          receipt_number: receiptNumber,
          items: cart.map(line => ({ sku_id: line.sku.id, quantity: line.qty })),
          cash_paid: Number(cash) || 0,
          card_paid: Number(card) || 0
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec du paiement.');
      rememberReceiptNumber(data.receipt_number);
      setReceipt(data);
      setCart([]);
      setCash('');
      setCard('');
      setNotice(`Vente ${data.receipt_number} enregistrée.`);
    } catch (err: any) {
      setError(err.message || 'Échec du paiement.');
    } finally {
      setIsCheckingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col">
      <header className="bg-surface-container-low border-b border-surface-container-highest/60 px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center font-black">V2</div>
          <div>
            <div className="font-headline font-bold text-sm">Caisse v2</div>
            <div className="text-[11px] text-on-surface-variant">Produits → SKU</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Rechercher..."
              className="pl-9 pr-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-xs w-64"
            />
          </div>
          {sessionId ? (
            <span className="text-[11px] font-mono text-on-surface-variant">Session {sessionLabel || sessionId.slice(-6)}</span>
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
          <a href="/backoffice/catalog" className="text-xs font-bold text-primary hover:underline">Catalogue</a>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_360px] min-h-0">
        <main className="p-4 overflow-y-auto">
          {error && (
            <div className="mb-3 p-3 rounded-xl bg-error-container/20 border border-error/30 text-error text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4" /> {error}
            </div>
          )}
          {notice && <div className="mb-3 p-3 rounded-xl bg-primary/10 border border-primary/30 text-primary text-xs">{notice}</div>}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {filtered.map(product => {
              const prices = product.skus.map(sku => sku.retail_price);
              const minPrice = prices.length ? Math.min(...prices) : 0;
              const stock = product.skus.reduce((sum, sku) => sum + (sku.stock_quantity || 0), 0);
              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => handleProductClick(product)}
                  className="text-left bg-surface-container border border-surface-container-highest/70 hover:border-primary/50 rounded-xl p-3 min-h-[120px] flex flex-col"
                >
                  <div className="flex items-center justify-between text-[11px] text-on-surface-variant">
                    <span>{product.item_type}</span>
                    <span>{stock > 0 ? stock : product.skus.every(s => !s.track_stock) ? 'Service' : 'Rupture'}</span>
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

        <aside className="bg-surface-container-low border-t lg:border-t-0 lg:border-l border-surface-container-highest/60 p-4 flex flex-col min-h-0">
          <div className="flex items-center gap-2 mb-3">
            <ShoppingCart className="w-4 h-4 text-primary" />
            <h2 className="font-bold text-sm">Panier ({cart.length})</h2>
          </div>
          <div className="flex-1 overflow-y-auto space-y-2">
            {cart.map(line => (
              <div key={line.sku.id} className="p-2.5 rounded-xl bg-surface-container border border-surface-container-highest/50 text-xs">
                <div className="flex justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold truncate">{line.sku.name}</div>
                    <div className="text-on-surface-variant font-mono text-[11px]">{line.sku.code} · {line.sku.variant_label || line.sku.base_uom}</div>
                  </div>
                  <button type="button" onClick={() => changeQty(line.sku.id, -line.qty)} className="text-on-surface-variant hover:text-error">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between mt-2">
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => changeQty(line.sku.id, -1)} className="w-7 h-7 rounded-lg bg-surface-container-high flex items-center justify-center"><Minus className="w-3 h-3" /></button>
                    <span className="w-7 text-center font-mono">{line.qty}</span>
                    <button type="button" onClick={() => changeQty(line.sku.id, 1)} className="w-7 h-7 rounded-lg bg-surface-container-high flex items-center justify-center"><Plus className="w-3 h-3" /></button>
                  </div>
                  <span className="font-mono font-bold">{formatMoney(line.sku.retail_price * line.qty)}</span>
                </div>
              </div>
            ))}
            {cart.length === 0 && <div className="text-center text-xs text-on-surface-variant py-10">Panier vide</div>}
          </div>
          <div className="border-t border-surface-container-highest/60 pt-3 mt-3 space-y-2 text-xs">
            <div className="flex justify-between text-base font-bold"><span>Total</span><span className="font-mono text-primary">{formatMoney(total)}</span></div>
            <label className="block space-y-1">
              <span className="text-on-surface-variant">Espèces</span>
              <input value={cash} onChange={e => setCash(e.target.value)} inputMode="decimal" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono" />
            </label>
            <label className="block space-y-1">
              <span className="text-on-surface-variant">Carte</span>
              <input value={card} onChange={e => setCard(e.target.value)} inputMode="decimal" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono" />
            </label>
            <div className="flex justify-between text-on-surface-variant">
              <span>Rendu</span><span className="font-mono">{formatMoney(Math.max(0, tendered - total))}</span>
            </div>
            <button
              type="button"
              disabled={isCheckingOut || cart.length === 0}
              onClick={() => void checkout()}
              className="w-full min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-bold disabled:opacity-40 flex items-center justify-center gap-2"
            >
              <CreditCard className="w-4 h-4" />
              {isCheckingOut ? 'Encaissement...' : 'Encaisser'}
            </button>
          </div>
        </aside>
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
              {picker.skus.filter(sku => sku.active !== 0).map(sku => (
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
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-surface-container border border-surface-container-highest/60 p-5 text-xs space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-base">Vente enregistrée</h3>
              <button type="button" onClick={() => setReceipt(null)} className="text-on-surface-variant"><X className="w-4 h-4" /></button>
            </div>
            <div className="font-mono">{receipt.receipt_number}</div>
            <div className="flex justify-between font-bold text-base"><span>Total</span><span>{formatMoney(receipt.total_ttc)}</span></div>
            {receipt.change_given > 0 && <div className="flex justify-between"><span>Rendu</span><span>{formatMoney(receipt.change_given)}</span></div>}
            <button type="button" onClick={() => setReceipt(null)} className="w-full py-2 rounded-xl bg-primary-container text-on-primary-container font-bold">Fermer</button>
          </div>
        </div>
      )}
    </div>
  );
};
