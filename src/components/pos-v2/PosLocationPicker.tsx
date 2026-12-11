import React, { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { Modal } from '../shared/Modal.js';

export interface PosStockLocation {
  id: string;
  name: string;
  type: string;
  active: number;
}

interface PosLocationPickerProps {
  isOpen: boolean;
  onClose: () => void;
  currentId: string;
  pendingSync: number;
  offline?: boolean;
  onSelect: (location: PosStockLocation) => void;
}

const TYPE_LABELS: Record<string, string> = {
  STORE: 'Magasin',
  WAREHOUSE: 'Entrepôt',
  VAN: 'Camion',
  POP_UP: 'Pop-up',
  MARKET: 'Marché'
};

/**
 * Per-device sale location picker. Switching while offline sales are pending
 * would deduct optimistic stock from the wrong place, so it is blocked until
 * the outbox is flushed.
 */
export const PosLocationPicker: React.FC<PosLocationPickerProps> = ({
  isOpen,
  onClose,
  currentId,
  pendingSync,
  offline = false,
  onSelect
}) => {
  const [locations, setLocations] = useState<PosStockLocation[]>([]);
  const [selectedId, setSelectedId] = useState(currentId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    setSelectedId(currentId);
    setError(null);
    setLoading(true);
    fetch('/api/inventory/locations')
      .then(async res => {
        const data = await res.json().catch(() => []);
        if (!res.ok) throw new Error(data?.error || 'Emplacements indisponibles.');
        return Array.isArray(data) ? data : [];
      })
      .then((rows: PosStockLocation[]) => {
        if (!alive) return;
        const active = rows.filter(row => Number(row.active) !== 0);
        setLocations(active);
        if (active.length === 0) setError('Aucun emplacement actif.');
      })
      .catch(err => {
        if (alive) setError(err?.message || 'Emplacements indisponibles.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [isOpen, currentId]);

  const selected = locations.find(row => row.id === selectedId) || null;
  const blocked = pendingSync > 0 || offline;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Emplacement de vente"
      size="sm"
      mobileSheet
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={!selected || blocked || loading}
            onClick={() => selected && onSelect(selected)}
            className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold disabled:opacity-40"
          >
            Utiliser cet emplacement
          </button>
        </div>
      }
    >
      <div className="space-y-2 text-xs">
        {blocked && (
          <p role="alert" className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-warning">
            {offline
              ? 'Hors-ligne : reconnectez-vous pour changer d’emplacement et recharger le stock.'
              : `${pendingSync} vente(s) en attente de synchronisation. Synchronisez avant de changer d’emplacement, sinon le stock local serait déduit du mauvais endroit.`}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-xl border border-error/40 bg-error-container/20 p-3 text-error">
            {error}
          </p>
        )}
        {loading && <p className="p-3 text-on-surface-variant">Chargement…</p>}
        {!loading && locations.length > 0 && (
          <div className="space-y-1.5" role="radiogroup" aria-label="Emplacement de vente">
            {locations.map(location => {
              const isSelected = location.id === selectedId;
              return (
                <button
                  key={location.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSelectedId(location.id)}
                  className={`flex w-full min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 text-left ${
                    isSelected
                      ? 'border-primary/50 bg-primary/10 text-on-surface'
                      : 'border-surface-container-highest/60 bg-surface-container-lowest text-on-surface-variant'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <MapPin className="h-4 w-4 shrink-0" />
                    <span className="truncate font-bold">{location.name}</span>
                  </span>
                  <span className="shrink-0 rounded-full border border-surface-container-highest/60 px-2 py-0.5 text-[10px] font-bold">
                    {TYPE_LABELS[location.type] || location.type}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <p className="text-on-surface-variant">
          Le stock affiché et les ventes de cet appareil utilisent cet emplacement. Les autres
          caisses gardent leur propre choix.
        </p>
      </div>
    </Modal>
  );
};
