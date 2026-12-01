import React, { useEffect, useState } from 'react';
import { Search, Tag, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { resolveLinePrice } from './posCart.js';
import { sellableSkus } from './posCatalog.js';
import type { PosCustomer, PosProductGroup, PosSku, PosUom } from './posTypes.js';

interface PosPriceLookupProps {
  isOpen: boolean;
  groups: PosProductGroup[];
  customer: PosCustomer | null;
  resellerEnabled?: boolean;
  onAdd: (sku: PosSku, uom: PosUom) => void;
  onClose: () => void;
}

export const PosPriceLookup: React.FC<PosPriceLookupProps> = ({ isOpen, groups, customer, resellerEnabled = true, onAdd, onClose }) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [search, setSearch] = useState('');
  useEffect(() => { if (isOpen) setSearch(''); }, [isOpen]);
  if (!isOpen) return null;

  const term = search.trim().toLowerCase();
  const rows = groups
    .flatMap(group => sellableSkus(group).map(sku => ({ group, sku })))
    .filter(({ group, sku }) => !term
      || group.name.toLowerCase().includes(term)
      || sku.code.toLowerCase().includes(term)
      || sku.barcodes.some(row => row.barcode.includes(term)))
    .slice(0, 30);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pos-lookup-title" className="w-full sm:max-w-lg max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="pos-lookup-title" className="font-headline font-bold text-base flex items-center gap-2"><Tag className="w-5 h-5 text-primary" /> Consultation de prix</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"><X className="w-5 h-5" /></button>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
          <input autoFocus aria-label="Rechercher un prix" value={search} onChange={event => setSearch(event.target.value)} placeholder="Nom, code ou code-barres…" className="pl-9 pr-3 min-h-[44px] rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm w-full" />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
          {rows.map(({ group, sku }) => (
            <div key={sku.id} className="rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 p-3 space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="font-bold text-sm">{group.name}{sku.variant_label ? ` · ${sku.variant_label}` : ''}</span>
                <span className="font-mono text-[11px] text-on-surface-variant">{sku.code}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {sku.uoms.map(uom => {
                  const price = resolveLinePrice(sku, uom, customer, resellerEnabled);
                  return (
                    <button key={uom.id} type="button" onClick={() => { onAdd(sku, uom); onClose(); }} className="min-h-[44px] px-3 rounded-lg bg-surface-container border border-surface-container-highest/60 text-left">
                      <span className="block text-[11px] font-bold">{uom.uom}</span>
                      <span className="block font-mono text-xs text-primary">{formatMoney(price.unitPrice)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {rows.length === 0 && <p className="text-center text-xs text-on-surface-variant py-8">Aucun article trouvé.</p>}
        </div>
      </div>
    </div>
  );
};
