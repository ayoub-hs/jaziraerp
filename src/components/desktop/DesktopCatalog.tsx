import React, { useEffect, useRef, useState, type RefObject } from 'react';
import {
  Search,
  Barcode as BarcodeIcon,
  Sparkles,
  Image as ImageIcon,
  Camera,
  HelpCircle,
  Copy,
  Package,
  Tag,
  RotateCcw,
  Wrench,
  Printer,
  RefreshCw
} from 'lucide-react';
import type { PosFamilyGroup } from '../../utils/posCatalog.js';
import { PosCategoryTabs } from '../pos/catalog/PosCategoryTabs.js';
import { PosFamilyTile } from '../pos/catalog/PosFamilyTile.js';

interface DesktopCatalogProps {
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onSearchKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  scannerHardwareConnected: boolean;
  isScannerPaused: boolean;
  simplePosMode: boolean;
  onToggleSimpleMode: () => void;
  showImages: boolean;
  onToggleImages: () => void;
  bookshopEnabled: boolean;
  onOpenCamera: () => void;
  onOpenPriceLookup: () => void;
  onOpenCopies: () => void;
  onOpenPacks: () => void;
  onOpenQuickAdd: () => void;
  onOpenRefunds: () => void;
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  familyGroups: PosFamilyGroup[];
  onSelectFamily: (group: PosFamilyGroup) => void;
  drawerConnected: boolean;
  printerConnected: boolean;
  onPopDrawer: () => void;
  onRefreshData: () => void;
}

/**
 * Left column of the desktop POS: search and shortcuts, category pills and
 * the family/SKU grid, plus the peripheral status strip.
 */
export const DesktopCatalog: React.FC<DesktopCatalogProps> = ({
  searchInputRef,
  searchQuery,
  onSearchChange,
  onSearchKeyDown,
  scannerHardwareConnected,
  isScannerPaused,
  simplePosMode,
  onToggleSimpleMode,
  showImages,
  onToggleImages,
  bookshopEnabled,
  onOpenCamera,
  onOpenPriceLookup,
  onOpenCopies,
  onOpenPacks,
  onOpenQuickAdd,
  onOpenRefunds,
  categories,
  selectedCategory,
  onSelectCategory,
  familyGroups,
  onSelectFamily,
  drawerConnected,
  printerConnected,
  onPopDrawer,
  onRefreshData
}) => {
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!toolsOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (toolsRef.current && !toolsRef.current.contains(event.target as Node)) {
        setToolsOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [toolsOpen]);

  return (
  <div className="w-7/12 flex flex-col border-r border-surface-container-high bg-surface-container-low overflow-hidden">
    {/* Top Filter Bar */}
    <div className="p-3 border-b border-surface-container-high space-y-2.5 bg-surface-container/60">
      <div className="flex items-center gap-2">
        {/* Search Input with Shortcut badge */}
        <div className="relative flex-1 flex items-center">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 pointer-events-none" />
          <input
            ref={searchInputRef}
            data-scanner-input="true"
            type="text"
            value={searchQuery}
            onChange={e => onSearchChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Rechercher des produits ou scanner code-barres... (F1 / /)"
            className="w-full pl-9 pr-14 py-2 text-xs sm:text-sm bg-surface-container-lowest border border-surface-container-high rounded-xl text-on-surface placeholder:text-on-surface-variant/50 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none transition-all"
          />
          <div className="absolute right-2.5 flex items-center pointer-events-none">
            <kbd className="px-2 py-0.5 text-pos-badge font-semibold text-on-surface-variant bg-surface-container-high border border-surface-container-highest rounded shadow-xs font-mono">/</kbd>
          </div>
        </div>

        {/* Laser Scanner Active Badge */}
        <div
          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border shadow-xs shrink-0 ${
            scannerHardwareConnected
              ? !isScannerPaused
                ? 'bg-surface-container-lowest text-primary border-surface-container-high'
                : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
              : 'bg-surface-container text-on-surface-variant border-surface-container-high'
          }`}
          title={
            scannerHardwareConnected
              ? !isScannerPaused
                ? 'Scanner code-barres USB matériel branché et actif'
                : 'Scanner code-barres en pause'
              : 'Scanner USB non branché (saisie manuelle ou caméra active)'
          }
        >
          <BarcodeIcon
            className={`w-4 h-4 ${
              scannerHardwareConnected
                ? !isScannerPaused
                  ? 'animate-pulse text-primary'
                  : 'text-amber-400'
                : 'text-on-surface-variant/60'
            }`}
          />
          <span className="text-pos-badge uppercase tracking-wider font-bold">
            {scannerHardwareConnected
              ? !isScannerPaused
                ? 'Scanner Branché'
                : 'Scanner en Pause'
              : 'Scanner Non Branché'}
          </span>
        </div>

        {/* Mode Simple Toggle Button */}
        <button
          onClick={onToggleSimpleMode}
          title={simplePosMode ? 'Désactiver le mode caisse simplifiée' : 'Activer le mode caisse simplifiée (ultra-rapide)'}
          className={`flex items-center gap-1 font-semibold px-2.5 py-2 rounded-xl text-xs border transition-colors shrink-0 ${
            simplePosMode
              ? 'bg-primary/20 text-primary border-primary/40 shadow-[0_0_12px_rgba(78,222,163,0.25)]'
              : 'bg-surface-container hover:bg-surface-container-high text-on-surface border-surface-container-high'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-primary" />
          <span className="hidden xl:inline">{simplePosMode ? 'Simple [Actif]' : 'Mode Simple'}</span>
        </button>

        {/* Thumbnail Image Toggle Button */}
        <button
          onClick={onToggleImages}
          title={showImages ? 'Masquer les images des produits' : 'Afficher les images des produits'}
          className={`flex items-center gap-1 font-semibold px-2.5 py-2 rounded-xl text-xs border transition-colors shrink-0 ${
            showImages
              ? 'bg-surface-container hover:bg-surface-container-high text-primary border-surface-container-high'
              : 'bg-surface-container hover:bg-surface-container-high text-on-surface-variant border-surface-container-high opacity-70'
          }`}
        >
          <ImageIcon className="w-3.5 h-3.5 text-on-surface-variant" />
          <span className="hidden xl:inline">{showImages ? 'Photos ON' : 'Photos OFF'}</span>
        </button>

        {!simplePosMode && (
          <div className="relative shrink-0" ref={toolsRef}>
            <button
              onClick={() => setToolsOpen(open => !open)}
              aria-haspopup="menu"
              aria-expanded={toolsOpen}
              className={`flex items-center gap-1 font-semibold px-2.5 py-2 rounded-xl text-xs border transition-colors shrink-0 ${
                toolsOpen
                  ? 'bg-surface-container-high text-on-surface border-surface-container-highest'
                  : 'bg-surface-container hover:bg-surface-container-high text-on-surface border-surface-container-high'
              }`}
              title="Outils : caméra, vérification prix, copies, packs et retours"
            >
              <Wrench className="w-3.5 h-3.5 text-on-surface-variant" />
              <span className="hidden xl:inline">Outils</span>
            </button>
            {toolsOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1 z-30 w-56 bg-surface-container-high border border-surface-container-highest rounded-xl shadow-2xl p-1.5 space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setToolsOpen(false); onOpenCamera(); }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors text-left"
                >
                  <Camera className="w-4 h-4 text-on-surface-variant" />
                  Caméra
                  <span className="ml-auto text-pos-badge text-on-surface-variant">Scan</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setToolsOpen(false); onOpenPriceLookup(); }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors text-left"
                >
                  <HelpCircle className="w-4 h-4 text-secondary" />
                  Vérifier prix & stock
                  <span className="ml-auto text-pos-badge text-on-surface-variant">F3</span>
                </button>
                {bookshopEnabled && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setToolsOpen(false); onOpenCopies(); }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors text-left"
                  >
                    <Copy className="w-4 h-4 text-tertiary" />
                    Copies & tirages
                    <span className="ml-auto text-pos-badge text-on-surface-variant">F6</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setToolsOpen(false); onOpenPacks(); }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors text-left"
                >
                  <Package className="w-4 h-4 text-primary" />
                  Packs & lots
                  <span className="ml-auto text-pos-badge text-on-surface-variant">F7</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setToolsOpen(false); onOpenRefunds(); }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors text-left"
                >
                  <RotateCcw className="w-4 h-4 text-tertiary" />
                  Retours & remboursements
                </button>
              </div>
            )}
          </div>
        )}

        {/* Quick Add Button */}
        <button
          onClick={onOpenQuickAdd}
          className="flex items-center gap-1 bg-primary-container hover:bg-primary text-on-primary-container font-bold px-3 py-2 rounded-xl text-xs transition-colors shrink-0 shadow-[0_0_12px_rgba(16,185,129,0.25)]"
        >
          <Tag className="w-3.5 h-3.5" />
          <span>Ajout Rapide</span>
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
    <div className="flex-1 p-3 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 content-start">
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

    {/* Bottom Status strip */}
    <div className="flex items-center justify-between px-3.5 py-2 bg-surface-container border-t border-surface-container-high text-on-surface-variant text-pos-caption shrink-0">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onPopDrawer}
          className="flex items-center gap-1.5 hover:text-on-surface transition-colors cursor-pointer"
          title={drawerConnected ? 'Cliquer pour éjecter le tiroir-caisse (ou F8)' : 'Tiroir-caisse non branché'}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              drawerConnected ? 'bg-primary animate-pulse' : 'bg-surface-container-highest border border-on-surface-variant/40'
            }`}
          ></span>
          <span className={drawerConnected ? 'text-on-surface font-medium' : 'text-on-surface-variant'}>
            {drawerConnected ? 'Tiroir caisse prêt' : 'Tiroir caisse non branché'}
          </span>
        </button>
        <span>•</span>
        <span
          className="flex items-center gap-1.5"
          title={printerConnected ? 'Imprimante thermique connectée' : 'Imprimante thermique non branchée'}
        >
          <Printer
            className={`w-3.5 h-3.5 ${
              printerConnected ? 'text-secondary' : 'text-on-surface-variant/60'
            }`}
          />
          <span className={printerConnected ? 'text-on-surface font-medium' : 'text-on-surface-variant'}>
            {printerConnected ? 'Imprimante prête' : 'Imprimante non branchée'}
          </span>
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span>Catalogue v4.28</span>
        <span className="text-on-surface-variant/40">|</span>
        <button onClick={onRefreshData} className="hover:text-primary transition-colors flex items-center gap-1">
          <RefreshCw className="w-3 h-3" />
          <span>Rafraîchir stocks</span>
        </button>
      </div>
    </div>
  </div>
  );
};
