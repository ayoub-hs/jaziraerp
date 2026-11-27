import React, { useState, useEffect } from 'react';
import { 
  ShoppingBag, 
  Plus, 
  Filter, 
  Clock, 
  CheckCircle2, 
  Package, 
  Truck, 
  CheckCheck, 
  XCircle, 
  Edit2, 
  Printer, 
  AlertCircle, 
  RefreshCw, 
  X, 
  ChevronRight,
  ArrowRight,
  Trash2,
  DollarSign,
  KeyRound,
  Copy,
  Check,
  ShieldOff
} from 'lucide-react';
import type { 
  ClientOrder, 
  ClientOrderStatus, 
  SkuCatalogItem,
  Customer, 
  DeliveryZone, 
  ContainerType 
} from '../../types/index.js';
import { formatMoney, formatDateTime } from '../../utils/formatters.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { DateInput } from '../shared/DateInput.js';
import { describeApiError, readApiError } from '../../utils/apiError.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface OrdersTabProps {
  skus: SkuCatalogItem[];
  customers: Customer[];
  containerTypes: ContainerType[];
  onConvertOrder?: (order: ClientOrder) => void;
  onPrintPreparationSlip?: (order: ClientOrder) => void;
  /** Historical order consultation when the online-ordering module is disabled. */
  readOnly?: boolean;
  /** Cancellation is destructive and remains ADMIN-only. */
  canCancel?: boolean;
  /** Portal token rotation/disable is ADMIN-only. */
  canManagePortalToken?: boolean;
}

export const OrdersTab: React.FC<OrdersTabProps> = ({
  skus,
  customers,
  containerTypes,
  onConvertOrder,
  onPrintPreparationSlip,
  readOnly = false,
  canCancel = true,
  canManagePortalToken = false
}) => {
  const { keyFor, clear: clearRequestKey } = useRequestKey();
  const [orders, setOrders] = useState<ClientOrder[]>([]);
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ClientOrderStatus>('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Portal ingest token (admin only, shown once on rotation)
  const [portalTokenStatus, setPortalTokenStatus] = useState<{
    configured: boolean;
    enabled: boolean;
    rotated_at: string | null;
  } | null>(null);
  const [portalTokenPlain, setPortalTokenPlain] = useState<string | null>(null);
  const [portalTokenBusy, setPortalTokenBusy] = useState(false);
  const [portalTokenError, setPortalTokenError] = useState<string | null>(null);
  const [portalTokenCopied, setPortalTokenCopied] = useState(false);

  // Modal: Create / Edit
  const [isModalOpen, setIsModalOpen] = useState(false);
  useDialogA11y<HTMLDivElement>(isModalOpen, () => setIsModalOpen(false), '[data-dialog="order-form"]');
  const [editingOrder, setEditingOrder] = useState<ClientOrder | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form Fields
  const [isGuest, setIsGuest] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [guestName, setGuestName] = useState('');
  const [phone, setPhone] = useState('');
  const [deliveryZoneId, setDeliveryZoneId] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
  const [paymentPreference, setPaymentPreference] = useState('CASH');
  const [notes, setNotes] = useState('');
  const [orderItems, setOrderItems] = useState<Array<{ sku_id: string; quantity: number }>>([]);
  const [containersReq, setContainersReq] = useState<Array<{ container_type_id: string; quantity: number }>>([]);

  // Modal: Cancel
  const [cancellingOrder, setCancellingOrder] = useState<ClientOrder | null>(null);
  useDialogA11y<HTMLDivElement>(Boolean(cancellingOrder), () => setCancellingOrder(null), '[data-dialog="order-cancel"]');
  const [cancellationReason, setCancellationReason] = useState('');
  const [isCancelling, setIsCancelling] = useState(false);

  useEffect(() => {
    loadOrders();
    loadZones();
    if (canManagePortalToken) {
      loadPortalTokenStatus();
    }
  }, [canManagePortalToken]);

  const loadOrders = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await fetch('/api/orders');
      if (!res.ok) {
        throw new Error(describeApiError(await readApiError(res, 'Erreur lors du chargement des commandes'), 'Erreur lors du chargement des commandes'));
      }
      const data: ClientOrder[] = await res.json();
      setOrders(data);
    } catch (err: any) {
      setError(err.message || 'Erreur lors du chargement des commandes');
    } finally {
      setIsLoading(false);
    }
  };

  const loadZones = async () => {
    try {
      const res = await fetch('/api/delivery-zones?active_only=true');
      if (res.ok) {
        const data: DeliveryZone[] = await res.json();
        setZones(data);
      }
    } catch {
      // non-blocking
    }
  };

  const loadPortalTokenStatus = async () => {
    try {
      const res = await fetch('/api/orders/portal-token');
      if (res.ok) {
        setPortalTokenStatus(await res.json());
      }
    } catch {
      // non-blocking; orders remain usable
    }
  };

  const rotatePortalToken = async () => {
    if (!window.confirm("Générer un nouveau jeton ? L'ancien jeton du portail cessera immédiatement de fonctionner.")) {
      return;
    }
    setPortalTokenBusy(true);
    setPortalTokenError(null);
    setPortalTokenCopied(false);
    try {
      const res = await fetch('/api/orders/portal-token/rotate', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Impossible de générer le jeton portail.');
      setPortalTokenPlain(data.token);
      setPortalTokenStatus({ configured: data.configured, enabled: data.enabled, rotated_at: data.rotated_at });
    } catch (err: any) {
      setPortalTokenError(err.message || 'Impossible de générer le jeton portail.');
    } finally {
      setPortalTokenBusy(false);
    }
  };

  const disablePortalToken = async () => {
    if (!window.confirm("Désactiver le portail ? Toute commande en ligne sera refusée jusqu'à la génération d'un nouveau jeton.")) {
      return;
    }
    setPortalTokenBusy(true);
    setPortalTokenError(null);
    setPortalTokenPlain(null);
    try {
      const res = await fetch('/api/orders/portal-token/disable', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Impossible de désactiver le jeton portail.');
      setPortalTokenStatus(data);
    } catch (err: any) {
      setPortalTokenError(err.message || 'Impossible de désactiver le jeton portail.');
    } finally {
      setPortalTokenBusy(false);
    }
  };

  const copyPortalToken = async () => {
    if (!portalTokenPlain) return;
    try {
      await navigator.clipboard.writeText(portalTokenPlain);
      setPortalTokenCopied(true);
      setTimeout(() => setPortalTokenCopied(false), 2500);
    } catch {
      setPortalTokenError('Copie automatique impossible. Sélectionnez le jeton manuellement.');
    }
  };

  // Pending count: NEW, CONFIRMED, PREPARING, OUT_FOR_DELIVERY
  const pendingCount = orders.filter(o => 
    o.status === 'NEW' || o.status === 'CONFIRMED' || o.status === 'PREPARING' || o.status === 'OUT_FOR_DELIVERY'
  ).length;

  const openNewOrderModal = () => {
    setEditingOrder(null);
    setIsGuest(false);
    setCustomerId(customers[0]?.id || '');
    setGuestName('');
    const firstCust = customers[0];
    setPhone(firstCust?.phone || '');
    setDeliveryAddress(firstCust?.address || '');
    setDeliveryZoneId(zones[0]?.id || '');
    setExpectedDeliveryDate('');
    setPaymentPreference('CASH');
    setNotes('');
    setOrderItems(skus.length > 0 ? [{ sku_id: skus[0].id, quantity: 1 }] : []);
    setContainersReq([]);
    setIsModalOpen(true);
    setError(null);
  };

  const openEditModal = (order: ClientOrder) => {
    if (order.status !== 'NEW' && order.status !== 'CONFIRMED') return;
    setEditingOrder(order);
    setIsGuest(!order.customer_id);
    setCustomerId(order.customer_id || '');
    setGuestName(order.guest_name || '');
    setPhone(order.phone || '');
    setDeliveryAddress(order.delivery_address || '');
    setDeliveryZoneId(order.delivery_zone_id || '');
    setExpectedDeliveryDate(order.expected_delivery_date || '');
    setPaymentPreference(order.payment_preference || 'CASH');
    setNotes(order.notes || '');
    setOrderItems(order.items?.map(i => ({ sku_id: i.sku_id || '', quantity: i.ordered_quantity })) || []);
    
    let parsedContainers: any[] = [];
    if (order.containers_requested) {
      if (typeof order.containers_requested === 'string') {
        try { parsedContainers = JSON.parse(order.containers_requested); } catch {}
      } else if (Array.isArray(order.containers_requested)) {
        parsedContainers = order.containers_requested;
      }
    }
    setContainersReq(parsedContainers);

    setIsModalOpen(true);
    setError(null);
  };

  const handleCustomerChange = (cid: string) => {
    setCustomerId(cid);
    const cust = customers.find(c => c.id === cid);
    if (cust) {
      if (cust.phone) setPhone(cust.phone);
      if (cust.address) setDeliveryAddress(cust.address);
    }
  };

  const handleAddItem = () => {
    if (skus.length === 0) return;
    setOrderItems(prev => [...prev, { sku_id: skus[0].id, quantity: 1 }]);
  };

  const handleRemoveItem = (idx: number) => {
    setOrderItems(prev => prev.filter((_, i) => i !== idx));
  };

  const handleItemChange = (idx: number, field: 'sku_id' | 'quantity', val: any) => {
    setOrderItems(prev => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], [field]: val };
      return copy;
    });
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (orderItems.length === 0) {
      setError('La commande doit contenir au moins un article.');
      return;
    }

    if (isGuest) {
      if (!guestName.trim()) {
        setError('Le nom du client de passage est obligatoire.');
        return;
      }
      if (!/^[2459]\d{7}$/.test(phone.trim())) {
        setError('Le numéro de téléphone doit comporter exactement 8 chiffres (commençant par 2, 4, 5 ou 9).');
        return;
      }
    } else {
      if (!customerId) {
        setError('Veuillez sélectionner un compte client.');
        return;
      }
    }

    if (!deliveryZoneId) {
      setError('Veuillez sélectionner une zone de livraison.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const payload: any = {
        delivery_zone_id: deliveryZoneId,
        delivery_address: deliveryAddress.trim() || undefined,
        expected_delivery_date: expectedDeliveryDate || undefined,
        payment_preference: paymentPreference,
        notes: notes.trim() || undefined,
        items: orderItems.map(i => ({ sku_id: i.sku_id, quantity: Number(i.quantity) })),
        containers_requested: containersReq.filter(c => c.quantity > 0)
      };

      if (isGuest) {
        payload.guest_name = guestName.trim();
        payload.phone = phone.trim();
      } else {
        payload.customer_id = customerId;
        payload.phone = phone.trim() || undefined;
      }

      if (editingOrder) {
        const signature = JSON.stringify({ action: 'edit', order_id: editingOrder.id, ...payload });
        const clientRequestId = keyFor(signature);
        payload.client_request_id = clientRequestId;
        const res = await fetch(`/api/orders/${editingOrder.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) {
          throw new Error(describeApiError(await readApiError(res, 'Erreur lors de la modification de la commande'), 'Erreur lors de la modification de la commande'));
        }
        clearRequestKey();
        setSuccessMsg(`Commande ${editingOrder.order_number} modifiée avec succès.`);
      } else {
        const signature = JSON.stringify({ action: 'create', ...payload });
        const clientRequestId = keyFor(signature);
        payload.client_request_id = clientRequestId;
        const res = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) {
          throw new Error(describeApiError(await readApiError(res, 'Erreur lors de la création de la commande'), 'Erreur lors de la création de la commande'));
        }
        clearRequestKey();
        setSuccessMsg('Nouvelle commande enregistrée avec succès.');
      }

      setIsModalOpen(false);
      await loadOrders();
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'enregistrement de la commande");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusTransition = async (orderId: string, nextStatus: ClientOrderStatus) => {
    try {
      setError(null);
      const res = await fetch(`/api/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus })
      });
      if (!res.ok) {
        throw new Error(describeApiError(await readApiError(res, 'Erreur lors de la mise à jour du statut'), 'Erreur lors de la mise à jour du statut'));
      }
      await loadOrders();
    } catch (err: any) {
      setError(err.message || 'Transition de statut refusée');
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancellingOrder) return;
    const trimmed = cancellationReason.trim();
    if (!trimmed) {
      setError("Le motif d'annulation est obligatoire.");
      return;
    }

    setIsCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${cancellingOrder.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: trimmed })
      });
      if (!res.ok) {
        throw new Error(describeApiError(await readApiError(res, "Erreur lors de l'annulation de la commande"), "Erreur lors de l'annulation de la commande"));
      }
      setCancellingOrder(null);
      setCancellationReason('');
      setSuccessMsg(`Commande ${cancellingOrder.order_number} annulée.`);
      await loadOrders();
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'annulation");
    } finally {
      setIsCancelling(false);
    }
  };

  const filteredOrders = orders.filter(o => {
    if (statusFilter === 'ALL') return true;
    return o.status === statusFilter;
  });

  const hasRemainingItems = (order: ClientOrder) =>
    (order.items || []).some(item => (item.delivered_quantity ?? item.ordered_quantity) < item.ordered_quantity);

  const getStatusBadge = (status: ClientOrderStatus, partiallyDelivered?: number) => {
    switch (status) {
      case 'NEW':
        return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-warning/15 text-warning">Nouveau</span>;
      case 'CONFIRMED':
        return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-info/15 text-info">Confirmé</span>;
      case 'PREPARING':
        return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-info/15 text-info">En préparation</span>;
      case 'OUT_FOR_DELIVERY':
        return partiallyDelivered
          ? <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-100 text-orange-800">Partielle</span>
          : <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800">En livraison</span>;
      case 'DELIVERED':
        return partiallyDelivered
          ? <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-100 text-orange-800">Partielle</span>
          : <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-success/15 text-success">Livré</span>;
      case 'CANCELLED':
        return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-error/15 text-error">Annulé</span>;
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header */}
      <div className="bg-surface-container p-5 rounded-2xl border border-surface-container-highest/60 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-warning/10 border border-warning/20 flex items-center justify-center text-warning">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-on-surface">Commandes Clients</h1>
              <span className="px-2.5 py-0.5 rounded-full bg-warning/20 text-warning text-xs font-bold border border-warning/30">
                {pendingCount} en attente
              </span>
            </div>
            <p className="text-xs text-on-surface-variant font-medium mt-0.5">
              Prise de commande, préparation, livraison et conversion en vente comptoir/livraison.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadOrders}
            disabled={isLoading}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high rounded-xl transition-colors"
            title="Rafraîchir"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={openNewOrderModal}
            disabled={readOnly}
            className="min-h-[44px] flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-on-warning-container rounded-xl text-xs font-bold transition-colors shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Nouvelle commande</span>
          </button>
        </div>
      </div>

      {readOnly && (
        <div className="p-3 rounded-xl border border-warning/30 bg-warning/10 text-warning text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Module Commandes en Ligne désactivé — consultation seule. Réactivez-le pour créer, modifier ou convertir des commandes.
        </div>
      )}

      {canManagePortalToken && (
        <div className="bg-surface-container rounded-2xl border border-surface-container-highest/60 shadow-sm p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                <KeyRound className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-on-surface">Portail de commandes — nœud séparé</h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Le portail appelle <code className="font-mono text-primary">POST /api/portal/orders</code> avec ce
                  jeton. Il ne partage jamais la base SQLite ni le processus du POS.
                </p>
              </div>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 ${
              portalTokenStatus?.enabled
                ? 'bg-primary/15 text-primary border-primary/30'
                : portalTokenStatus?.configured
                  ? 'bg-tertiary/15 text-tertiary border-tertiary/30'
                  : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest/60'
            }`}>
              {portalTokenStatus?.enabled ? 'Actif' : portalTokenStatus?.configured ? 'Désactivé' : 'Non configuré'}
            </span>
          </div>

          {portalTokenPlain && (
            <div className="p-3 rounded-xl border border-primary/30 bg-primary/10 space-y-2">
              <p className="text-xs font-bold text-primary flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Copiez ce jeton maintenant : il ne sera plus affiché.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  readOnly
                  value={portalTokenPlain}
                  aria-label="Jeton d'ingestion du portail"
                  onFocus={e => e.currentTarget.select()}
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-[11px] text-on-surface"
                />
                <button
                  type="button"
                  onClick={copyPortalToken}
                  className="min-h-[40px] px-3 py-2 rounded-lg bg-primary-container text-on-primary-container text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-90"
                >
                  {portalTokenCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {portalTokenCopied ? 'Copié' : 'Copier'}
                </button>
              </div>
              <p className="text-[10px] text-on-surface-variant">
                Stockez-le dans l'environnement du nœud portail, jamais dans ce back-office ni dans un ticket.
              </p>
            </div>
          )}

          {portalTokenError && (
            <div className="p-2.5 rounded-lg border border-error/30 bg-error-container/20 text-error text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {portalTokenError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={rotatePortalToken}
              disabled={portalTokenBusy || readOnly}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-primary-container text-on-primary-container text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90"
            >
              <KeyRound className="w-4 h-4" />
              {portalTokenBusy ? 'Traitement…' : portalTokenStatus?.configured ? 'Renouveler le jeton' : 'Générer un jeton'}
            </button>
            <button
              type="button"
              onClick={disablePortalToken}
              disabled={portalTokenBusy || readOnly || !portalTokenStatus?.enabled}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container-high border border-surface-container-highest/60 text-on-surface text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-surface-bright"
            >
              <ShieldOff className="w-4 h-4" />
              Désactiver le portail
            </button>
            {portalTokenStatus?.rotated_at && (
              <span className="text-[10px] text-on-surface-variant">
                Dernière rotation : {new Date(portalTokenStatus.rotated_at).toLocaleString('fr-FR')}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Notifications */}
      {error && (
        <div className="p-4 bg-error/10 border border-error/20 text-error rounded-xl flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-error" />
            <span className="font-semibold">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-error hover:text-error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-4 bg-success/10 border border-success/20 text-success rounded-xl flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-success" />
            <span className="font-semibold">{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-success hover:text-success"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs font-bold">
        {[
          { key: 'ALL', label: 'Toutes les commandes' },
          { key: 'NEW', label: 'Nouveau' },
          { key: 'CONFIRMED', label: 'Confirmé' },
          { key: 'PREPARING', label: 'En préparation' },
          { key: 'OUT_FOR_DELIVERY', label: 'En livraison' },
          { key: 'DELIVERED', label: 'Livré' },
          { key: 'CANCELLED', label: 'Annulé' }
        ].map(tab => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key as any)}
            className={`min-h-[44px] px-3.5 py-2 rounded-xl transition-colors whitespace-nowrap ${
              statusFilter === tab.key
                ? 'bg-amber-500 text-on-warning-container font-black shadow-sm'
                : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high border border-surface-container-highest/60'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Orders List Table */}
      <div className="bg-surface-container rounded-2xl border border-surface-container-highest/60 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold uppercase tracking-wider">
                <th className="py-3 px-4">N° Commande</th>
                <th className="py-3 px-4">Client / Contact</th>
                <th className="py-3 px-4">Zone & Adresse</th>
                <th className="py-3 px-4">Total TTC</th>
                <th className="py-3 px-4">Statut</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-on-surface-variant font-medium">
                    {isLoading ? 'Chargement des commandes...' : 'Aucune commande trouvée.'}
                  </td>
                </tr>
              ) : (
                filteredOrders.map(order => (
                  <tr key={order.id} className="hover:bg-surface-container-high/40 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="font-mono font-bold text-on-surface">{order.order_number}</div>
                      <div className="text-[11px] text-on-surface-variant mt-0.5">
                        {formatDateTime(order.created_at)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-on-surface">
                        {order.customer_name || order.guest_name || 'Client de passage'}
                      </div>
                      <div className="font-mono text-on-surface-variant text-[11px] mt-0.5">
                        {order.phone}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 max-w-xs">
                      <div className="font-bold text-on-surface">{order.delivery_zone_name || 'Zone'}</div>
                      <div className="text-on-surface-variant text-[11px] truncate mt-0.5" title={order.delivery_address}>
                        {order.delivery_address}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-mono font-bold text-on-surface text-sm">
                        {formatMoney(order.total_ttc)}
                      </div>
                      <div className="text-[11px] text-on-surface-variant">
                        dont {formatMoney(order.delivery_fee)} livraison
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      {getStatusBadge(order.status, order.partially_delivered || (order.status === 'DELIVERED' && hasRemainingItems(order) ? 1 : 0))}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        {/* Fiche de préparation */}
                        {onPrintPreparationSlip && (
                          <button
                            type="button"
                            onClick={() => onPrintPreparationSlip(order)}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high rounded-lg transition-colors"
                            title="Fiche de préparation"
                            aria-label="Fiche de préparation"
                          >
                            <Printer className="w-4 h-4 mr-1" />
                            <span>Fiche</span>
                          </button>
                        )}

                        {/* Edit at NEW or CONFIRMED */}
                        {!readOnly && (order.status === 'NEW' || order.status === 'CONFIRMED') && (
                          <button
                            type="button"
                            onClick={() => openEditModal(order)}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high rounded-lg transition-colors"
                            title="Modifier la commande"
                            aria-label="Modifier"
                          >
                            <Edit2 className="w-4 h-4 mr-1" />
                            <span>Modifier</span>
                          </button>
                        )}

                        {/* State transitions following server state machine */}
                        {!readOnly && order.status === 'NEW' && (
                          <button
                            type="button"
                            onClick={() => handleStatusTransition(order.id, 'CONFIRMED')}
                            className="min-h-[44px] flex items-center gap-1 px-3 py-1.5 bg-info/10 text-info hover:bg-info/20 rounded-lg font-bold transition-colors"
                            aria-label="Confirmer la commande"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Confirmer</span>
                          </button>
                        )}

                        {!readOnly && order.status === 'CONFIRMED' && (
                          <button
                            type="button"
                            onClick={() => handleStatusTransition(order.id, 'PREPARING')}
                            className="min-h-[44px] flex items-center gap-1 px-3 py-1.5 bg-info/10 text-info hover:bg-info/20 rounded-lg font-bold transition-colors"
                            aria-label="Préparer la commande"
                          >
                            <Package className="w-3.5 h-3.5" />
                            <span>Préparer</span>
                          </button>
                        )}

                        {!readOnly && order.status === 'PREPARING' && (
                          <button
                            type="button"
                            onClick={() => handleStatusTransition(order.id, 'OUT_FOR_DELIVERY')}
                            className="min-h-[44px] flex items-center gap-1 px-3 py-1.5 bg-purple-500/10 text-purple-400 hover:bg-purple-500/20 rounded-lg font-bold transition-colors"
                            aria-label="Expédier la commande"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>Expédier</span>
                          </button>
                        )}

                        {/* Conversion to Sale */}
                        {!readOnly && (order.status === 'CONFIRMED' || order.status === 'PREPARING' || order.status === 'OUT_FOR_DELIVERY' || (order.status === 'DELIVERED' && hasRemainingItems(order))) && onConvertOrder && (
                          <button
                            type="button"
                            onClick={() => onConvertOrder(order)}
                            className="min-h-[44px] flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold shadow-sm transition-colors"
                            aria-label={order.partially_delivered || order.status === 'DELIVERED' ? 'Livrer le reliquat' : 'Convertir en vente'}
                          >
                            <DollarSign className="w-3.5 h-3.5" />
                            <span>{order.partially_delivered || order.status === 'DELIVERED' ? 'Livrer le reliquat' : 'Convertir'}</span>
                          </button>
                        )}

                        {/* Cancel Button */}
                        {!readOnly && canCancel && order.status !== 'DELIVERED' && order.status !== 'CANCELLED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setCancellingOrder(order);
                              setCancellationReason('');
                            }}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 text-error hover:text-error hover:bg-error/10 rounded-lg transition-colors font-bold"
                            title="Annuler la commande"
                            aria-label="Annuler la commande"
                          >
                            <XCircle className="w-4 h-4 mr-1" />
                            <span>Annuler</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div data-dialog="order-form" className="bg-surface-container rounded-2xl shadow-2xl max-w-2xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 animate-in fade-in zoom-in-95 duration-150">
            <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-high/50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-warning/10 text-warning border border-warning/20 flex items-center justify-center">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-on-surface">
                    {editingOrder ? `Modifier Commande ${editingOrder.order_number}` : 'Nouvelle Commande Client'}
                  </h3>
                  <p className="text-pos-badge text-on-surface-variant">
                    {editingOrder ? 'Modification des articles et de la livraison' : 'Prise de commande comptoir ou livraison'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="Fermer"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitOrder} className="flex-1 min-h-0 flex flex-col">
              <div className="p-5 space-y-4 text-xs flex-1 min-h-0 overflow-y-auto">
                {/* Customer Picker / Guest Toggle */}
                <div className="bg-surface-container-high p-3.5 rounded-xl border border-surface-container-highest/60 space-y-3">
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-on-surface">
                      <input
                        type="radio"
                        name="customerMode"
                        checked={!isGuest}
                        onChange={() => setIsGuest(false)}
                        className="text-warning focus:ring-amber-500"
                      />
                      <span>Client Répertoire</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-on-surface">
                      <input
                        type="radio"
                        name="customerMode"
                        checked={isGuest}
                        onChange={() => setIsGuest(true)}
                        className="text-warning focus:ring-amber-500"
                      />
                      <span>Client de passage (Invité)</span>
                    </label>
                  </div>

                  {!isGuest ? (
                    <div>
                      <label htmlFor="order-customer-select" className="block font-bold text-on-surface-variant mb-1">
                        Sélectionner le Client *
                      </label>
                      <select
                        id="order-customer-select"
                        aria-label="Client"
                        value={customerId}
                        onChange={e => handleCustomerChange(e.target.value)}
                        className="w-full font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none bg-surface-container-high text-on-surface"
                      >
                        {customers.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.name} {c.phone ? `(${c.phone})` : ''} - {c.type}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="order-guest-name" className="block font-bold text-on-surface-variant mb-1">
                          Nom du client invité *
                        </label>
                        <input
                          id="order-guest-name"
                          type="text"
                          required
                          placeholder="ex. Ahmed Trabelsi"
                          value={guestName}
                          onChange={e => setGuestName(e.target.value)}
                          className="w-full font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none bg-surface-container-high text-on-surface"
                        />
                      </div>
                      <div>
                        <label htmlFor="order-phone" className="block font-bold text-on-surface-variant mb-1">
                          Téléphone (8 chiffres) *
                        </label>
                        <input
                          id="order-phone"
                          type="tel"
                          required
                          placeholder="ex. 98123456"
                          value={phone}
                          onChange={e => setPhone(e.target.value)}
                          className="w-full font-mono font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none bg-surface-container-high text-on-surface"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Zone & Delivery Address */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="order-zone-select" className="block font-bold text-on-surface-variant mb-1">
                      Zone de Livraison *
                    </label>
                    <select
                      id="order-zone-select"
                      value={deliveryZoneId}
                      onChange={e => setDeliveryZoneId(e.target.value)}
                      className="w-full font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none bg-surface-container-high text-on-surface"
                    >
                      {zones.map(z => (
                        <option key={z.id} value={z.id}>
                          {z.name} (+{formatMoney(z.fee)}, min {formatMoney(z.min_order_amount)})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="order-address" className="block font-bold text-on-surface-variant mb-1">
                      Adresse de Livraison *
                    </label>
                    <input
                      id="order-address"
                      type="text"
                      required
                      placeholder="ex. Route Houmt Souk km 2, Midoun"
                      value={deliveryAddress}
                      onChange={e => setDeliveryAddress(e.target.value)}
                      className="w-full font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none bg-surface-container-high text-on-surface"
                    />
                  </div>
                </div>

                {/* Date & Payment Preference */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="order-delivery-date" className="block font-bold text-on-surface-variant mb-1">
                      Date de Livraison Souhaitée
                    </label>
                    <DateInput
                      id="order-delivery-date"
                      value={expectedDeliveryDate}
                      onChange={setExpectedDeliveryDate}
                      valueFormat="ISO"
                      className="w-full min-h-[44px]"
                    />
                  </div>

                  <div>
                    <label htmlFor="order-payment-pref" className="block font-bold text-on-surface-variant mb-1">
                      Préférence de Paiement
                    </label>
                    <select
                      id="order-payment-pref"
                      value={paymentPreference}
                      onChange={e => setPaymentPreference(e.target.value)}
                      className="w-full font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none bg-surface-container-high text-on-surface"
                    >
                      <option value="CASH">Espèces</option>
                      <option value="CHECK">Chèque</option>
                      <option value="CARD">Carte Bancaire</option>
                      <option value="TRANSFER">Virement</option>
                      <option value="WALLET" disabled={isGuest}>Portefeuille Client {isGuest ? '(Invité non autorisé)' : ''}</option>
                      <option value="CREDIT" disabled={isGuest}>Vente à Crédit {isGuest ? '(Invité non autorisé)' : ''}</option>
                    </select>
                  </div>
                </div>

                {/* Items Section */}
                <div className="space-y-2 pt-2 border-t border-surface-container-highest/60">
                  <div className="flex items-center justify-between">
                    <label className="block font-black text-on-surface uppercase tracking-wider text-[11px]">
                      Articles de la Commande *
                    </label>
                    <button
                      type="button"
                      onClick={handleAddItem}
                      className="min-h-[44px] flex items-center gap-1.5 px-3 py-1.5 text-warning hover:bg-warning/10 font-bold rounded-lg transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Ajouter un article</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {orderItems.map((item, idx) => {
                      const prod = skus.find(s => s.id === item.sku_id);
                      return (
                        <div key={idx} className="flex items-center gap-2 bg-surface-container-high p-2 rounded-xl border border-surface-container-highest/60">
                          <select
                            value={item.sku_id}
                            onChange={e => handleItemChange(idx, 'sku_id', e.target.value)}
                            className="flex-1 font-semibold px-2 py-2 border border-surface-container-highest/60 rounded-lg text-xs bg-surface-container text-on-surface"
                          >
                            {skus.map(p => (
                              <option key={p.id} value={p.id}>
                                {p.product_name} {p.variant_label ? `(${p.variant_label})` : ''} — {formatMoney(p.retail_price)}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0.001"
                              step="any"
                              value={item.quantity}
                              onChange={e => handleItemChange(idx, 'quantity', e.target.value)}
                              className="w-20 font-bold font-mono px-2 py-2 border border-surface-container-highest/60 rounded-lg text-xs bg-surface-container text-on-surface text-center"
                            />
                            <span className="text-[11px] text-on-surface-variant font-semibold px-1">
                              {prod ? prod.base_uom : 'pc'}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-error hover:text-error hover:bg-error/10 rounded-lg transition-colors"
                            aria-label="Supprimer la ligne"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Notes */}
                <div>
                  <label htmlFor="order-notes" className="block font-bold text-on-surface-variant mb-1">
                    Notes & Instructions
                  </label>
                  <textarea
                    id="order-notes"
                    rows={2}
                    placeholder="Instructions particulières de livraison ou préparation..."
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    className="w-full font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none bg-surface-container-high text-on-surface"
                  />
                </div>
              </div>

              {/* Modal Footer */}
              <div className="shrink-0 flex gap-2.5 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-high/50">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant font-bold rounded-xl transition-colors"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 min-h-[44px] py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-on-warning-container font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5"
                >
                  <span>
                    {isSubmitting 
                      ? 'Enregistrement...' 
                      : (editingOrder ? 'Enregistrer les modifications' : 'Créer la commande')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel Order Modal */}
      {cancellingOrder && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div data-dialog="order-cancel" className="bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full p-5 space-y-4 border border-surface-container-highest/60 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-error">
              <div className="w-10 h-10 rounded-xl bg-error/10 flex items-center justify-center">
                <XCircle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-sm font-black text-on-surface">Annuler la Commande</h3>
                <p className="text-[11px] text-on-surface-variant font-mono">{cancellingOrder.order_number}</p>
              </div>
            </div>

            <div>
              <label htmlFor="cancel-reason" className="block font-bold text-on-surface-variant text-xs mb-1">
                Motif d'annulation *
              </label>
              <textarea
                id="cancel-reason"
                required
                rows={3}
                placeholder="Raison obligatoire (ex. client indisponible, erreur d'adresse, désistement)..."
                value={cancellationReason}
                onChange={e => setCancellationReason(e.target.value)}
                className="w-full text-xs font-semibold px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-rose-500 outline-none bg-surface-container-high text-on-surface"
              />
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setCancellingOrder(null)}
                className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant font-bold rounded-xl text-xs transition-colors"
              >
                Retour
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={isCancelling || !cancellationReason.trim()}
                className="flex-1 min-h-[44px] py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs shadow-sm transition-colors flex items-center justify-center"
              >
                <span>{isCancelling ? 'Annulation...' : "Confirmer l'annulation"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
