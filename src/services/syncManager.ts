import { clientDb, type LocalCustomer, type LocalSku, type LocalTaxCatalog, type LocalCheckoutIntent, type PendingSyncItem } from '../db/clientDb.js';
import { getShopInfo } from './shopInfo.js';
import { buildOfflineTaxSnapshot } from './offlineTax.js';
import { roundMoney } from '../utils/formatters.js';
import { rememberReceiptNumber } from './deviceIdentity.js';
import { allocateStockOrigin, TICKET_STOCK_PRIORITY } from '../../shared/stockOrigin.js';
import {
  broadcastCatalogueApplied,
  broadcastFlushGeneration,
  broadcastLocalSaleSeq,
  bumpFlushGeneration,
  bumpLocalSaleSeq,
  bumpSyncMetaNumber,
  markLastSyncAt
} from './syncMeta.js';

export type SyncState = 'ONLINE_SYNCED' | 'OFFLINE_PENDING' | 'SYNCING';

export interface OfflineSaleItemInput {
  sku_id: string;
  quantity: number;
  unit_price: number;
  discount_amount?: number;
  tax_profile_id?: string | null;
  uom_id?: string | null;
  lot_id?: string | null;
  serial_id?: string | null;
  qty_base?: number;
  pack_multiplier?: number | null;
  is_quick_add?: boolean;
  quick_add_name?: string | null;
  name?: string;
  loan_container?: boolean;
  container_type_id?: string | null;
  description?: string;
  product_name_snapshot?: string | null;
  size_label_snapshot?: string | null;
  pack_label_snapshot?: string | null;
  barcode_snapshot?: string | null;
  stock_origin?: 'AUTO' | 'INVOICE' | 'NO_INVOICE';
  stock_invoice_qty_base?: number;
  stock_libre_qty_base?: number;
}

export interface OfflineSaleInput {
  session_id?: string | null;
  customer_id?: string | null;
  date?: string;
  items: OfflineSaleItemInput[];
  cash_paid?: number;
  cash_tendered?: number;
  cash_rounding_mode?: string | null;
  card_paid?: number;
  check_paid?: number;
  traite_paid?: number;
  transfer_paid?: number;
  wallet_paid?: number;
  credit_amount?: number;
  check_number?: string | null;
  check_bank?: string | null;
  cheque_reference?: string | null;
  card_reference?: string | null;
  traite_number?: string | null;
  traite_bank?: string | null;
  traite_due_date?: string | null;
  transfer_reference?: string | null;
  transfer_bank?: string | null;
  cashier_id?: string | null;
  client_request_id?: string;
  total_discount?: number;
  /** Online-only coupon; never queued in the offline outbox. */
  promotion_code?: string | null;
  /** Online-only link to the refund this replacement sale completes. */
  exchange_refund_id?: string | null;
  /** Device stock location; frozen into the queued sale. */
  location_id?: string | null;
  /** T37: temp id of the rejected offline sale this payload corrects. */
  corrects_temp_client_id?: string | null;
  /** Points redeemed; online only. */
  loyalty_points_redeemed?: number;
  device_id?: string | null;
  receipt_number?: string | null;
  subtotal_ht?: number;
  fodec_amount?: number;
  timbre_amount?: number;
  total_due?: number;
  document_type?: 'TICKET' | 'FACTURE';
  is_export?: number;
  export_reference?: string | null;
  vat_retention_paid?: number;
  vat_retention_override?: 'AUTO' | 'FORCE' | 'NONE';
  fiscal_origin_mode?: 'LEGACY' | 'ENABLED';
  approval_token?: string;
  amount_to_collect?: number;
  tva_amount?: number;
  tva_rate?: number;
  total_ttc?: number;
  tax_breakdown?: any[];
  tax_snapshot?: any;
  shop_snapshot?: any;
  customer_snapshot?: any;
}

/** Flattens product models into the SKU rows PosV2 can sell offline. */
export function flattenCatalogForOffline(models: any[]): LocalSku[] {
  const rows: LocalSku[] = [];
  for (const model of Array.isArray(models) ? models : []) {
    for (const sku of Array.isArray(model?.skus) ? model.skus : []) {
      const primary = (sku.barcodes || []).find((barcode: any) => barcode.is_primary)
        || (sku.barcodes || [])[0];
      rows.push({
        id: sku.id,
        model_id: model.id,
        product_name: model.name,
        category_name: model.category_name ?? null,
        item_type: model.item_type || 'SIMPLE',
        stock_role: model.stock_role ?? null,
        code: sku.code,
        name: sku.name,
        variant_label: sku.variant_label ?? null,
        base_uom: sku.base_uom || 'pc',
        barcode: primary?.barcode || null,
        retail_price: Number(sku.retail_price) || 0,
        wholesale_price: Number(sku.wholesale_price) || 0,
        stock_quantity: Number(sku.stock_quantity) || 0,
        stock_invoice_quantity: Number(sku.stock_invoice_quantity) || 0,
        stock_libre_quantity: Number(sku.stock_libre_quantity) || 0,
        min_stock: Number(sku.min_stock) || 0,
        stock_policy: sku.stock_policy === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE',
        track_stock: Number(sku.track_stock) === 0 ? 0 : 1,
        track_lots: Number(sku.track_lots) === 1 ? 1 : 0,
        track_serials: Number(sku.track_serials) === 1 ? 1 : 0,
        image_url: sku.image_url ?? null,
        is_sellable: Number(sku.is_sellable) === 0 ? 0 : 1,
        tax_profile_id: sku.tax_profile_id ?? null,
        allow_decimal_qty: sku.allow_decimal_qty ?? null,
        container_type_id: sku.container_type_id ?? null,
        active: Number(sku.active) === 0 ? 0 : 1,
        uoms: (Array.isArray(sku.uoms) ? sku.uoms : []).map((uom: any) => ({
          id: uom.id,
          uom: uom.uom,
          factor_to_base: Number(uom.factor_to_base) || 1,
          use_for_sale: uom.use_for_sale === undefined ? 1 : Number(uom.use_for_sale),
          retail_price_override: uom.retail_price_override ?? null,
          wholesale_price_override: uom.wholesale_price_override ?? null,
          allow_decimal_qty: uom.allow_decimal_qty ?? null
        })),
        barcodes: (Array.isArray(sku.barcodes) ? sku.barcodes : []).map((barcode: any) => ({
          barcode: barcode.barcode,
          sku_uom_id: barcode.sku_uom_id ?? null,
          is_primary: barcode.is_primary ?? 0
        })),
        option_values: Array.isArray(sku.option_values) ? sku.option_values : [],
        options: Array.isArray(model.options) ? model.options : []
      });
    }
  }
  return rows;
}

interface LocalOriginAllocation {
  invoice: number;
  libre: number;
}

/**
 * Mirrors the server's vente comptoir split against the local pool mirror.
 * LEGACY keeps the historical single-pool behaviour; ENABLED allocates the
 * preferred pool first (stock libre by default) and the remainder to the other
 * pool. A vente facturée is online-only and never reaches this helper.
 */
export function allocateLocalStockOrigin(
  sku: LocalSku,
  qtyBase: number,
  mode: 'LEGACY' | 'ENABLED'
): LocalOriginAllocation {
  const allocation = allocateStockOrigin({
    qty: Math.max(0, roundMoney(qtyBase)),
    qtyBase: Math.max(0, roundMoney(qtyBase)),
    packMultiplier: 1,
    preferred: TICKET_STOCK_PRIORITY,
    availablePreferred: Math.max(0, Number(sku.stock_libre_quantity ?? 0) || 0),
    mode
  });
  return { invoice: allocation.invoice_qty_base, libre: allocation.libre_qty_base };
}

/**
 * Serializes outbox flushes and catalogue snapshot applies across tabs. The
 * lock is never held across a network fetch: callers fetch first, then wrap
 * only the generation check + local apply.
 */
export async function withSyncFlushLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
  if (locks?.request) {
    return locks.request('jazira-sync-flush', fn);
  }
  return fn();
}

/**
 * SKUs whose optimistic local stock must survive a server snapshot:
 * - every SALE still in the outbox (review/failed/uncertain/queued);
 * - an UNKNOWN intent that the server proved absent after the 60 s timeout.
 *
 * A pending sale keeps only its own SKUs, never the whole 5k mirror.
 */
export function collectStuckReferences(
  queueItems: PendingSyncItem[],
  intents: LocalCheckoutIntent[]
): { skuIds: Set<string>; customerIds: Set<string> } {
  const skuIds = new Set<string>();
  const customerIds = new Set<string>();
  for (const item of Array.isArray(queueItems) ? queueItems : []) {
    if (item.action_type !== 'SALE' || !item.payload) continue;
    for (const line of Array.isArray(item.payload.items) ? item.payload.items : []) {
      if (line?.sku_id && !line.is_quick_add) skuIds.add(String(line.sku_id));
    }
    if (item.payload.customer_id) customerIds.add(String(item.payload.customer_id));
  }
  for (const intent of Array.isArray(intents) ? intents : []) {
    if (intent.status === 'UNKNOWN' && intent.not_found_after_timeout) {
      for (const line of intent.stock_items || []) {
        if (line?.sku_id) skuIds.add(String(line.sku_id));
      }
    }
  }
  return { skuIds, customerIds };
}

export class SyncManager {
  private state: SyncState = 'ONLINE_SYNCED';
  private listeners: Array<(state: SyncState, pendingCount: number, reviewCount: number) => void> = [];
  private isFlushing = false;
  private flushPromise: Promise<{ processed: number }> | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.handleNetworkChange());
      window.addEventListener('offline', () => this.handleNetworkChange());
    }
  }

  public subscribe(fn: (state: SyncState, pendingCount: number, reviewCount: number) => void): () => void {
    this.listeners.push(fn);
    this.notify();
    return () => {
      this.listeners = this.listeners.filter(l => l !== fn);
    };
  }

  public getState(): SyncState {
    return this.state;
  }

  public async getPendingCount(): Promise<number> {
    try {
      return await clientDb.pending_sync_queue.filter(i => !i.superseded_by).count();
    } catch {
      return 0;
    }
  }

  public async getReviewCount(): Promise<number> {
    try {
      return await clientDb.pending_sync_queue.filter(i => Boolean(i.needs_review)).count();
    } catch {
      return 0;
    }
  }

  public async getReviewItems(): Promise<PendingSyncItem[]> {
    try {
      return await clientDb.pending_sync_queue.filter(i => Boolean(i.needs_review)).toArray();
    } catch {
      return [];
    }
  }

  public async retryReviewItems(): Promise<void> {
    const items = await this.getReviewItems();
    for (const item of items) {
      if (item.queue_id) {
        await clientDb.pending_sync_queue.update(item.queue_id, {
          needs_review: false,
          error: undefined
        });
      }
    }
    await this.flushSyncQueue();
  }

  /**
   * T37: corrects a rejected offline sale. The server audits the correction
   * (and burns any manager grant) FIRST; only then are the original
   * optimistic stock/wallet/debt effects restored — exactly once, guarded by
   * `restored_at` — and the corrected sale queued as a new linked record.
   * The original queue row is kept, marked superseded, and excluded from
   * review, pending counts and future flushes.
   */
  public async correctReviewSale(
    tempClientId: string,
    corrected: {
      items: OfflineSaleItemInput[];
      cash_paid?: number;
      cash_tendered?: number;
      card_paid?: number;
      check_paid?: number;
      traite_paid?: number;
      transfer_paid?: number;
      wallet_paid?: number;
      credit_amount?: number;
    },
    opts?: { approvalPin?: string }
  ): Promise<string> {
    const item = await clientDb.pending_sync_queue.where('temp_client_id').equals(tempClientId).first();
    if (!item?.queue_id) {
      throw new Error('Opération introuvable dans la file locale.');
    }
    if (item.action_type !== 'SALE') {
      throw new Error('Seules les ventes hors-ligne peuvent être corrigées ici.');
    }
    if (item.superseded_by) {
      throw new Error('Cette vente a déjà été corrigée.');
    }
    const original = item.payload || {};
    const newRequestId = crypto.randomUUID();

    const callCorrect = async (approvalToken?: string) => fetch('/api/sync/review/correct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        temp_client_id: tempClientId,
        new_client_request_id: newRequestId,
        original_error: item.error || null,
        ...(approvalToken ? { approval_token: approvalToken } : {})
      })
    });

    let res = await callCorrect();
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data?.code === 'APPROVAL_REQUIRED' && data?.entity_hash) {
        if (!opts?.approvalPin) {
          throw new Error(data.error || 'Cette correction requiert l’approbation d’un responsable ou d’un administrateur.');
        }
        const { requestApprovalGrant } = await import('./adminSession.js');
        const grant = await requestApprovalGrant(opts.approvalPin, 'OFFLINE_SALE_CORRECTION', String(data.entity_hash), {});
        res = await callCorrect(grant.approval_token);
        if (!res.ok) {
          const retryData = await res.json().catch(() => ({}));
          throw new Error(retryData?.error || 'Correction refusée par le serveur.');
        }
      } else {
        throw new Error(data?.error || 'Correction refusée par le serveur.');
      }
    }

    if (!item.restored_at) {
      await this.restoreQueuedSale(original);
      await clientDb.pending_sync_queue.update(item.queue_id, { restored_at: new Date().toISOString() });
    }

    const originalItems: any[] = Array.isArray(original.items) ? original.items : [];
    const sameLines = corrected.items.length === originalItems.length && corrected.items.every((line, index) => {
      const prev = originalItems[index] || {};
      return String(line.sku_id || '') === String(prev.sku_id || '')
        && Number(line.quantity) === Number(prev.quantity)
        && Number(line.unit_price) === Number(prev.unit_price)
        && Number(line.discount_amount || 0) === Number(prev.discount_amount || 0);
    });
    const subtotal = roundMoney(corrected.items.reduce(
      (sum, line) => sum + Number(line.unit_price || 0) * Number(line.quantity || 0) - Number(line.discount_amount || 0),
      0
    ));
    const totalDiscount = roundMoney(Math.min(Math.max(0, Number(original.total_discount) || 0), subtotal));

    let taxSnapshot = original.tax_snapshot;
    let totalTtc = roundMoney(subtotal - totalDiscount);
    let subtotalHt = Number(original.subtotal_ht) || 0;
    let tvaAmount = Number(original.tva_amount) || 0;
    let fodecAmount = Number(original.fodec_amount) || 0;
    let totalDue = original.total_due;
    let amountToCollect = original.amount_to_collect;
    if (!sameLines) {
      const catalog = await this.getCachedTaxCatalog();
      if (!catalog) {
        throw new Error('Catalogue fiscal hors-ligne indisponible : synchronisez la caisse avant de corriger les lignes.');
      }
      const built = buildOfflineTaxSnapshot({
        items: corrected.items.map(line => ({
          tax_profile_id: line.tax_profile_id || null,
          line_total: roundMoney(Number(line.unit_price || 0) * Number(line.quantity || 0) - Number(line.discount_amount || 0))
        })),
        profiles: catalog.profiles,
        defaultSaleTaxProfileId: catalog.default_sale_tax_profile_id ?? null,
        globalDiscount: totalDiscount,
        date: original.date
      });
      taxSnapshot = built.snapshot;
      totalTtc = built.total_ttc;
      subtotalHt = built.subtotal_ht;
      tvaAmount = built.tva_amount;
      fodecAmount = built.fodec_amount;
      const timbre = Number(original.timbre_amount) || 0;
      totalDue = roundMoney(totalTtc + timbre);
      amountToCollect = roundMoney(totalDue - (Number(original.vat_retention_paid) || 0));
    }

    const correctedPayload: OfflineSaleInput = {
      ...original,
      items: corrected.items,
      cash_paid: corrected.cash_paid,
      cash_tendered: corrected.cash_tendered,
      card_paid: corrected.card_paid,
      check_paid: corrected.check_paid,
      traite_paid: corrected.traite_paid,
      transfer_paid: corrected.transfer_paid,
      wallet_paid: corrected.wallet_paid,
      credit_amount: corrected.credit_amount,
      total_discount: totalDiscount,
      total_ttc: totalTtc,
      subtotal_ht: subtotalHt,
      tva_amount: tvaAmount,
      fodec_amount: fodecAmount,
      total_due: totalDue,
      amount_to_collect: amountToCollect,
      tax_snapshot: taxSnapshot,
      corrects_temp_client_id: tempClientId,
      client_request_id: newRequestId,
      date: original.date,
      receipt_number: original.receipt_number
    };

    const newTempId = await this.queueOfflineSale(correctedPayload, newRequestId);
    await clientDb.pending_sync_queue.update(item.queue_id, {
      needs_review: false,
      error: undefined,
      superseded_by: newTempId,
      corrected_at: new Date().toISOString()
    });
    await this.notify();
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      this.flushSyncQueue().catch(err => console.error('[SyncManager] Correction flush error:', err));
    }
    return newTempId;
  }

  /**
   * Voids a review item after an ADMIN has given a reason. The server writes
   * the audit entry first; only then is the local optimistic wallet/stock
   * restored and the queue row removed.
   */
  public async voidReviewItem(tempClientId: string, reason: string): Promise<void> {
    const item = await clientDb.pending_sync_queue.where('temp_client_id').equals(tempClientId).first();
    if (!item?.queue_id) {
      throw new Error('Opération introuvable dans la file locale.');
    }
    const res = await fetch('/api/sync/review/void', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        temp_client_id: tempClientId,
        action_type: item.action_type,
        reason
      })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Échec de l’annulation de l’opération.');
    }
    if (item.action_type === 'SALE') {
      await this.restoreQueuedSale(item.payload);
    }
    await clientDb.pending_sync_queue.delete(item.queue_id);
    await this.notify();
  }

  private async notify() {
    const count = await this.getPendingCount();
    const reviewCount = await this.getReviewCount();
    for (const listener of this.listeners) {
      listener(this.state, count, reviewCount);
    }
  }

  private async handleNetworkChange() {
    if (navigator.onLine) {
      const count = await this.getPendingCount();
      const reviewCount = await this.getReviewCount();
      if (count > reviewCount) {
        await this.flushSyncQueue();
      } else if (reviewCount > 0) {
        this.state = 'OFFLINE_PENDING';
        await this.notify();
      } else {
        this.state = 'ONLINE_SYNCED';
        await this.notify();
      }
    } else {
      this.state = 'OFFLINE_PENDING';
      await this.notify();
    }
  }

  private async runLocalTransaction<T>(fn: () => Promise<T>): Promise<T> {
    // Node/Vitest has no IndexedDB. Production always takes the real Dexie
    // transaction so wallet, stock, outbox and integrity counters commit or
    // roll back together.
    if (typeof indexedDB === 'undefined') {
      return fn();
    }
    return clientDb.transaction(
      'rw',
      [
        clientDb.skus,
        clientDb.customers,
        clientDb.pending_sync_queue,
        clientDb.checkout_intent,
        clientDb.sync_meta,
        clientDb.applied_sales
      ],
      fn
    );
  }

  /**
   * Replicates the server catalogue into IndexedDB in one bulk transaction.
   *
   * The server snapshot is authoritative except for SKUs still represented in
   * the outbox (or an UNKNOWN intent proven absent after 60 s). Those keep
   * their current local stock; every unrelated SKU takes server stock. Rows
   * that disappeared from the server are deleted in the same pass unless they
   * are stuck, so deactivated SKUs do not linger in the offline mirror.
   */
  public async cacheCatalog(models: any[], customers?: LocalCustomer[]): Promise<void> {
    const rows = flattenCatalogForOffline(models);
    // Never wipe a valid local mirror because a stale server returned the
    // pre-v2 flat product shape (no `skus` array).
    if (Array.isArray(models) && models.length > 0 && rows.length === 0) {
      console.warn('[SyncManager] Catalogue cache skipped: server returned no SKU rows.');
      return;
    }

    const perf = typeof performance !== 'undefined' ? performance : null;
    perf?.mark?.('pos-cache-write-start');
    try {
      await this.runLocalTransaction(async () => {
        const queueItems = await clientDb.pending_sync_queue.toArray();
        const intents = await clientDb.checkout_intent.toArray();
        const stuck = collectStuckReferences(queueItems, intents);

        // A 304 skips this method entirely. On a 200, read the current rows
        // and write only those whose full record changed; a single sale then
        // touches one SKU instead of rewriting all 5,000.
        const existingCount = await clientDb.skus.count();
        const existing = existingCount > 0
          ? await clientDb.skus.bulkGet(rows.map(row => row.id))
          : [];
        const existingById = new Map(
          existing.filter((row): row is LocalSku => Boolean(row)).map(row => [row.id, row])
        );
        const merged = rows.map(row => {
          const local = existingById.get(row.id);
          if (local && stuck.skuIds.has(row.id)) {
            return {
              ...row,
              stock_quantity: Number(local.stock_quantity) || 0,
              stock_invoice_quantity: Number(local.stock_invoice_quantity ?? local.stock_quantity) || 0,
              stock_libre_quantity: Number(local.stock_libre_quantity) || 0
            };
          }
          return row;
        });
        const changed = merged.filter(row => {
          const local = existingById.get(row.id);
          return !local || JSON.stringify(local) !== JSON.stringify(row);
        });
        if (changed.length > 0) await clientDb.skus.bulkPut(changed);

        const nextIds = new Set(rows.map(row => row.id));
        const removed = (await clientDb.skus.toCollection().primaryKeys())
          .map(id => String(id))
          .filter(id => !nextIds.has(id) && !stuck.skuIds.has(id));
        if (removed.length > 0) await clientDb.skus.bulkDelete(removed);

        if (Array.isArray(customers)) {
          const existingCustomerCount = await clientDb.customers.count();
          const existingCustomers = existingCustomerCount > 0
            ? await clientDb.customers.bulkGet(customers.map(customer => customer.id))
            : [];
          const existingCustomersById = new Map(
            existingCustomers.filter((row): row is LocalCustomer => Boolean(row)).map(row => [row.id, row])
          );
          const mergedCustomers = customers.map(customer => {
            const local = existingCustomersById.get(customer.id);
            const keepLocal = local && stuck.customerIds.has(customer.id);
            return {
              ...customer,
              wallet_balance: keepLocal ? Number(local!.wallet_balance) || 0 : Number(customer.wallet_balance) || 0,
              total_debt: keepLocal ? Number(local!.total_debt) || 0 : Number(customer.total_debt) || 0
            };
          });
          const changedCustomers = mergedCustomers.filter(customer => {
            const local = existingCustomersById.get(customer.id);
            return !local || JSON.stringify(local) !== JSON.stringify(customer);
          });
          if (changedCustomers.length > 0) await clientDb.customers.bulkPut(changedCustomers);

          const nextCustomerIds = new Set(customers.map(customer => customer.id));
          const removedCustomers = (await clientDb.customers.toCollection().primaryKeys())
            .map(id => String(id))
            .filter(id => !nextCustomerIds.has(id) && !stuck.customerIds.has(id));
          if (removedCustomers.length > 0) await clientDb.customers.bulkDelete(removedCustomers);
        }

        await bumpSyncMetaNumber('catalog_rev');
        await bumpSyncMetaNumber('stock_rev');
      });
    } finally {
      perf?.mark?.('pos-cache-write-end');
      try {
        perf?.measure?.('pos-cache-write', 'pos-cache-write-start', 'pos-cache-write-end');
      } catch {
        // Measurement marks are diagnostic only.
      }
    }
    broadcastCatalogueApplied();
  }

  /**
   * Fallback after two failed stock reconciliations: apply names, prices,
   * barcodes, UoMs, categories and tax links while preserving every current
   * stock quantity. New SKUs have no local stock to keep and take server stock.
   */
  public async applyCatalogueOnly(models: any[]): Promise<void> {
    const rows = flattenCatalogForOffline(models);
    if (rows.length === 0) return;
    await this.runLocalTransaction(async () => {
      const existing = await clientDb.skus.bulkGet(rows.map(row => row.id));
      const existingById = new Map(
        existing.filter((row): row is LocalSku => Boolean(row)).map(row => [row.id, row])
      );
      const merged = rows.map(row => {
        const local = existingById.get(row.id);
        if (!local) return row;
        return {
          ...row,
          stock_quantity: Number(local.stock_quantity) || 0,
          stock_invoice_quantity: Number(local.stock_invoice_quantity ?? local.stock_quantity) || 0,
          stock_libre_quantity: Number(local.stock_libre_quantity) || 0
        };
      });
      await clientDb.skus.bulkPut(merged);
      await bumpSyncMetaNumber('catalog_rev');
    });
    broadcastCatalogueApplied();
  }

  public async getCachedCatalog(): Promise<LocalSku[]> {
    try {
      return await clientDb.skus.toArray();
    } catch {
      return [];
    }
  }

  public async getCachedCustomers(): Promise<LocalCustomer[]> {
    try {
      return await clientDb.customers.toArray();
    } catch {
      return [];
    }
  }

  /** Freezes the sale tax catalogue for offline snapshotting. */
  public async cacheTaxCatalog(catalog: {
    default_sale_tax_profile_id?: string | null;
    profiles: LocalTaxCatalog['profiles'];
  }): Promise<void> {
    await clientDb.tax_catalog.put({
      key: 'catalog',
      default_sale_tax_profile_id: catalog.default_sale_tax_profile_id ?? null,
      profiles: catalog.profiles || [],
      cached_at: new Date().toISOString()
    });
  }

  public async getCachedTaxCatalog(): Promise<LocalTaxCatalog | null> {
    try {
      return (await clientDb.tax_catalog.get('catalog')) || null;
    } catch {
      return null;
    }
  }

  /**
   * Queues an offline SKU sale. Stock, customer wallet/debt and the outbox row
   * are written in one IndexedDB transaction; if any write fails, all of them
   * roll back.
   */
  public async queueOfflineSale(payload: OfflineSaleInput, requestId?: string): Promise<string> {
    if (!Array.isArray(payload.items) || payload.items.length === 0) {
      throw new Error('Aucune ligne de vente à mettre en file hors-ligne.');
    }
    if (String(payload.document_type || 'TICKET').toUpperCase() === 'FACTURE') {
      const error: any = new Error('Une vente facturée doit être encaissée en ligne.');
      error.code = 'FACTURE_ONLINE_ONLY';
      throw error;
    }
    const originMode: 'LEGACY' | 'ENABLED' = payload.fiscal_origin_mode === 'ENABLED' ? 'ENABLED' : 'LEGACY';

    const idempotencyKey = requestId || (payload as any).client_request_id || crypto.randomUUID();
    const tempClientId = requestId
      ? (requestId.startsWith('temp_') ? requestId : `temp_${requestId}`)
      : `temp_${crypto.randomUUID()}`;
    const acceptedDate = payload.date || new Date().toISOString();
    const walletPaid = roundMoney(Number(payload.wallet_paid) || 0);
    const creditAmount = roundMoney(Number(payload.credit_amount) || 0);
    const cashEntered = roundMoney(Number(payload.cash_paid) || 0);
    const cashTendered = roundMoney(Number(payload.cash_tendered ?? payload.cash_paid) || 0);
    const cardPaid = roundMoney(Number(payload.card_paid) || 0);
    const checkPaid = roundMoney(Number(payload.check_paid) || 0);
    const traitePaid = roundMoney(Number(payload.traite_paid) || 0);
    const transferPaid = roundMoney(Number(payload.transfer_paid) || 0);
    const totalDiscount = roundMoney(Number(payload.total_discount) || 0);

    const liveShop = getShopInfo();
    const shopSnapshot = payload.shop_snapshot || {
      shop_name: liveShop.shop_name,
      shop_subtitle: liveShop.shop_subtitle,
      shop_address: liveShop.shop_address,
      shop_phone: liveShop.shop_phone,
      shop_tax_id: liveShop.tax_id,
      receipt_legal_mentions: liveShop.receipt_legal_mentions,
      invoice_legal_mentions: liveShop.invoice_legal_mentions,
      delivery_note_legal_mentions: liveShop.delivery_note_legal_mentions
    };

    const skuSnapshots = new Map<string, LocalSku>();
    const items = payload.items.map(item => {
      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unit_price);
      const isQuickAdd = Boolean(item.is_quick_add);
      if (!isQuickAdd && !item.sku_id) {
        throw new Error('Ligne hors-ligne invalide : sku_id et quantité positive requis.');
      }
      if (isQuickAdd && !String(item.quick_add_name || item.name || item.description || '').trim()) {
        throw new Error('Ligne hors-ligne invalide : nom de l’article libre requis.');
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new Error('Ligne hors-ligne invalide : quantité positive requise.');
      }
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error('Ligne hors-ligne invalide : prix unitaire invalide.');
      }
      return {
        ...item,
        sku_id: isQuickAdd ? '' : String(item.sku_id),
        quantity,
        unit_price: roundMoney(unitPrice),
        discount_amount: roundMoney(Number(item.discount_amount) || 0)
      };
    });

    const baseQtyOf = (item: OfflineSaleItemInput, sku?: LocalSku | null): number => {
      if (item.is_quick_add) return 0;
      const explicit = Number(item.qty_base);
      if (Number.isFinite(explicit) && explicit > 0) return roundMoney(explicit);
      const uom = (sku?.uoms || []).find(row => row.id === item.uom_id);
      const factor = Number(uom?.factor_to_base)
        || Number(item.pack_multiplier)
        || 1;
      return roundMoney(Number(item.quantity) * factor);
    };

    const lineTotal = items.reduce(
      (sum, item) => roundMoney(sum + item.unit_price * item.quantity - item.discount_amount),
      0
    );
    const totalTTC = payload.total_ttc !== undefined && payload.total_ttc !== null
      ? roundMoney(Number(payload.total_ttc))
      : roundMoney(lineTotal - totalDiscount);
    if (!Number.isFinite(totalTTC) || totalTTC < 0) {
      throw new Error('Total de vente hors-ligne invalide.');
    }
    if (payload.tax_snapshot) {
      if (!Array.isArray(payload.tax_snapshot.lines) || payload.tax_snapshot.lines.length !== items.length) {
        throw new Error('Instantané fiscal hors-ligne invalide : lignes incohérentes.');
      }
      const snapshotTotal = roundMoney(Number(payload.tax_snapshot.total_ttc));
      if (!Number.isFinite(snapshotTotal) || Math.abs(snapshotTotal - totalTTC) > 0.001) {
        throw new Error('Instantané fiscal hors-ligne invalide : total incohérent.');
      }
    }

    const otherPaid = roundMoney(cardPaid + checkPaid + traitePaid + transferPaid + walletPaid + creditAmount);
    const cashPaid = roundMoney(Math.min(cashEntered, Math.max(0, totalTTC - otherPaid)));
    const paidSum = roundMoney(cashPaid + otherPaid);
    if (paidSum + 0.001 < totalTTC) {
      throw new Error('Le règlement est inférieur au total.');
    }
    if (paidSum - totalTTC > 0.001) {
      throw new Error('Le règlement dépasse le total pour un paiement non espèces.');
    }
    if (cashTendered < cashPaid - 0.001) {
      throw new Error('Le montant remis en espèces est inférieur à la part espèces.');
    }
    if (creditAmount > 0 && cashTendered > cashPaid + 0.001) {
      throw new Error('Impossible de rendre de la monnaie sur une vente à crédit.');
    }

    let localCustomer: LocalCustomer | undefined;
    if (payload.customer_id) {
      localCustomer = await clientDb.customers.get(payload.customer_id);
      if (!localCustomer) throw new Error('Client introuvable dans la copie hors-ligne.');
    }
    if (walletPaid > 0) {
      if (!localCustomer) throw new Error('Client introuvable hors-ligne : paiement portefeuille impossible.');
      const balance = Number(localCustomer.wallet_balance) || 0;
      if (walletPaid > balance + 0.001) {
        throw new Error(
          `Solde portefeuille insuffisant hors-ligne (Disponible: ${balance.toFixed(3)} DT, Demandé: ${walletPaid.toFixed(3)} DT)`
        );
      }
    }
    if (creditAmount > 0) {
      if (!localCustomer) {
        throw new Error('Client introuvable hors-ligne : impossible de vérifier le plafond de crédit.');
      }
      const limit = localCustomer.credit_limit;
      if (limit !== null && limit !== undefined) {
        const exposure = roundMoney((Number(localCustomer.total_debt) || 0) + creditAmount);
        if (exposure > Number(limit) + 0.001) {
          throw new Error(
            `Plafond de crédit dépassé hors-ligne (encours ${exposure.toFixed(3)} DT, plafond ${Number(limit).toFixed(3)} DT).`
          );
        }
      }
    }

    for (const item of items) {
      if (item.is_quick_add) continue;
      const sku = skuSnapshots.get(item.sku_id) || await clientDb.skus.get(item.sku_id);
      if (!sku) {
        throw new Error(`SKU introuvable hors-ligne : ${item.sku_id}`);
      }
      if (!sku.active || !sku.is_sellable) {
        throw new Error(`SKU non vendable : ${sku.code || item.sku_id}`);
      }
      const qtyBase = baseQtyOf(item, sku);
      if (sku.track_stock === 1 && sku.stock_policy === 'BLOCK') {
        const current = skuSnapshots.has(item.sku_id) ? skuSnapshots.get(item.sku_id)!.stock_quantity : sku.stock_quantity;
        const after = current - qtyBase;
        if (after < -0.0001) {
          throw new Error(`Stock insuffisant hors-ligne pour ${sku.name} (${current} ${sku.base_uom}).`);
        }
      }
      skuSnapshots.set(item.sku_id, sku);
    }

    const originByItem: Array<LocalOriginAllocation | null> = [];
    const normalizedItems = items.map((item, index) => {
      if (item.is_quick_add) {
        originByItem.push(null);
        const name = String(item.quick_add_name || item.name || item.description || '').trim();
        return {
          ...item,
          sku_id: '',
          qty_base: 0,
          quick_add_name: name,
          name,
          product_name_snapshot: item.product_name_snapshot || name,
          size_label_snapshot: null,
          pack_label_snapshot: null,
          barcode_snapshot: null,
          description: item.description || name
        };
      }
      const sku = skuSnapshots.get(item.sku_id)!;
      const qtyBase = baseQtyOf(item, sku);
      const allocation = allocateLocalStockOrigin(sku, qtyBase, originMode);
      originByItem[index] = allocation;
      return {
        ...item,
        qty_base: qtyBase,
        stock_origin: TICKET_STOCK_PRIORITY,
        stock_invoice_qty_base: allocation.invoice,
        stock_libre_qty_base: allocation.libre,
        pack_multiplier: Number(item.pack_multiplier) || Number(sku.uoms?.find(row => row.id === item.uom_id)?.factor_to_base) || 1,
        product_name_snapshot: item.product_name_snapshot || sku.product_name || sku.name,
        size_label_snapshot: item.size_label_snapshot ?? sku.variant_label ?? null,
        pack_label_snapshot: item.pack_label_snapshot ?? null,
        barcode_snapshot: item.barcode_snapshot ?? sku.barcode ?? null,
        description: item.description || sku.name
      };
    });

    const customerSnapshot = payload.customer_snapshot || (localCustomer ? {
      name: localCustomer.name,
      tax_id: localCustomer.matricule_fiscal ?? null,
      address: localCustomer.address ?? null,
      city: localCustomer.city ?? null,
      postal_code: localCustomer.postal_code ?? null,
      country: localCustomer.country ?? 'TN',
      public_entity: Number(localCustomer.public_entity) || 0,
      phone: localCustomer.phone ?? null
    } : null);

    const originalSkus = new Map<string, { stock_quantity: number; stock_invoice_quantity: number; stock_libre_quantity: number }>();
    const originalCustomer = localCustomer
      ? { wallet_balance: localCustomer.wallet_balance, total_debt: localCustomer.total_debt }
      : null;

    const applyQueueAndOptimisticState = async () => {
      const reserved = new Map<string, { invoice: number; libre: number }>();
      normalizedItems.forEach((item, index) => {
        if (item.is_quick_add) return;
        const sku = skuSnapshots.get(item.sku_id)!;
        if (sku.track_stock !== 1) return;
        const allocation = originByItem[index] || { invoice: Number(item.qty_base) || 0, libre: 0 };
        const current = reserved.get(item.sku_id) || { invoice: 0, libre: 0 };
        current.invoice = roundMoney(current.invoice + allocation.invoice);
        current.libre = roundMoney(current.libre + allocation.libre);
        reserved.set(item.sku_id, current);
      });
      for (const [skuId, allocation] of reserved) {
        const sku = await clientDb.skus.get(skuId);
        if (!sku) continue;
        if (!originalSkus.has(skuId)) {
          originalSkus.set(skuId, {
            stock_quantity: Number(sku.stock_quantity) || 0,
            stock_invoice_quantity: Number(sku.stock_invoice_quantity ?? sku.stock_quantity) || 0,
            stock_libre_quantity: Number(sku.stock_libre_quantity) || 0
          });
        }
        const nextTotal = roundMoney((Number(sku.stock_quantity) || 0) - allocation.invoice - allocation.libre);
        const nextInvoice = roundMoney((Number(sku.stock_invoice_quantity ?? sku.stock_quantity) || 0) - allocation.invoice);
        const nextLibre = roundMoney((Number(sku.stock_libre_quantity) || 0) - allocation.libre);
        if (sku.stock_policy === 'BLOCK' && nextTotal < -0.0001) {
          throw new Error(`Stock insuffisant hors-ligne pour ${sku.name} (${sku.stock_quantity} ${sku.base_uom}).`);
        }
        await clientDb.skus.update(skuId, {
          stock_quantity: nextTotal,
          stock_invoice_quantity: nextInvoice,
          stock_libre_quantity: nextLibre
        });
      }

      if (localCustomer && (walletPaid > 0 || creditAmount > 0)) {
        await clientDb.customers.update(localCustomer.id, {
          wallet_balance: roundMoney((Number(localCustomer.wallet_balance) || 0) - walletPaid),
          total_debt: roundMoney((Number(localCustomer.total_debt) || 0) + creditAmount)
        });
      }

      await clientDb.pending_sync_queue.add({
        temp_client_id: tempClientId,
        action_type: 'SALE',
        payload: {
          ...payload,
          date: acceptedDate,
          items: normalizedItems,
          cash_paid: cashPaid,
          cash_tendered: cashTendered,
          card_paid: cardPaid,
          check_paid: checkPaid,
          traite_paid: traitePaid,
          transfer_paid: transferPaid,
          wallet_paid: walletPaid,
          credit_amount: creditAmount,
          total_discount: totalDiscount,
          subtotal_ht: roundMoney(Number(payload.subtotal_ht) || 0),
          tva_amount: roundMoney(Number(payload.tva_amount) || 0),
          total_ttc: totalTTC,
          change_given: roundMoney(Math.max(0, cashTendered - cashPaid)),
          temp_client_id: tempClientId,
          client_request_id: idempotencyKey,
          shop_snapshot: shopSnapshot,
          customer_snapshot: customerSnapshot
        },
        created_at: acceptedDate
      });
    };

    let completionSeq = 0;
    try {
      await this.runLocalTransaction(async () => {
        await applyQueueAndOptimisticState();
        // The queued sale's local stock/wallet patch is complete.
        completionSeq = await bumpLocalSaleSeq();
      });
    } catch (err) {
      // Test/SSR fallback has no real transaction; restore the optimistic
      // rows so the caller never sees a queued sale plus a half-applied state.
      if (typeof indexedDB === 'undefined') {
        for (const [skuId, snapshot] of originalSkus) {
          try {
            await clientDb.skus.update(skuId, snapshot);
          } catch {
            // Best-effort rollback only; the outbox write already failed.
          }
        }
        if (localCustomer && originalCustomer) {
          try {
            await clientDb.customers.update(localCustomer.id, originalCustomer);
          } catch {
            // Best-effort rollback only.
          }
        }
      }
      throw err;
    }

    this.state = 'OFFLINE_PENDING';
    await this.notify();
    if (completionSeq > 0) broadcastLocalSaleSeq(completionSeq);

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      this.flushSyncQueue().catch(err => console.error('[SyncManager] Background flush error:', err));
    }

    return tempClientId;
  }

  /**
   * Applies a committed online sale to the local mirror exactly once.
   *
   * Idempotent by `client_request_id`: the stock/customer patch, the
   * `applied_sales` marker, the `local_sale_seq` bump and the intent
   * COMPLETED+clear all commit in one IndexedDB transaction. A retry, a second
   * tab or a late recovery response therefore cannot decrement stock twice.
   */
  public async applyCompletedSale(
    sale: any,
    clientRequestId?: string | null
  ): Promise<{ applied: boolean; seq: number }> {
    const requestId = String(clientRequestId || sale?.client_request_id || '').trim();
    const saleId = String(sale?.id || sale?.sale_id || '');
    if (!requestId) return { applied: false, seq: 0 };
    let applied = false;
    let seq = 0;

    await this.runLocalTransaction(async () => {
      if (await clientDb.applied_sales.get(requestId)) return;

      for (const item of Array.isArray(sale?.items) ? sale.items : []) {
        if (!item?.sku_id || Number(item.is_quick_add) === 1) continue;
        const sku = await clientDb.skus.get(String(item.sku_id));
        if (!sku || Number(sku.track_stock) !== 1) continue;
        const invoiceRaw = Number(item.invoice_qty_base);
        const libreRaw = Number(item.libre_qty_base);
        const hasSplit = Number.isFinite(invoiceRaw) || Number.isFinite(libreRaw);
        const qtyBaseRaw = Number(item.qty_base ?? item.base_stock_deducted);
        const fallbackQty = Number(item.quantity) * (Number(item.pack_multiplier) || 1);
        const qtyBase = Number.isFinite(qtyBaseRaw) && qtyBaseRaw > 0
          ? qtyBaseRaw
          : (Number.isFinite(fallbackQty) ? fallbackQty : 0);
        const invoiceQty = hasSplit ? (Number(invoiceRaw) || 0) : qtyBase;
        const libreQty = hasSplit ? (Number(libreRaw) || 0) : 0;
        if (Math.abs(invoiceQty) < 0.0000001 && Math.abs(libreQty) < 0.0000001) continue;
        await clientDb.skus.update(String(item.sku_id), {
          stock_quantity: roundMoney((Number(sku.stock_quantity) || 0) - invoiceQty - libreQty),
          stock_invoice_quantity: roundMoney((Number(sku.stock_invoice_quantity ?? sku.stock_quantity) || 0) - invoiceQty),
          stock_libre_quantity: roundMoney((Number(sku.stock_libre_quantity) || 0) - libreQty)
        });
      }

      const customerId = sale?.customer_id ? String(sale.customer_id) : '';
      const walletPaid = roundMoney(Number(sale?.wallet_paid) || 0);
      const creditAmount = roundMoney(Number(sale?.credit_amount) || 0);
      if (customerId && (walletPaid > 0 || creditAmount > 0)) {
        const customer = await clientDb.customers.get(customerId);
        if (customer) {
          await clientDb.customers.update(customerId, {
            wallet_balance: roundMoney((Number(customer.wallet_balance) || 0) - walletPaid),
            total_debt: roundMoney((Number(customer.total_debt) || 0) + creditAmount)
          });
        }
      }

      await clientDb.applied_sales.put({
        client_request_id: requestId,
        sale_id: saleId || null,
        applied_at: new Date().toISOString()
      });
      seq = await bumpLocalSaleSeq();

      const intent = await clientDb.checkout_intent.get(requestId);
      if (intent) {
        await clientDb.checkout_intent.put({
          ...intent,
          status: 'COMPLETED',
          server_sale_id: saleId || intent.server_sale_id || null,
          updated_at: new Date().toISOString()
        });
        await clientDb.checkout_intent.delete(requestId);
      }
      applied = true;
    });

    if (applied) broadcastLocalSaleSeq(seq);
    return { applied, seq };
  }

  /**
   * Mirrors a sale that was accepted online into the local mirror. Without
   * this, a later offline sale would price/stock from the pre-sale cache.
   */
  public async recordCompletedSale(payload: OfflineSaleInput): Promise<void> {
    await this.runLocalTransaction(async () => {
      const originMode: 'LEGACY' | 'ENABLED' = payload.fiscal_origin_mode === 'ENABLED' ? 'ENABLED' : 'LEGACY';
      const isFacture = String(payload.document_type || 'TICKET').toUpperCase() === 'FACTURE';
      const quantities = new Map<string, { invoice: number; libre: number }>();
      for (const item of payload.items || []) {
        if (!item?.sku_id || item.is_quick_add) continue;
        const qty = Number(item.qty_base);
        const fallback = Number(item.quantity) * (Number(item.pack_multiplier) || 1);
        const qtyBase = Number.isFinite(qty) && qty > 0 ? qty : fallback;
        const sku = await clientDb.skus.get(item.sku_id);
        if (!sku || sku.track_stock !== 1) continue;
        const allocation = isFacture
          ? { invoice: qtyBase, libre: 0 }
          : allocateLocalStockOrigin(sku, qtyBase, originMode);
        const current = quantities.get(item.sku_id) || { invoice: 0, libre: 0 };
        current.invoice = roundMoney(current.invoice + allocation.invoice);
        current.libre = roundMoney(current.libre + allocation.libre);
        quantities.set(item.sku_id, current);
      }
      for (const [skuId, allocation] of quantities) {
        const sku = await clientDb.skus.get(skuId);
        if (!sku || sku.track_stock !== 1) continue;
        await clientDb.skus.update(skuId, {
          stock_quantity: roundMoney((Number(sku.stock_quantity) || 0) - allocation.invoice - allocation.libre),
          stock_invoice_quantity: roundMoney((Number(sku.stock_invoice_quantity ?? sku.stock_quantity) || 0) - allocation.invoice),
          stock_libre_quantity: roundMoney((Number(sku.stock_libre_quantity) || 0) - allocation.libre)
        });
      }
      const walletPaid = roundMoney(Number(payload.wallet_paid) || 0);
      const creditAmount = roundMoney(Number(payload.credit_amount) || 0);
      if (payload.customer_id && (walletPaid > 0 || creditAmount > 0)) {
        const customer = await clientDb.customers.get(payload.customer_id);
        if (customer) {
          await clientDb.customers.update(payload.customer_id, {
            wallet_balance: roundMoney((Number(customer.wallet_balance) || 0) - walletPaid),
            total_debt: roundMoney((Number(customer.total_debt) || 0) + creditAmount)
          });
        }
      }
    });
  }

  /** Restores the optimistic stock/wallet/debt of a sale removed from review. */
  public async restoreQueuedSale(payload: any): Promise<void> {
    if (!payload) return;
    let seq = 0;
    await this.runLocalTransaction(async () => {
      for (const item of payload.items || []) {
        if (!item?.sku_id || item.is_quick_add) continue;
        const sku = await clientDb.skus.get(item.sku_id);
        if (sku) {
          const qty = Number(item.qty_base);
          const fallback = Number(item.quantity) * (Number(item.pack_multiplier) || 1);
          const qtyBase = Number.isFinite(qty) && qty > 0 ? qty : fallback;
          const invoiceQty = Number(item.stock_invoice_qty_base);
          const libreQty = Number(item.stock_libre_qty_base);
          const hasSplit = item.stock_invoice_qty_base !== undefined || item.stock_libre_qty_base !== undefined;
          const invoiceRestore = hasSplit ? (Number(invoiceQty) || 0) : qtyBase;
          const libreRestore = hasSplit ? (Number(libreQty) || 0) : 0;
          await clientDb.skus.update(item.sku_id, {
            stock_quantity: roundMoney((Number(sku.stock_quantity) || 0) + qtyBase),
            stock_invoice_quantity: roundMoney((Number(sku.stock_invoice_quantity ?? sku.stock_quantity) || 0) + invoiceRestore),
            stock_libre_quantity: roundMoney((Number(sku.stock_libre_quantity) || 0) + libreRestore)
          });
        }
      }
      if (payload.customer_id) {
        const customer = await clientDb.customers.get(payload.customer_id);
        if (customer) {
          await clientDb.customers.update(payload.customer_id, {
            wallet_balance: roundMoney((Number(customer.wallet_balance) || 0) + (Number(payload.wallet_paid) || 0)),
            total_debt: roundMoney((Number(customer.total_debt) || 0) - (Number(payload.credit_amount) || 0))
          });
        }
      }
      seq = await bumpLocalSaleSeq();
    });
    if (seq > 0) broadcastLocalSaleSeq(seq);
  }

  /**
   * Queues a non-sale offline operation (cash movement, container action, price/stock edit).
   */
  public async queueOfflineAction(
    actionType: PendingSyncItem['action_type'],
    payload: any,
    requestId?: string
  ): Promise<string> {
    const idempotencyKey = requestId || payload.client_request_id || crypto.randomUUID();
    const tempClientId = requestId
      ? (requestId.startsWith('temp_') ? requestId : `temp_${requestId}`)
      : `temp_${crypto.randomUUID()}`;

    await clientDb.pending_sync_queue.add({
      temp_client_id: tempClientId,
      action_type: actionType,
      payload: {
        ...payload,
        temp_client_id: tempClientId,
        client_request_id: idempotencyKey
      },
      created_at: new Date().toISOString()
    });

    this.state = 'OFFLINE_PENDING';
    await this.notify();

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      this.flushSyncQueue().catch(err => console.error('[SyncManager] Background flush error:', err));
    }

    return tempClientId;
  }

  /**
   * Flushes all queued offline actions to the server.
   */
  public flushSyncQueue(): Promise<{ processed: number }> {
    if (this.isFlushing && this.flushPromise) {
      return this.flushPromise;
    }

    this.isFlushing = true;
    const runFlush = async () => {
      const items = await clientDb.pending_sync_queue.toArray();
      const reviewCount = items.filter(i => Boolean(i.needs_review)).length;
      const itemsToFlush = items.filter(i => !i.needs_review && !i.superseded_by);

      if (itemsToFlush.length === 0) {
        this.state = reviewCount > 0 ? 'OFFLINE_PENDING' : 'ONLINE_SYNCED';
        await this.notify();
        return { processed: 0 };
      }

      this.state = 'SYNCING';
      await this.notify();

      try {
        const res = await fetch('/api/sync/flush', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operations: itemsToFlush })
        });

        if (!res.ok) {
          throw new Error(`Sync flush failed with status ${res.status}`);
        }

        const data = await res.json();

        let generation = 0;
        await this.runLocalTransaction(async () => {
          if (Array.isArray(data.failed) && data.failed.length > 0) {
            for (const f of data.failed) {
              const item = itemsToFlush.find(i => i.temp_client_id === f.temp_client_id);
              if (item && item.queue_id) {
                await clientDb.pending_sync_queue.update(item.queue_id, {
                  error: f.reason || 'FAILED',
                  needs_review: true
                });
              }
            }
          }

          const reconciledClientIds = new Set((data.reconciled || []).map((r: any) => r.temp_client_id));
          const queueIdsToDelete = itemsToFlush
            .filter(i => reconciledClientIds.has(i.temp_client_id) && i.queue_id)
            .map(i => i.queue_id!);

          if (queueIdsToDelete.length > 0) {
            await clientDb.pending_sync_queue.bulkDelete(queueIdsToDelete);
          }

          // Same transaction as the queue deletes: a snapshot fetched before
          // this flush must refetch, never apply stale post-sale stock.
          generation = await bumpFlushGeneration();
        });

        for (const row of data.reconciled || []) {
          if (row.action_type === 'SALE' && row.receipt_number) {
            rememberReceiptNumber(row.receipt_number);
          }
        }
        markLastSyncAt();
        if (generation > 0) broadcastFlushGeneration(generation);

        const remainingCount = await this.getPendingCount();
        this.state = remainingCount > 0 ? 'OFFLINE_PENDING' : 'ONLINE_SYNCED';
        await this.notify();
        return { processed: data.processed_count ?? (data.reconciled ? data.reconciled.length : 0) };
      } catch (err) {
        console.warn('[SyncManager] Flush failed, keeping queue for next retry:', err);
        this.state = 'OFFLINE_PENDING';
        await this.notify();
        throw err;
      }
    };

    // Two tabs share one IndexedDB outbox. A Web Lock serializes the flush (and
    // is reused by the snapshot apply) so the same sale is not posted twice;
    // the server's idempotency keys remain the second line of defence.
    this.flushPromise = withSyncFlushLock(runFlush).finally(() => {
      this.isFlushing = false;
      this.flushPromise = null;
    });

    return this.flushPromise;
  }
}

export const syncManager = new SyncManager();
