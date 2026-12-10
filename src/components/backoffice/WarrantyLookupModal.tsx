import React, { useEffect, useState } from 'react';
import { AlertCircle, Printer, RefreshCw, Search, ShieldCheck, ShieldOff, Wrench } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { formatDate } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { SerialRepairPrintModal, type RepairPrintData } from './SerialRepairPrintModal.js';

interface SerialMatch {
  id: string;
  sku_id: string;
  serial_number: string;
  status: string;
  warranty_until: string | null;
  warranty_status: 'IN_WARRANTY' | 'EXPIRED' | 'NONE';
  sku_code: string;
  sku_name: string;
  variant_label: string | null;
  product_name: string;
  receipt_number: string | null;
  sale_date: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  purchase_number: string | null;
  purchase_date: string | null;
  supplier_name: string | null;
}

const REPAIR_META: Record<string, { label: string; className: string }> = {
  RECEIVED: { label: 'Reçu', className: 'bg-warning/15 text-warning' },
  IN_REPAIR: { label: 'En réparation', className: 'bg-info/15 text-info' },
  READY: { label: 'Prêt', className: 'bg-success/15 text-success' },
  RETURNED: { label: 'Rendu', className: 'bg-surface-container-high text-on-surface-variant' },
  CANCELLED: { label: 'Annulé', className: 'bg-surface-container-high text-on-surface-variant' }
};

const WARRANTY_META: Record<string, { label: string; className: string; icon: React.ReactNode }> = {
  IN_WARRANTY: {
    label: 'Sous garantie',
    className: 'bg-success/15 text-success',
    icon: <ShieldCheck className="w-3.5 h-3.5" />
  },
  EXPIRED: {
    label: 'Garantie expirée',
    className: 'bg-error-container/40 text-error',
    icon: <ShieldOff className="w-3.5 h-3.5" />
  },
  NONE: {
    label: 'Sans garantie',
    className: 'bg-surface-container-high text-on-surface-variant',
    icon: <ShieldOff className="w-3.5 h-3.5" />
  }
};

const RepairCard: React.FC<{
  repair: any;
  onAdvance: (repair: any, status: string) => void;
  onPrint: (repair: RepairPrintData) => void;
}> = ({ repair, onAdvance, onPrint }) => {
  const meta = REPAIR_META[repair.status] || REPAIR_META.RECEIVED;
  return (
    <div className="rounded-lg bg-surface-container p-2 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="font-mono font-bold text-on-surface">{repair.ticket_number}</span>
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${meta.className}`}>{meta.label}</span>
      </div>
      <p className="text-[11px] text-on-surface">
        {repair.serial_number} · {repair.product_name}
        {repair.customer_name ? ` · ${repair.customer_name}` : ''}
      </p>
      <p className="text-on-surface-variant">{repair.fault}</p>
      <div className="flex flex-wrap justify-end gap-1.5">
        {repair.status === 'RECEIVED' && (
          <button
            type="button"
            onClick={() => onAdvance(repair, 'IN_REPAIR')}
            className="min-h-[34px] px-2.5 rounded-lg bg-info/15 border border-info/40 text-info font-bold inline-flex items-center gap-1"
          >
            <Wrench className="w-3 h-3" /> Prise en charge
          </button>
        )}
        {(repair.status === 'RECEIVED' || repair.status === 'IN_REPAIR') && (
          <button
            type="button"
            onClick={() => onAdvance(repair, 'READY')}
            className="min-h-[34px] px-2.5 rounded-lg bg-success/15 border border-success/40 text-success font-bold"
          >
            Prêt
          </button>
        )}
        {repair.status === 'READY' && (
          <button
            type="button"
            onClick={() => onAdvance(repair, 'RETURNED')}
            className="min-h-[34px] px-2.5 rounded-lg bg-success/15 border border-success/40 text-success font-bold inline-flex items-center gap-1"
          >
            <ShieldCheck className="w-3 h-3" /> Rendu au client
          </button>
        )}
        {['RECEIVED', 'IN_REPAIR', 'READY'].includes(repair.status) && (
          <button
            type="button"
            onClick={() => onAdvance(repair, 'CANCELLED')}
            className="min-h-[34px] px-2.5 rounded-lg bg-surface-container-high border border-surface-container-highest/60 font-bold"
          >
            Annuler
          </button>
        )}
        <button
          type="button"
          onClick={() => onPrint(repair)}
          className="min-h-[34px] px-2.5 rounded-lg bg-surface-container-high border border-surface-container-highest/60 font-bold inline-flex items-center gap-1"
        >
          <Printer className="w-3 h-3" /> Bon
        </button>
      </div>
    </div>
  );
};

/**
 * Cross-SKU serial lookup for the counter: scan/type an IMEI, see the sale,
 * customer and warranty, and move a sold unit into repair (and back).
 */
export const WarrantyLookupModal: React.FC<{ isOpen: boolean; canEdit: boolean; onClose: () => void }> = ({
  isOpen,
  canEdit,
  onClose
}) => {
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [serialNumber, setSerialNumber] = useState('');
  const [matches, setMatches] = useState<SerialMatch[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repairsBySerial, setRepairsBySerial] = useState<Record<string, any[]>>({});
  const [repairFormSerial, setRepairFormSerial] = useState<string | null>(null);
  const [fault, setFault] = useState('');
  const [repairNotes, setRepairNotes] = useState('');
  const [savingRepair, setSavingRepair] = useState(false);
  const [openRepairs, setOpenRepairs] = useState<any[]>([]);
  const [printRepair, setPrintRepair] = useState<RepairPrintData | null>(null);

  const loadOpenRepairs = async () => {
    try {
      const res = await fetch('/api/inventory/repairs?open=1&limit=50');
      const rows = await res.json().catch(() => []);
      setOpenRepairs(Array.isArray(rows) ? rows : []);
    } catch {
      setOpenRepairs([]);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSerialNumber('');
    setMatches([]);
    setSearched(false);
    setRepairsBySerial({});
    setRepairFormSerial(null);
    setFault('');
    setRepairNotes('');
    setPrintRepair(null);
    void loadOpenRepairs();
  }, [isOpen]);

  const loadRepairs = async (serialIds: string[]) => {
    const entries = await Promise.all(serialIds.map(async serialId => {
      try {
        const res = await fetch(`/api/inventory/repairs?serial_id=${encodeURIComponent(serialId)}&limit=20`);
        const rows = await res.json().catch(() => []);
        return [serialId, Array.isArray(rows) ? rows : []] as const;
      } catch {
        return [serialId, []] as const;
      }
    }));
    setRepairsBySerial(Object.fromEntries(entries));
  };

  const search = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const term = serialNumber.trim();
    if (!term) {
      setError('Saisissez un numéro de série / IMEI.');
      return;
    }
    setLoading(true);
    setError(null);
    setSearched(false);
    try {
      const res = await fetch(`/api/inventory/serials/lookup?serial_number=${encodeURIComponent(term)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Recherche indisponible.');
      const rows = Array.isArray(data.matches) ? data.matches : [];
      setMatches(rows);
      setSearched(true);
      await loadRepairs(rows.map((row: SerialMatch) => row.id));
      await loadOpenRepairs();
    } catch (err: any) {
      setError(err?.message || 'Recherche indisponible.');
      setMatches([]);
    } finally {
      setLoading(false);
    }
  };

  const submitRepair = async (match: SerialMatch) => {
    if (!fault.trim()) {
      setError('La panne ou le motif du SAV est obligatoire.');
      return;
    }
    setSavingRepair(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/serials/${encodeURIComponent(match.id)}/repairs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fault: fault.trim(), notes: repairNotes.trim() || null })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Ouverture du SAV impossible.');
      setRepairFormSerial(null);
      setFault('');
      setRepairNotes('');
      await search();
    } catch (err: any) {
      setError(err?.message || 'Ouverture du SAV impossible.');
    } finally {
      setSavingRepair(false);
    }
  };

  const advanceRepair = async (repair: any, status: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/inventory/repairs/${encodeURIComponent(repair.id)}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Mise à jour du SAV impossible.');
      await search();
    } catch (err: any) {
      setError(err?.message || 'Mise à jour du SAV impossible.');
    }
  };

  const changeStatus = async (match: SerialMatch, status: 'IN_REPAIR' | 'SOLD') => {
    setError(null);
    try {
      const res = await fetch(`/api/inventory/serials/${encodeURIComponent(match.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Changement de statut impossible.');
      await search();
    } catch (err: any) {
      setError(err?.message || 'Changement de statut impossible.');
    }
  };

  if (!isOpen) return null;

  return (
    <>
    <Modal isOpen={isOpen} onClose={onClose} title="Garantie & SAV" size="md" mobileSheet>
      <div className="space-y-4 text-xs">
        <form onSubmit={search} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
          <label className="block flex-1 font-bold text-on-surface">
            Numéro de série / IMEI
            <input
              type="text"
              inputMode="numeric"
              value={serialNumber}
              onChange={event => setSerialNumber(event.target.value)}
              placeholder="356789012345678"
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-xs text-on-surface"
            />
          </label>
          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
          >
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Rechercher
          </button>
        </form>

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}

        {openRepairs.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-bold uppercase tracking-wider text-on-surface-variant">
                SAV en cours ({openRepairs.length})
              </h3>
              <button
                type="button"
                onClick={() => void loadOpenRepairs()}
                className="min-h-[32px] px-2 rounded-lg bg-surface-container border border-surface-container-highest/60 font-bold inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Actualiser
              </button>
            </div>
            {openRepairs.map(repair => (
              <RepairCard
                key={repair.id}
                repair={repair}
                onAdvance={(row, status) => void advanceRepair(row, status)}
                onPrint={setPrintRepair}
              />
            ))}
          </div>
        )}

        {searched && matches.length === 0 && (
          <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 font-bold text-warning">
            Aucune série trouvée pour ce numéro.
          </p>
        )}

        {matches.map(match => {
          const warranty = WARRANTY_META[match.warranty_status] || WARRANTY_META.NONE;
          return (
            <div key={match.id} className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-on-surface">{match.product_name}</p>
                  <p className="text-[11px] text-on-surface-variant">
                    {match.sku_name}
                    {match.variant_label ? ` · ${match.variant_label}` : ''} ·{' '}
                    <span className="font-mono">{match.sku_code}</span>
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${warranty.className}`}>
                  {warranty.icon} {warranty.label}
                </span>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Série</dt>
                  <dd className="font-mono font-bold text-on-surface">{match.serial_number}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Statut</dt>
                  <dd className="font-bold text-on-surface">{match.status}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Garantie jusqu’au</dt>
                  <dd className="font-mono text-on-surface">
                    {match.warranty_until ? formatDate(match.warranty_until) : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Vente</dt>
                  <dd className="font-mono text-on-surface">
                    {match.receipt_number ? `${match.receipt_number} · ${formatDate(match.sale_date)}` : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Client</dt>
                  <dd className="text-on-surface">
                    {match.customer_name || 'Client comptoir'}
                    {match.customer_phone ? ` · ${match.customer_phone}` : ''}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Achat</dt>
                  <dd className="font-mono text-on-surface">
                    {match.purchase_number ? `${match.purchase_number} · ${match.supplier_name || ''}` : '—'}
                  </dd>
                </div>
              </dl>

              {canEdit && (() => {
                const repairs = repairsBySerial[match.id] || [];
                const openRepair = repairs.find(repair =>
                  ['RECEIVED', 'IN_REPAIR', 'READY'].includes(repair.status)
                );
                return (
                  <div className="pt-1 border-t border-surface-container-highest/40 space-y-2">
                    {repairs.map(repair => (
                      <RepairCard
                        key={repair.id}
                        repair={repair}
                        onAdvance={(row, status) => void advanceRepair(row, status)}
                        onPrint={setPrintRepair}
                      />
                    ))}

                    {match.status === 'SOLD' && !openRepair && repairFormSerial !== match.id && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setRepairFormSerial(match.id);
                            setFault('');
                            setRepairNotes('');
                          }}
                          className="min-h-[40px] px-3 rounded-xl bg-info/15 border border-info/40 text-info font-bold inline-flex items-center gap-1.5"
                        >
                          <Wrench className="w-3.5 h-3.5" /> Ouvrir un SAV
                        </button>
                      </div>
                    )}

                    {repairFormSerial === match.id && (
                      <div className="rounded-lg border border-info/40 bg-info/5 p-2 space-y-2">
                        <label className="block font-bold text-on-surface">
                          Panne / motif *
                          <input
                            type="text"
                            aria-label="Panne du SAV"
                            value={fault}
                            onChange={event => setFault(event.target.value)}
                            placeholder="Écran fissuré, ne démarre plus…"
                            className="mt-1 w-full min-h-[38px] px-2 rounded-lg border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                          />
                        </label>
                        <label className="block font-bold text-on-surface">
                          Notes
                          <input
                            type="text"
                            value={repairNotes}
                            onChange={event => setRepairNotes(event.target.value)}
                            className="mt-1 w-full min-h-[38px] px-2 rounded-lg border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                          />
                        </label>
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRepairFormSerial(null)}
                            className="min-h-[38px] px-2.5 rounded-lg bg-surface-container border border-surface-container-highest/60 font-bold"
                          >
                            Annuler
                          </button>
                          <button
                            type="button"
                            disabled={savingRepair}
                            onClick={() => void submitRepair(match)}
                            className="min-h-[38px] px-3 rounded-lg bg-primary-container text-on-primary-container font-bold disabled:opacity-40"
                          >
                            {savingRepair ? 'Ouverture…' : 'Créer le ticket SAV'}
                          </button>
                        </div>
                      </div>
                    )}

                    {match.status === 'IN_REPAIR' && !openRepair && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => void changeStatus(match, 'SOLD')}
                          className="min-h-[38px] px-3 rounded-lg bg-success/15 border border-success/40 text-success font-bold inline-flex items-center gap-1.5"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" /> Retour client (sans ticket)
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
    </Modal>
    <SerialRepairPrintModal repair={printRepair} onClose={() => setPrintRepair(null)} />
    </>
  );
};
