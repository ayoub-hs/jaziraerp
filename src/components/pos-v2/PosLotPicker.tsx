import React, { useEffect, useState } from 'react';
import { AlertCircle, CalendarClock, PackageCheck } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { formatMoney } from '../../utils/formatters.js';
import type { PosSku } from './posTypes.js';

export interface PosLot {
  id: string;
  sku_id: string;
  lot_code: string;
  expiry_date: string | null;
  status: string;
  qty_base: number;
}

interface PosLotPickerProps {
  sku: PosSku | null;
  onSelect: (lot: PosLot) => void;
  onCancel: () => void;
}

/**
 * FEFO lot chooser. The server already orders available lots by expiry; the
 * first lot with stock is preselected so a tracked SKU can be sold without
 * bypassing the ledger.
 */
export const PosLotPicker: React.FC<PosLotPickerProps> = ({ sku, onSelect, onCancel }) => {
  useModalScanPause(Boolean(sku));
  const [lots, setLots] = useState<PosLot[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sku) return;
    let alive = true;
    setError(null);
    setLots([]);
    setSelectedId('');
    fetch(`/api/inventory/lots?sku_id=${encodeURIComponent(sku.id)}&status=AVAILABLE`)
      .then(res => res.json())
      .then(data => {
        if (!alive) return;
        const inStock = Array.isArray(data)
          ? data.filter((lot: PosLot) => Number(lot.qty_base) > 0)
          : [];
        const today = new Date().toISOString().slice(0, 10);
        const sellable = inStock.filter(
          (lot: PosLot) => !lot.expiry_date || String(lot.expiry_date).slice(0, 10) >= today
        );
        setLots(sellable);
        setSelectedId(sellable[0]?.id || '');
        if (sellable.length === 0) {
          setError(inStock.length > 0
            ? 'Tous les lots en stock sont périmés : vente refusée.'
            : 'Aucun lot disponible avec du stock pour cet article.');
        }
      })
      .catch(() => {
        if (alive) setError('Lots indisponibles. Réessayez après connexion.');
      });
    return () => {
      alive = false;
    };
  }, [sku?.id]);

  if (!sku) return null;
  const selected = lots.find(lot => lot.id === selectedId) || null;

  return (
    <Modal
      isOpen
      onClose={onCancel}
      title="Choisir le lot"
      size="sm"
      mobileSheet
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button type="button" onClick={onCancel} className="min-h-[44px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold">
            Annuler
          </button>
          <button
            type="button"
            disabled={!selected}
            onClick={() => selected && onSelect(selected)}
            className="min-h-[48px] px-3 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
          >
            <PackageCheck className="w-4 h-4" /> Utiliser ce lot
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <p className="font-bold text-on-surface">{sku.name}</p>
        <p className="text-on-surface-variant">
          Cet article suit les lots. Choisissez le lot à consommer ; le premier lot avec stock et la
          péremption la plus proche est sélectionné par défaut (FEFO).
        </p>
        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 font-bold text-warning">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}
        <div className="space-y-2">
          {lots.map(lot => {
            const active = lot.id === selectedId;
            return (
              <button
                key={lot.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedId(lot.id)}
                className={`w-full rounded-xl border p-3 text-left ${
                  active
                    ? 'border-primary bg-primary/10'
                    : 'border-surface-container-highest/60 bg-surface-container-lowest'
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold">{lot.lot_code}</span>
                  <span className="font-mono text-primary">{Number(lot.qty_base).toFixed(3)}</span>
                </span>
                <span className="mt-1 flex items-center gap-1 text-[10px] text-on-surface-variant">
                  <CalendarClock className="w-3 h-3" />
                  {lot.expiry_date ? `Péremption ${lot.expiry_date}` : 'Sans péremption'}
                </span>
              </button>
            );
          })}
        </div>
        {selected && (
          <p className="text-[10px] text-on-surface-variant">
            Stock du lot : {Number(selected.qty_base).toFixed(3)} · prix catalogue {formatMoney(sku.retail_price)}
          </p>
        )}
      </div>
    </Modal>
  );
};
