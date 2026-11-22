import React from 'react';
import { Camera, ChevronUp, Clock, Copy, Package, RotateCcw, Search, Tag, UserPlus } from 'lucide-react';
import type { Customer } from '../../types/index.js';
import type { CartTotals } from '../../utils/cart.js';
import type { PosFamilyGroup } from '../../utils/posCatalog.js';
import { formatMoney } from '../../utils/formatters.js';
import { PosCategoryTabs } from '../pos/catalog/PosCategoryTabs.js';
import { PosFamilyTile } from '../pos/catalog/PosFamilyTile.js';

interface MobileCatalogProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onSearchKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onOpenCamera: () => void;
  bookshopEnabled: boolean;
  onOpenCopies: () => void;
  onOpenPacks: () => void;
  onOpenQuickAdd: () => void;
  onOpenRefunds: () => void;
  customers: Customer[];
  selectedCustomer: Customer | null;
  onSelectCustomer: (customer: Customer | null) => void;
  onCreateCustomer: () => void;
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  familyGroups: PosFamilyGroup[];
  onSelectFamily: (group: PosFamilyGroup) => void;
  cartLength: number;
  totals: CartTotals;
  heldCartCount: number;
  onOpenCart: () => void;
  onOpenHeldCarts: () => void;
}

/** Mobile REGISTER tab: search/shortcuts, customer selector, categories and grid. */
export const MobileCatalog: React.FC<MobileCatalogProps> = ({
  searchQuery,
  onSearchChange,
  onSearchKeyDown,
  onOpenCamera,
  bookshopEnabled,
  onOpenCopies,
  onOpenPacks,
  onOpenQuickAdd,
  onOpenRefunds,
  customers,
  selectedCustomer,
  onSelectCustomer,
  onCreateCustomer,
  categories,
  selectedCategory,
  onSelectCategory,
  familyGroups,
  onSelectFamily,
  cartLength,
  totals,
  heldCartCount,
  onOpenCart,
  onOpenHeldCarts
}) => (
  <div className="flex-1 flex flex-col overflow-hidden">
    {/* Top Filter Bar */}
    <div className="p-3 bg-surface-container border-b border-surface-container-highest/60 space-y-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Rechercher des produits..."
            value={searchQuery}
            onChange={e => onSearchChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            data-scanner-input="true"
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
          />
        </div>
        <button
          onClick={onOpenCamera}
          className="px-2.5 py-1.5 bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 rounded-xl flex items-center justify-center shrink-0 text-on-surface min-h-[44px] min-w-[44px]"
          title="Scanner code-barres caméra"
        >
          <Camera className="w-4 h-4" />
        </button>
        {bookshopEnabled && (
          <button
            onClick={onOpenCopies}
            className="px-2.5 py-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/20 text-indigo-400 rounded-xl flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px]"
            title="Photocopies & Tirages"
          >
            <Copy className="w-4 h-4" />
          </button>
        )}
        <button
          onClick={onOpenPacks}
          className="px-2.5 py-1.5 bg-surface-container hover:bg-surface-container-high border border-surface-container-highest/60 text-primary rounded-xl flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px]"
          title="Packs & Lots Promotionnels"
        >
          <Package className="w-4 h-4" />
        </button>
        <button
          onClick={onOpenQuickAdd}
          className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px]"
          title="Quick-add uncataloged product"
        >
          <Tag className="w-4 h-4 text-emerald-400" />
        </button>
        <button
          onClick={onOpenRefunds}
          className="px-2.5 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-400 rounded-xl flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px]"
          title="Remboursement / Retour"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
      </div>

      {/* Customer Selector & Quick Add Customer Row */}
      <div className="flex items-center gap-2">
        <div className="flex-1 relative">
          <select
            value={selectedCustomer?.id || ''}
            onChange={e => {
              const customer = customers.find(c => c.id === e.target.value) || null;
              onSelectCustomer(customer);
            }}
            className="w-full text-xs font-semibold px-2.5 py-1.5 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:ring-2 focus:ring-emerald-500 focus:outline-none truncate"
          >
            <option value="">Client : Passager (Comptant)</option>
            {customers.map(customer => (
              <option key={customer.id} value={customer.id}>
                {customer.name} {customer.total_debt && customer.total_debt > 0 ? `(Dette: ${customer.total_debt.toFixed(1)} DT)` : ''} [{customer.type}]
              </option>
            ))}
          </select>
        </div>
        <button
          onClick={onCreateCustomer}
          className="px-2.5 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-xl text-xs font-bold flex items-center gap-1 shrink-0 transition-colors"
          title="Créer un nouveau client"
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>+ Client</span>
        </button>
      </div>

      {/* Category Pills */}
      <PosCategoryTabs
        categories={categories}
        selected={selectedCategory}
        onSelect={onSelectCategory}
        variant="mobile"
      />
    </div>

    {/* Product Grid Grouped by Family */}
    <div
      className="flex-1 p-3 overflow-y-auto grid grid-cols-2 gap-2 content-start"
      style={{ paddingBottom: 'calc(var(--nav-h) + var(--sab) + 80px)' }}
    >
      {familyGroups.map(group => (
        <PosFamilyTile
          key={group.familyKey}
          group={group}
          variant="mobile"
          onSelect={onSelectFamily}
        />
      ))}

      {familyGroups.length === 0 && (
        <div className="col-span-full py-16 text-center text-slate-600 text-xs">
          Aucun produit trouvé.
        </div>
      )}
    </div>

    {/* Floating Camera Barcode Scan FAB */}
    <button
      onClick={onOpenCamera}
      className="absolute right-4 z-20 bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white p-3.5 rounded-full shadow-2xl flex items-center justify-center transition-all border-2 border-white"
      style={{
        bottom: cartLength > 0
          ? 'calc(var(--nav-h) + var(--sab) + 76px)'
          : 'calc(var(--nav-h) + var(--sab) + 8px)'
      }}
      title="Scanner code-barres caméra"
    >
      <Camera className="w-5 h-5" />
    </button>

    {/* Sticky Bottom Cart Pill (Tap to open full sheet) */}
    {cartLength > 0 && (
      <div
        onClick={onOpenCart}
        className="absolute inset-x-3 min-h-[60px] bg-slate-900 text-white p-3.5 rounded-2xl shadow-xl flex items-center justify-between cursor-pointer active:scale-[0.99] transition-transform z-20"
        style={{
          bottom: 'calc(var(--nav-h) + var(--sab) + 8px)'
        }}
      >
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-700 flex items-center justify-center font-bold text-xs">
            {totals.totalPieces}
          </div>
          <div>
            <span className="text-xs font-bold block">
              {totals.itemCount} article(s) au panier
            </span>
            <span className="text-xs text-slate-400">Appuyer pour voir & encaisser</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-base font-black text-emerald-400 font-mono">
            {formatMoney(totals.totalTTC)}
          </span>
          <ChevronUp className="w-5 h-5 text-slate-400" />
        </div>
      </div>
    )}

    {cartLength === 0 && heldCartCount > 0 && (
      <div
        onClick={onOpenHeldCarts}
        className="absolute inset-x-3 min-h-[60px] bg-amber-500 hover:bg-amber-600 text-slate-950 p-3.5 rounded-2xl shadow-xl flex items-center justify-between cursor-pointer active:scale-[0.99] transition-transform z-20 font-bold"
        style={{
          bottom: 'calc(var(--nav-h) + var(--sab) + 8px)'
        }}
      >
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-900 text-white flex items-center justify-center font-bold text-xs">
            {heldCartCount}
          </div>
          <div>
            <span className="text-xs font-bold block">
              {heldCartCount} panier(s) en attente
            </span>
            <span className="text-xs text-amber-950/80">Appuyer pour reprendre un panier</span>
          </div>
        </div>
        <Clock className="w-5 h-5 text-slate-950" />
      </div>
    )}
  </div>
);
