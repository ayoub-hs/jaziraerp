import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowRightLeft, CheckCircle2, Plus, RefreshCw, Warehouse } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { NumericInput } from '../shared/NumericInput.js';
import { SkuSearchSelect } from './SkuSearchSelect.js';
import type { SkuCatalogItem } from '../../types/index.js';
import { useConfirmDelete } from '../../hooks/useConfirmDelete.js';
import { useBackButton } from '../../utils/backButton.js';

interface StockLocation {
  id: string;
  name: string;
  type: string;
  parent_id: string | null;
  active: number;
}

interface LotStockRow {
  location_id: string;
  location_name: string;
  location_type: string;
  lot_id: string | null;
  lot_code: string | null;
  is_default_lot: number;
  expiry_date: string | null;
  qty: number;
  value: number;
  invoice_qty: number;
  libre_qty: number;
}

const LOCATION_TYPES: Array<{ value: string; label: string }> = [
  { value: 'STORE', label: 'Magasin' },
  { value: 'WAREHOUSE', label: 'Entrepôt' },
  { value: 'SHELF', label: 'Rayon' },
  { value: 'PRODUCTION', label: 'Production' },
  { value: 'VAN', label: 'Camionnette' },
  { value: 'POP_UP', label: 'Pop-up' },
  { value: 'MARKET', label: 'Marché' }
];

const typeLabel = (value: string) =>
  LOCATION_TYPES.find(type => type.value === value)?.label || value;

/**
 * Stock places and atomic transfers. Sales still use loc-main until the POS
 * location picker lands; this panel is the inventory-side management surface.
 */
export const StockLocationsPanel: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();

  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('STORE');
  const [newParent, setNewParent] = useState('');
  const [creating, setCreating] = useState(false);

  const [sku, setSku] = useState<SkuCatalogItem | null>(null);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [origin, setOrigin] = useState<'INVOICE' | 'NO_INVOICE'>('INVOICE');
  const [lotId, setLotId] = useState('');
  const [qty, setQty] = useState(1);
  const [stockRows, setStockRows] = useState<LotStockRow[]>([]);
  const [stockLoading, setStockLoading] = useState(false);
  const [transferring, setTransferring] = useState(false);

  const loadLocations = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/locations?active=all');
      const data = await res.json().catch(() => []);
      if (!res.ok) throw new Error(data.error || 'Échec du chargement des emplacements.');
      setLocations(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Échec du chargement des emplacements.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setNotice(null);
    setError(null);
    setSku(null);
    setStockRows([]);
    setLotId('');
    void loadLocations();
  }, [isOpen]);

  useEffect(() => {
    if (!sku) {
      setStockRows([]);
      return;
    }
    let cancelled = false;
    setStockLoading(true);
    fetch(`/api/inventory/stock-by-location?sku_id=${encodeURIComponent(sku.id)}`)
      .then(async res => {
        const data = await res.json().catch(() => []);
        if (!res.ok) throw new Error(data.error || 'Stock indisponible.');
        return data;
      })
      .then(data => {
        if (!cancelled) setStockRows(Array.isArray(data) ? data : []);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || 'Stock indisponible.');
      })
      .finally(() => {
        if (!cancelled) setStockLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sku?.id]);

  const activeLocations = useMemo(() => locations.filter(location => location.active), [locations]);

  useEffect(() => {
    if (!sku) return;
    const main = locations.find(location => location.id === 'loc-main' && location.active)
      || activeLocations[0];
    const nextFrom = fromId || main?.id || '';
    const nextTo = toId || activeLocations.find(location => location.id !== nextFrom)?.id || '';
    if (nextFrom && nextFrom !== fromId) setFromId(nextFrom);
    if (nextTo && nextTo !== toId) setToId(nextTo);
  }, [locations, fromId, toId, sku?.id, activeLocations]);

  const lotOptions = useMemo(() => {
    if (!sku || Number(sku.track_lots) !== 1) return [];
    const seen = new Set<string>();
    return stockRows
      .filter(row => row.location_id === fromId && row.lot_id && row.is_default_lot !== 1)
      .filter(row => (origin === 'INVOICE' ? row.invoice_qty : row.libre_qty) > 0)
      .filter(row => {
        if (!row.lot_id || seen.has(row.lot_id)) return false;
        seen.add(row.lot_id);
        return true;
      })
      .map(row => ({
        id: row.lot_id as string,
        label: `${row.lot_code}${row.expiry_date ? ` · ${row.expiry_date}` : ''}`
      }));
  }, [stockRows, fromId, origin, sku?.id, sku?.track_lots]);

  useEffect(() => {
    if (lotId && !lotOptions.some(option => option.id === lotId)) setLotId('');
  }, [lotOptions, lotId]);

  const available = useMemo(() => {
    if (!sku) return 0;
    return Math.max(0, stockRows
      .filter(row => row.location_id === fromId)
      .filter(row => !sku.track_lots || Number(sku.track_lots) !== 1 || row.lot_id === (lotId || null))
      .reduce((sum, row) => sum + (origin === 'INVOICE' ? row.invoice_qty : row.libre_qty), 0));
  }, [stockRows, fromId, origin, lotId, sku?.id, sku?.track_lots]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!newName.trim()) {
      setError('Le nom de l’emplacement est obligatoire.');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/inventory/locations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          type: newType,
          parent_id: newParent || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec de la création.');
      setNewName('');
      setNewParent('');
      setNotice(`Emplacement « ${data.name} » créé.`);
      await loadLocations();
    } catch (err: any) {
      setError(err?.message || 'Échec de la création.');
    } finally {
      setCreating(false);
    }
  };

  const handleDeactivate = (location: StockLocation) => {
    confirmDelete({
      title: 'Désactiver un emplacement',
      itemName: location.name,
      message: 'Un emplacement déjà utilisé est désactivé, jamais supprimé. Les ventes en cours ne changent pas.',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/inventory/locations/${encodeURIComponent(location.id)}`, {
            method: 'DELETE'
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Échec de la désactivation.');
          setNotice(`Emplacement « ${location.name} » désactivé.`);
          await loadLocations();
        } catch (err: any) {
          setError(err?.message || 'Échec de la désactivation.');
        }
      }
    });
  };

  const handleTransfer = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!sku) {
      setError('Sélectionnez un article à transférer.');
      return;
    }
    if (!fromId || !toId) {
      setError('Sélectionnez les emplacements source et destination.');
      return;
    }
    if (fromId === toId) {
      setError('Les emplacements source et destination doivent être différents.');
      return;
    }
    if (Number(sku.track_lots) === 1 && !lotId) {
      setError('Sélectionnez le lot à transférer.');
      return;
    }
    if (!Number(qty) || Number(qty) <= 0) {
      setError('La quantité doit être supérieure à zéro.');
      return;
    }
    if (Number(qty) > available + 0.0005) {
      setError(`Stock insuffisant à la source : ${available} disponible(s).`);
      return;
    }
    setTransferring(true);
    try {
      const res = await fetch('/api/inventory/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku_id: sku.id,
          from_location_id: fromId,
          to_location_id: toId,
          qty_base: Number(qty),
          stock_origin: origin,
          lot_id: Number(sku.track_lots) === 1 ? lotId : undefined,
          idempotency_key: `ui-transfer-${crypto.randomUUID()}`
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec du transfert.');
      setNotice(`Transfert de ${Number(qty)} × ${sku.product_name} effectué.`);
      const refreshed = await fetch(`/api/inventory/stock-by-location?sku_id=${encodeURIComponent(sku.id)}`);
      const rows = await refreshed.json().catch(() => []);
      setStockRows(Array.isArray(rows) ? rows : []);
    } catch (err: any) {
      setError(err?.message || 'Échec du transfert.');
    } finally {
      setTransferring(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Emplacements & transferts" size="lg" mobileSheet>
      <div className="space-y-5 text-xs">
        <div className="rounded-xl bg-surface-container-high/60 border border-surface-container-highest/60 p-3 flex items-start gap-2">
          <Warehouse className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <p className="text-on-surface-variant">
            Les ventes comptoir restent sur <span className="font-mono font-bold">loc-main</span>. Un
            transfert déplace le stock et sa valeur entre deux emplacements sans changer l’origine
            facturé / libre.
          </p>
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}
        {notice && (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 p-3 font-bold text-success">
            <CheckCircle2 className="w-4 h-4" /> {notice}
          </p>
        )}

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-bold uppercase tracking-wider text-on-surface-variant">Emplacements</h3>
            <button
              type="button"
              onClick={() => void loadLocations()}
              className="min-h-[36px] px-2.5 rounded-lg bg-surface-container border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualiser
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60">
            <table className="w-full text-left text-xs min-w-[480px]">
              <thead className="bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                <tr>
                  <th className="p-2">Nom</th>
                  <th className="p-2">Type</th>
                  <th className="p-2">Parent</th>
                  <th className="p-2">État</th>
                  <th className="p-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40">
                {locations.map(location => (
                  <tr key={location.id} className={location.active ? '' : 'opacity-60'}>
                    <td className="p-2 font-bold text-on-surface">
                      {location.name}
                      {location.id === 'loc-main' && (
                        <span className="ml-1.5 text-[9px] uppercase text-primary">principal</span>
                      )}
                    </td>
                    <td className="p-2 text-on-surface-variant">{typeLabel(location.type)}</td>
                    <td className="p-2 text-on-surface-variant">
                      {locations.find(row => row.id === location.parent_id)?.name || '—'}
                    </td>
                    <td className="p-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        location.active ? 'bg-success/15 text-success' : 'bg-surface-container-high text-on-surface-variant'
                      }`}>
                        {location.active ? 'Actif' : 'Inactif'}
                      </span>
                    </td>
                    <td className="p-2 text-right">
                      {location.active === 1 && location.id !== 'loc-main' && (
                        <button
                          type="button"
                          onClick={() => handleDeactivate(location)}
                          className="min-h-[36px] px-2.5 rounded-lg bg-surface-container-high border border-surface-container-highest/60 text-[11px] font-bold hover:text-error"
                        >
                          Désactiver
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {locations.length === 0 && !loading && (
                  <tr>
                    <td colSpan={5} className="p-5 text-center text-on-surface-variant">Aucun emplacement.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3">
          <h3 className="font-bold uppercase tracking-wider text-on-surface-variant">Nouvel emplacement</h3>
          <form onSubmit={handleCreate} className="mt-2 grid grid-cols-1 sm:grid-cols-[1fr_170px_170px_auto] gap-2 items-end">
            <label className="block font-bold text-on-surface">
              Nom
              <input
                type="text"
                aria-label="Nom du nouvel emplacement"
                value={newName}
                onChange={event => setNewName(event.target.value)}
                placeholder="Camionnette Sfax"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
              />
            </label>
            <label className="block font-bold text-on-surface">
              Type
              <select
                aria-label="Type du nouvel emplacement"
                value={newType}
                onChange={event => setNewType(event.target.value)}
                className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
              >
                {LOCATION_TYPES.map(type => (
                  <option key={type.value} value={type.value}>{type.label}</option>
                ))}
              </select>
            </label>
            <label className="block font-bold text-on-surface">
              Parent
              <select
                aria-label="Parent du nouvel emplacement"
                value={newParent}
                onChange={event => setNewParent(event.target.value)}
                className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
              >
                <option value="">Aucun</option>
                {activeLocations.map(location => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={creating}
              className="min-h-[44px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Plus className="w-4 h-4" /> Créer
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3">
          <h3 className="font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
            <ArrowRightLeft className="w-4 h-4" /> Transférer du stock
          </h3>
          <form onSubmit={handleTransfer} className="mt-2 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block font-bold text-on-surface">
                Article
                <div className="mt-1">
                  <SkuSearchSelect
                    value={sku?.id || ''}
                    ariaLabel="Article à transférer"
                    onChange={selected => {
                      setSku(selected);
                      setLotId('');
                    }}
                  />
                </div>
              </label>
              <label className="block font-bold text-on-surface">
                Quantité (unité de base)
                <NumericInput
                  min={0.001}
                  step="any"
                  aria-label="Quantité à transférer"
                  value={qty}
                  onValueChange={setQty}
                  className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container text-right font-mono text-xs"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block font-bold text-on-surface">
                Depuis
                <select
                  aria-label="Emplacement source"
                  value={fromId}
                  onChange={event => {
                    setFromId(event.target.value);
                    setLotId('');
                  }}
                  className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                >
                  <option value="">Choisir…</option>
                  {activeLocations.map(location => (
                    <option key={location.id} value={location.id}>{location.name}</option>
                  ))}
                </select>
              </label>
              <label className="block font-bold text-on-surface">
                Vers
                <select
                  aria-label="Emplacement destination"
                  value={toId}
                  onChange={event => setToId(event.target.value)}
                  className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                >
                  <option value="">Choisir…</option>
                  {activeLocations.map(location => (
                    <option key={location.id} value={location.id}>{location.name}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <span className="font-bold text-on-surface">Origine</span>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={origin === 'INVOICE'}
                    onClick={() => setOrigin('INVOICE')}
                    className={`min-h-[44px] rounded-xl border text-xs font-bold ${
                      origin === 'INVOICE'
                        ? 'bg-primary/15 border-primary/50 text-primary'
                        : 'bg-surface-container border-surface-container-highest/60 text-on-surface-variant'
                    }`}
                  >
                    Facturé
                  </button>
                  <button
                    type="button"
                    aria-pressed={origin === 'NO_INVOICE'}
                    onClick={() => setOrigin('NO_INVOICE')}
                    className={`min-h-[44px] rounded-xl border text-xs font-bold ${
                      origin === 'NO_INVOICE'
                        ? 'bg-warning/15 border-warning/50 text-warning'
                        : 'bg-surface-container border-surface-container-highest/60 text-on-surface-variant'
                    }`}
                  >
                    Libre
                  </button>
                </div>
              </div>
              <label className="block font-bold text-on-surface">
                Lot {Number(sku?.track_lots) === 1 ? '(obligatoire)' : '(optionnel)'}
                <select
                  aria-label="Lot à transférer"
                  value={lotId}
                  onChange={event => setLotId(event.target.value)}
                  disabled={!sku || stockLoading}
                  className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface disabled:opacity-40"
                >
                  <option value="">{Number(sku?.track_lots) === 1 ? 'Choisir un lot…' : 'Lot automatique'}</option>
                  {lotOptions.map(option => (
                    <option key={option.id} value={option.id}>{option.label}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-on-surface-variant">
                Disponible à la source :{' '}
                <span className={`font-mono font-bold ${available > 0 ? 'text-success' : 'text-error'}`}>
                  {available}
                </span>
                {sku ? ` · ${sku.product_name}` : ''}
              </p>
              <button
                type="submit"
                disabled={transferring || !sku || available <= 0}
                className="min-h-[48px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
              >
                <ArrowRightLeft className="w-4 h-4" />
                {transferring ? 'Transfert…' : 'Transférer'}
              </button>
            </div>
          </form>
        </section>
      </div>
      {confirmDeleteModal}
    </Modal>
  );
};
