import React from 'react';
import { ChevronUp, Clock, Plus, Search, UserPlus } from 'lucide-react';
import type { Customer } from '../../types/index.js';
import type { CartTotals } from '../../utils/cart.js';
import type { PosFamilyGroup } from '../../utils/posCatalog.js';
import type { PosCapabilities } from '../../hooks/pos/usePosCapabilities.js';
import { formatMoney } from '../../utils/formatters.js';
import { PosCategoryTabs } from '../pos/catalog/PosCategoryTabs.js';
import { PosFamilyTile } from '../pos/catalog/PosFamilyTile.js';
import { PosToolsMenu } from '../pos/PosToolsMenu.js';

interface MobileCatalogProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onSearchKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  capabilities: PosCapabilities;
  onOpenCamera: () => void;
  onOpenPriceLookup: () => void;
  onOpenCopies: () => void;
  onOpenPacks: () => void;
  onOpenQuickAdd: () => void;
  onOpenRefunds: () => void;
  onOpenHardware: () => void;
  onRefreshData: () => void;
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

/** Mobile REGISTER tab: search, one Outils menu, customer selector and grid. */
export const MobileCatalog: React.FC<MobileCatalogProps> = ({
  searchQuery,
  onSearchChange,
  onSearchKeyDown,
  capabilities,
  onOpenCamera,
  onOpenPriceLookup,
  onOpenCopies,
  onOpenPacks,
  onOpenQuickAdd,
  onOpenRefunds,
  onOpenHardware,
  onRefreshData,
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
            placeholder="Rechercher ou scanner…"
            value={searchQuery}
            onChange={e => onSearchChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            data-scanner-input="true"
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
          />
        </div>
        <button
          onClick={onOpenQuickAdd}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-primary-container text-on-primary-container border border-primary/30 shrink-0"
          title="Ajout rapide hors catalogue"
          aria-label="Ajout rapide"
        >
          <Plus className="w-4 h-4" />
        </button>
        <PosToolsMenu
          capabilities={capabilities}
          onOpenCamera={onOpenCamera}
          onOpenPriceLookup={onOpenPriceLookup}
          onOpenCopies={onOpenCopies}
          onOpenPacks={onOpenPacks}
          onOpenRefunds={onOpenRefunds}
          onOpenHardware={onOpenHardware}
          onRefreshData={onRefreshData}
          variant="mobile"
        />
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
          className="px-2.5 py-1.5 bg-success/10 hover:bg-success/20 border border-success/30 text-success rounded-xl text-xs font-bold flex items-center gap-1 shrink-0 transition-colors"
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
      className="flex-1 p-3 overflow-y-auto grid grid-cols-2 auto-rows-max gap-2.5 content-start"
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
        <div className="col-span-full py-16 text-center text-on-surface-variant text-xs">
          Aucun produit trouvé.
        </div>
      )}
    </div>

    {/* Sticky Bottom Cart Pill (Tap to open full sheet) */}
    {cartLength > 0 && (
      <div
        onClick={onOpenCart}
        className="absolute inset-x-3 min-h-[60px] bg-surface-inverse text-on-surface-inverse p-3.5 rounded-2xl shadow-xl flex items-center justify-between cursor-pointer active:scale-[0.99] transition-transform z-20"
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
            <span className="text-xs text-on-surface-variant">Appuyer pour voir & encaisser</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-base font-black text-success font-mono">
            {formatMoney(totals.totalTTC)}
          </span>
          <ChevronUp className="w-5 h-5 text-on-surface-variant" />
        </div>
      </div>
    )}

    {cartLength === 0 && heldCartCount > 0 && (
      <div
        onClick={onOpenHeldCarts}
        className="absolute inset-x-3 min-h-[60px] bg-amber-500 hover:bg-amber-600 text-on-warning-container p-3.5 rounded-2xl shadow-xl flex items-center justify-between cursor-pointer active:scale-[0.99] transition-transform z-20 font-bold"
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
            <span className="text-xs text-on-warning-container/80">Appuyer pour reprendre un panier</span>
          </div>
        </div>
        <Clock className="w-5 h-5 text-on-warning-container" />
      </div>
    )}
  </div>
);
