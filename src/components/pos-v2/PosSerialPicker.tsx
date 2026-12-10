import React, { useEffect, useState } from 'react';
import { AlertCircle, Barcode, ShieldCheck } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import type { PosSku } from './posTypes.js';

export interface PosSerial {
  id: string;
  sku_id: string;
  serial_number: string;
  status: string;
  warranty_until: string | null;
}

interface PosSerialPickerProps {
  sku: PosSku | null;
  onSelect: (serial: PosSerial) => void;
  onCancel: () => void;
}

/** One serial per unit. The server enforces IN_STOCK and one serial per line. */
export const PosSerialPicker: React.FC<PosSerialPickerProps> = ({ sku, onSelect, onCancel }) => {
  useModalScanPause(Boolean(sku));
  const [serials, setSerials] = useState<PosSerial[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sku) return;
    let alive = true;
    setError(null);
    setSerials([]);
    setSelectedId('');
    fetch(`/api/inventory/serials?sku_id=${encodeURIComponent(sku.id)}&status=IN_STOCK`)
      .then(res => res.json())
      .then(data => {
        if (!alive) return;
        const rows = Array.isArray(data) ? data : [];
        setSerials(rows);
        setSelectedId(rows[0]?.id || '');
        if (rows.length === 0) setError('Aucun numéro de série en stock pour cet article.');
      })
      .catch(() => {
        if (alive) setError('Numéros de série indisponibles. Réessayez après connexion.');
      });
    return () => {
      alive = false;
    };
  }, [sku?.id]);

  if (!sku) return null;
  const selected = serials.find(serial => serial.id === selectedId) || null;

  return (
    <Modal
      isOpen
      onClose={onCancel}
      title="Choisir le numéro de série"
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
            <ShieldCheck className="w-4 h-4" /> Utiliser cette série
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <p className="font-bold text-on-surface">{sku.name}</p>
        <p className="text-on-surface-variant">
          Cet article suit les numéros de série / IMEI. Une ligne = une unité ; choisissez le numéro
          qui quitte le magasin.
        </p>
        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 font-bold text-warning">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}
        <div className="space-y-2">
          {serials.map(serial => {
            const active = serial.id === selectedId;
            return (
              <button
                key={serial.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedId(serial.id)}
                className={`w-full rounded-xl border p-3 text-left ${
                  active
                    ? 'border-primary bg-primary/10'
                    : 'border-surface-container-highest/60 bg-surface-container-lowest'
                }`}
              >
                <span className="flex items-center gap-2 font-mono font-bold">
                  <Barcode className="w-4 h-4" /> {serial.serial_number}
                </span>
                <span className="mt-1 block text-[10px] text-on-surface-variant">
                  {serial.warranty_until ? `Garantie ${serial.warranty_until}` : 'Sans garantie'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
};
