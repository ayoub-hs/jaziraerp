import React, { type RefObject } from 'react';
import { Barcode, Package, Search, Tag } from 'lucide-react';
import type { PosFamilyGroup } from '../../utils/posCatalog.js';
import type { PosCapabilities } from '../../hooks/pos/usePosCapabilities.js';
import { PosCategoryTabs } from '../pos/catalog/PosCategoryTabs.js';
import { PosFamilyTile } from '../pos/catalog/PosFamilyTile.js';
import { PosToolsMenu } from '../pos/PosToolsMenu.js';

interface DesktopCatalogProps {
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onSearchKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  scannerHardwareConnected: boolean;
  isScannerPaused: boolean;
  showImages: boolean;
  onToggleImages: () => void;
  capabilities: PosCapabilities;
  onOpenCamera: () => void;
  onOpenPriceLookup: () => void;
  onOpenCopies: () => void;
  onOpenPacks: () => void;
  onOpenQuickAdd: () => void;
  onOpenRefunds: () => void;
  onOpenHardware: () => void;
  onRefreshData: () => void;
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  familyGroups: PosFamilyGroup[];
  onSelectFamily: (group: PosFamilyGroup) => void;
}

/**
 * Left column of the desktop POS: search, one Outils menu, category pills and
 * the family/SKU grid. Hardware status lives in the Périphériques panel.
 */
export const DesktopCatalog: React.FC<DesktopCatalogProps> = ({
  searchInputRef,
  searchQuery,
  onSearchChange,
  onSearchKeyDown,
  scannerHardwareConnected,
  isScannerPaused,
  showImages,
  onToggleImages,
  capabilities,
  onOpenCamera,
  onOpenPriceLookup,
  onOpenCopies,
  onOpenPacks,
  onOpenQuickAdd,
  onOpenRefunds,
  onOpenHardware,
  onRefreshData,
  categories,
  selectedCategory,
  onSelectCategory,
  familyGroups,
  onSelectFamily
}) => (
  <div className="w-7/12 flex flex-col border-r border-surface-container-high bg-surface-container-low overflow-hidden">
    {/* Top Filter Bar */}
    <div className="p-3 border-b border-surface-container-high space-y-2.5 bg-surface-container/60">
      <div className="flex items-center gap-2">
        {/* Search Input with scanner status and shortcut badge */}
        <div className="relative flex-1 flex items-center">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 pointer-events-none" />
          <input
            ref={searchInputRef}
            data-scanner-input="true"
            type="text"
            value={searchQuery}
            onChange={e => onSearchChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Rechercher ou scanner un code-barres…"
            className="w-full pl-9 pr-20 py-2 text-xs sm:text-sm bg-surface-container-lowest border border-surface-container-high rounded-xl text-on-surface placeholder:text-on-surface-variant/50 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none transition-all"
          />
          <div className="absolute right-2.5 flex items-center gap-1.5 pointer-events-none">
            <Barcode
              className={`w-3.5 h-3.5 ${
                scannerHardwareConnected
                  ? isScannerPaused
                    ? 'text-tertiary'
                    : 'text-primary'
                  : 'text-on-surface-variant/40'
              }`}
              aria-label={
                scannerHardwareConnected
                  ? isScannerPaused
                    ? 'Scanner en pause'
                    : 'Scanner connecté'
                  : 'Scanner non détecté'
              }
            />
            <kbd className="px-2 py-0.5 text-pos-badge font-semibold text-on-surface-variant bg-surface-container-high border border-surface-container-highest rounded shadow-xs font-mono">/</kbd>
          </div>
        </div>

        <PosToolsMenu
          capabilities={capabilities}
          onOpenCamera={onOpenCamera}
          onOpenPriceLookup={onOpenPriceLookup}
          onOpenCopies={onOpenCopies}
          onOpenPacks={onOpenPacks}
          onOpenRefunds={onOpenRefunds}
          onOpenHardware={onOpenHardware}
          onRefreshData={onRefreshData}
          showImages={showImages}
          onToggleImages={onToggleImages}
          variant="desktop"
        />

        {/* Quick Add Button */}
        <button
          onClick={onOpenQuickAdd}
          className="flex items-center gap-1 bg-primary-container hover:bg-primary text-on-primary-container font-bold px-3 py-2 rounded-xl text-xs transition-colors shrink-0"
        >
          <Tag className="w-3.5 h-3.5" />
          <span>Ajout rapide</span>
        </button>
      </div>

      {/* Category Tabs (Tactile Pills) */}
      <PosCategoryTabs
        categories={categories}
        selected={selectedCategory}
        onSelect={onSelectCategory}
        variant="desktop"
      />
    </div>

    {/* Products Grid (Grouped by Family) */}
    <div className={`flex-1 p-3 overflow-y-auto grid auto-rows-max content-start ${
      showImages
        ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3'
        : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5'
    }`}>
      {familyGroups.map(group => (
        <PosFamilyTile
          key={group.familyKey}
          group={group}
          variant="desktop"
          showImages={showImages}
          onSelect={onSelectFamily}
        />
      ))}

      {familyGroups.length === 0 && (
        <div className="col-span-full py-16 text-center text-on-surface-variant text-xs">
          <Package className="w-8 h-8 stroke-1 text-on-surface-variant/40 mx-auto mb-2" />
          <p>Aucun produit correspondant trouvé.</p>
        </div>
      )}
    </div>
  </div>
);
