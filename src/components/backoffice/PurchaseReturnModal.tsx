import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle, RotateCcw, X } from 'lucide-react';
import { DateInput } from '../shared/DateInput.js';
import { formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface PurchaseReturnItemLine {
  id: string;
  item_name: string;
  quantity: number;
  unit_cost: number;
  line_total_ttc?: number | null;
  returnable_quantity?: number;
  material_unit?: string | null;
}

interface PurchaseSerialLine {
  id: string;
  purchase_item_id: string;
  serial_number: string;
  status: string;
}

interface PurchaseForReturn {
  id: string;
  purchase_number: string;
  supplier_name: string;
  total_amount: number;
  date: string;
  has_invoice?: number;
  items: PurchaseReturnItemLine[];
  serials?: PurchaseSerialLine[];
}

interface PurchaseReturnModalProps {
  isOpen: boolean;
  purchaseId: string | null;
  onClose: () => void;
  onCreated?: (result: any) => void;
}

export const PurchaseReturnModal: React.FC<PurchaseReturnModalProps> = ({
  isOpen,
  purchaseId,
  onClose,
  onCreated
}) => {
  useModalScanPause(isOpen);
  useBackButton(() => {
    if (isOpen) {
      onClose();
      return true;
    }
    return false;
  }, isOpen);

  const { keyFor, clear: clearRequestKey } = useRequestKey();
  const [purchase, setPurchase] = useState<PurchaseForReturn | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [serialIds, setSerialIds] = useState<Record<string, string[]>>({});
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !purchaseId) {
      setPurchase(null);
      setQuantities({});
      setSerialIds({});
      setReason('');
      setNotes('');
      setError(null);
      setSuccess(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSuccess(null);
    setDate(new Date().toISOString().slice(0, 10));
    fetch(`/api/purchases/${purchaseId}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Achat introuvable.');
        return data as PurchaseForReturn;
      })
      .then(data => {
        if (cancelled) return;
        setPurchase(data);
        const initial: Record<string, string> = {};
        for (const item of data.items || []) {
          initial[item.id] = '';
        }
        setQuantities(initial);
        setSerialIds({});
      })
      .catch(err => {
        if (!cancelled) setError(err.message || 'Impossible de charger l’achat.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, purchaseId]);

  const lines = useMemo(() => {
    return (purchase?.items || []).map(item => {
      const returnable = Math.max(0, Number(item.returnable_quantity ?? item.quantity) || 0);
      const requested = Number(quantities[item.id] || 0);
      const quantity = Number.isFinite(requested) ? Math.min(Math.max(requested, 0), returnable) : 0;
      const unitTtc = item.quantity > 0
        ? (Number(item.line_total_ttc) || Number(item.unit_cost) * item.quantity) / item.quantity
        : Number(item.unit_cost) || 0;
      return {
        ...item,
        returnable,
        requested: quantity,
        serials: (purchase?.serials || []).filter(serial => serial.purchase_item_id === item.id),
        selected_serial_ids: serialIds[item.id] || [],
        estimated_ttc: Math.round(unitTtc * quantity * 1000) / 1000
      };
    });
  }, [purchase, quantities, serialIds]);

  const selectedLines = lines.filter(line => line.requested > 0);
  const estimatedTotal = selectedLines.reduce((sum, line) => sum + line.estimated_ttc, 0);

  const handleQuantityChange = (id: string, value: string) => {
    setQuantities(prev => ({ ...prev, [id]: value }));
    const qty = Math.max(0, Math.floor(Number(value) || 0));
    setSerialIds(prev => ({ ...prev, [id]: (prev[id] || []).slice(0, qty) }));
  };

  const toggleSerial = (lineId: string, serialId: string, max: number) => {
    setSerialIds(prev => {
      const current = prev[lineId] || [];
      if (current.includes(serialId)) {
        return { ...prev, [lineId]: current.filter(id => id !== serialId) };
      }
      if (current.length >= max) return prev;
      return { ...prev, [lineId]: [...current, serialId] };
    });
  };

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!purchase || !purchaseId) return;
    if (!reason.trim()) {
      setError('Le motif du retour est obligatoire.');
      return;
    }
    if (selectedLines.length === 0) {
      setError('Saisissez au moins une quantité à retourner.');
      return;
    }
    for (const line of selectedLines) {
      if (line.serials.length > 0) {
        if (Math.abs(line.requested - Math.round(line.requested)) > 0.0005) {
          setError(`La ligne « ${line.item_name} » se retourne en unités entières.`);
          return;
        }
        if (line.selected_serial_ids.length !== Math.round(line.requested)) {
          setError(
            `Sélectionnez ${Math.round(line.requested)} série(s) pour « ${line.item_name} » ` +
            `(${line.selected_serial_ids.length} sélectionnée(s)).`
          );
          return;
        }
      }
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const clientRequestId = keyFor(JSON.stringify({
        purchaseId,
        reason: reason.trim(),
        date,
        items: selectedLines.map(line => ({
          id: line.id,
          quantity: line.requested,
          serial_ids: line.selected_serial_ids
        }))
      }));
      const res = await fetch(`/api/purchases/${purchaseId}/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_request_id: clientRequestId,
          date,
          reason: reason.trim(),
          notes: notes.trim() || null,
          items: selectedLines.map(line => ({
            purchase_item_id: line.id,
            quantity: line.requested,
            serial_ids: line.serials.length > 0 ? line.selected_serial_ids : undefined
          }))
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Retour fournisseur impossible.');
      clearRequestKey();
      setSuccess(
        `${data.return?.is_fiscal === 0 ? 'Retour interne' : 'Avoir'} ${data.return?.return_number || ''} créé : ${formatMoney(data.return?.total_ttc || 0)}. ` +
        (Number(data.return?.debt_reduced) > 0 ? `Dette réduite de ${formatMoney(data.return.debt_reduced)}. ` : '') +
        (Number(data.return?.credit_added) > 0 ? `Crédit fournisseur +${formatMoney(data.return.credit_added)}.` : '')
      );
      setQuantities(prev => {
        const next = { ...prev };
        for (const line of selectedLines) next[line.id] = '';
        return next;
      });
      setSerialIds(prev => {
        const next = { ...prev };
        for (const line of selectedLines) delete next[line.id];
        return next;
      });
      setReason('');
      setNotes('');
      onCreated?.(data);
    } catch (err: any) {
      setError(err.message || 'Retour fournisseur impossible.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container text-on-surface rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col border border-surface-container-highest/60">
        <div className="px-5 py-4 border-b border-surface-container-highest/60 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-warning/10 border border-warning/20 text-warning flex items-center justify-center">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-black">{purchase?.has_invoice === 0 ? 'Retour interne (sans facture)' : 'Retour fournisseur'}</h2>
              <p className="text-xs text-on-surface-variant">
                {purchase ? `${purchase.purchase_number} · ${purchase.supplier_name}` : 'Chargement…'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs font-semibold text-error flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-xs font-semibold text-success flex items-center gap-2">
              <CheckCircle className="w-4 h-4 shrink-0" />
              {success}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm text-on-surface-variant">Chargement de l’achat…</div>
          ) : purchase ? (
            <form onSubmit={submit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block">
                  <span className="text-[11px] font-bold uppercase text-on-surface-variant">Date du retour</span>
                  <DateInput
                    value={date}
                    onChange={setDate}
                    valueFormat="ISO"
                    className="mt-1 w-full min-h-[44px]"
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="text-[11px] font-bold uppercase text-on-surface-variant">Motif *</span>
                  <input
                    type="text"
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    placeholder="Marchandise endommagée, erreur de livraison…"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                  />
                </label>
              </div>

              <div className="rounded-xl border border-surface-container-highest/60 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                    <tr>
                      <th className="p-2.5">Article</th>
                      <th className="p-2.5 text-right">Acheté</th>
                      <th className="p-2.5 text-right">Déjà retourné</th>
                      <th className="p-2.5 text-right">Retournable</th>
                      <th className="p-2.5 text-right">Qté à retourner</th>
                      <th className="p-2.5 text-right">Est. TTC</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40">
                    {lines.map(line => (
                      <React.Fragment key={line.id}>
                        <tr>
                          <td className="p-2.5 font-semibold text-on-surface">
                            {line.item_name}
                            <span className="ml-1.5 text-[10px] text-on-surface-variant font-normal">
                              SKU
                            </span>
                          </td>
                          <td className="p-2.5 text-right font-mono">{line.quantity}</td>
                          <td className="p-2.5 text-right font-mono">
                            {Math.max(0, line.quantity - line.returnable)}
                          </td>
                          <td className="p-2.5 text-right font-mono font-bold">{line.returnable}</td>
                          <td className="p-2.5 text-right">
                            <input
                              type="number"
                              min={0}
                              max={line.returnable}
                              step="0.001"
                              aria-label={`Quantité à retourner ${line.item_name}`}
                              value={quantities[line.id] ?? ''}
                              onChange={e => handleQuantityChange(line.id, e.target.value)}
                              disabled={line.returnable <= 0}
                              className="w-24 min-h-[36px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-right font-mono text-xs text-on-surface outline-none focus:border-primary/60 disabled:opacity-40"
                            />
                          </td>
                          <td className="p-2.5 text-right font-mono">{formatMoney(line.estimated_ttc)}</td>
                        </tr>
                        {line.serials.length > 0 && (
                          <tr>
                            <td colSpan={6} className="px-2.5 pb-2.5 bg-surface-container-low/40">
                              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                                Séries / IMEI à retourner — {line.selected_serial_ids.length} / {Math.max(0, Math.round(line.requested))}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {line.serials.map(serial => {
                                  const selected = line.selected_serial_ids.includes(serial.id);
                                  const available = serial.status === 'IN_STOCK';
                                  return (
                                    <button
                                      key={serial.id}
                                      type="button"
                                      aria-pressed={selected}
                                      disabled={!available}
                                      onClick={() => toggleSerial(line.id, serial.id, Math.round(line.requested))}
                                      className={`min-h-[32px] px-2 rounded-lg border font-mono text-[11px] font-bold ${
                                        selected
                                          ? 'bg-primary/15 border-primary/50 text-primary'
                                          : 'bg-surface-container border-surface-container-highest/60 text-on-surface-variant'
                                      } disabled:opacity-40`}
                                      title={available ? serial.serial_number : `${serial.serial_number} (${serial.status})`}
                                    >
                                      {serial.serial_number}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>

              <label className="block">
                <span className="text-[11px] font-bold uppercase text-on-surface-variant">Notes</span>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="mt-1 w-full p-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                />
              </label>

              <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-low p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-on-surface-variant">
                  {selectedLines.length} ligne(s) · montant estimé TTC
                </div>
                <div className="font-mono font-black text-sm text-warning">{formatMoney(estimatedTotal)}</div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-xs font-bold text-on-surface"
                >
                  Fermer
                </button>
                <button
                  type="submit"
                  disabled={submitting || selectedLines.length === 0 || !reason.trim()}
                  className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary text-xs font-bold disabled:opacity-50"
                >
                  {submitting ? 'Enregistrement…' : 'Créer l’avoir fournisseur'}
                </button>
              </div>
            </form>
          ) : (
            <div className="py-12 text-center text-sm text-on-surface-variant">Achat introuvable.</div>
          )}
        </div>
      </div>
    </div>
  );
};
