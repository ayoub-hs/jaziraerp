import { roundMoney } from '../../utils/formatters.js';
import { resolveLinePrice } from './posCart.js';
import {
  baseUom,
  type PosCustomer,
  type PosProductGroup,
  type PosSku,
  type PosUom,
  type SkuCartLine
} from './posTypes.js';

export interface PosDraft {
  version: 2;
  session_id: string | null;
  device_id: string;
  updated_at: string;
  items: SkuCartLine[];
  customer: PosCustomer | null;
  sale_discount: number;
}

export interface HeldCart {
  id: string;
  created_at: string;
  label: string;
  items: SkuCartLine[];
  customer: PosCustomer | null;
  sale_discount: number;
  note?: string;
}

export interface PriceDiscrepancy {
  lineId: string;
  productName: string;
  oldPrice: number;
  newPrice: number;
}

const DRAFT_PREFIX = 'jazira_pos_draft_v2';
const HELD_KEY = 'jazira_pos_held_carts_v2';
const MAX_HELD_CARTS = 10;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function storage(): StorageLike | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return window.localStorage;
}

export function draftStorageKey(deviceId: string, sessionId: string | null): string {
  return `${DRAFT_PREFIX}:${deviceId || 'device'}:${sessionId || 'no-session'}`;
}

function isLine(value: any): value is SkuCartLine {
  return Boolean(
    value
    && typeof value === 'object'
    && typeof value.line_id === 'string'
    && value.sku
    && typeof value.sku.id === 'string'
    && value.uom
    && typeof value.uom.id === 'string'
    && Number.isFinite(Number(value.quantity))
  );
}

export function loadDraft(
  deviceId: string,
  sessionId: string | null,
  store: StorageLike | null = storage()
): PosDraft | null {
  if (!store) return null;
  try {
    const raw = store.getItem(draftStorageKey(deviceId, sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 2 || !Array.isArray(parsed.items)) return null;
    const items = parsed.items.filter(isLine);
    const discount = Number(parsed.sale_discount);
    return {
      version: 2,
      session_id: typeof parsed.session_id === 'string' ? parsed.session_id : sessionId,
      device_id: String(parsed.device_id || deviceId),
      updated_at: String(parsed.updated_at || ''),
      items,
      customer: parsed.customer && typeof parsed.customer === 'object' ? parsed.customer : null,
      sale_discount: Number.isFinite(discount) && discount > 0 ? roundMoney(discount) : 0
    };
  } catch (err) {
    console.warn('[posDraft] Ignoring unreadable draft:', err);
    return null;
  }
}

export function saveDraft(
  input: Omit<PosDraft, 'version' | 'updated_at'>,
  store: StorageLike | null = storage()
): void {
  if (!store) return;
  const key = draftStorageKey(input.device_id, input.session_id);
  try {
    if (!input.items.length) {
      store.removeItem(key);
      return;
    }
    store.setItem(key, JSON.stringify({
      ...input,
      version: 2,
      updated_at: new Date().toISOString()
    }));
  } catch (err) {
    // A full/private-mode localStorage must never block a checkout.
    console.warn('[posDraft] Failed to persist draft:', err);
  }
}

export function clearDraft(
  deviceId: string,
  sessionId: string | null,
  store: StorageLike | null = storage()
): void {
  if (!store) return;
  try {
    store.removeItem(draftStorageKey(deviceId, sessionId));
  } catch {
    // Ignore.
  }
}

export function getHeldCarts(store: StorageLike | null = storage()): HeldCart[] {
  if (!store) return [];
  try {
    const raw = store.getItem(HELD_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((cart: any) => cart && typeof cart.id === 'string' && Array.isArray(cart.items))
      .map((cart: any) => ({
        id: cart.id,
        created_at: String(cart.created_at || ''),
        label: String(cart.label || 'Panier'),
        items: cart.items.filter(isLine),
        customer: cart.customer && typeof cart.customer === 'object' ? cart.customer : null,
        sale_discount: Number(cart.sale_discount) || 0,
        note: cart.note ? String(cart.note) : undefined
      }));
  } catch (err) {
    console.warn('[posDraft] Ignoring unreadable held carts:', err);
    return [];
  }
}

function persistHeld(carts: HeldCart[], store: StorageLike | null): void {
  if (!store) return;
  try {
    store.setItem(HELD_KEY, JSON.stringify(carts));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pos-held-carts-changed'));
    }
  } catch (err) {
    console.warn('[posDraft] Failed to persist held carts:', err);
  }
}

export function holdCart(
  items: SkuCartLine[],
  customer: PosCustomer | null,
  saleDiscount: number,
  options: { label?: string; note?: string; now?: Date } = {},
  store: StorageLike | null = storage()
): HeldCart {
  if (!items.length) throw new Error('Impossible de mettre en attente un panier vide.');
  const carts = getHeldCarts(store);
  if (carts.length >= MAX_HELD_CARTS) {
    throw new Error(`Limite de ${MAX_HELD_CARTS} paniers en attente atteinte.`);
  }
  const now = options.now || new Date();
  const time = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const held: HeldCart = {
    id: `held-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    created_at: now.toISOString(),
    label: options.label?.trim() || (customer ? `${customer.name} (${time})` : `Panier (${time})`),
    items: JSON.parse(JSON.stringify(items)),
    customer: customer ? JSON.parse(JSON.stringify(customer)) : null,
    sale_discount: roundMoney(saleDiscount || 0),
    note: options.note?.trim() || undefined
  };
  persistHeld([held, ...carts], store);
  return held;
}

export function resumeHeldCart(id: string, store: StorageLike | null = storage()): HeldCart | null {
  const carts = getHeldCarts(store);
  const index = carts.findIndex(cart => cart.id === id);
  if (index < 0) return null;
  const [resumed] = carts.splice(index, 1);
  persistHeld(carts, store);
  return resumed;
}

export function deleteHeldCart(id: string, store: StorageLike | null = storage()): boolean {
  const carts = getHeldCarts(store);
  const next = carts.filter(cart => cart.id !== id);
  if (next.length === carts.length) return false;
  persistHeld(next, store);
  return true;
}

export function clearHeldCarts(store: StorageLike | null = storage()): void {
  persistHeld([], store);
}

/** Replaces stale SKU/UoM snapshots with the live catalogue after a reload. */
/**
 * Cache-first can start a cart before the active register session is known.
 * Only that temporary `no-session` key may adopt an in-progress cart; a real
 * session A -> B change (or a cashier switch) must still clear it.
 */
export function isDiscoveredSessionTransition(
  previousKey: string | null,
  nextKey: string
): boolean {
  return String(previousKey || '').endsWith(':no-session')
    && !String(nextKey || '').endsWith(':no-session');
}

export function shouldAdoptDraftForDiscoveredSession(
  previousKey: string | null,
  nextKey: string,
  cartLength: number
): boolean {
  return isDiscoveredSessionTransition(previousKey, nextKey) && cartLength > 0;
}

export function refreshCartAgainstCatalogue(
  cart: SkuCartLine[],
  groups: PosProductGroup[]
): SkuCartLine[] {
  const skuById = new Map<string, PosSku>();
  for (const group of groups) {
    for (const sku of group.skus) skuById.set(sku.id, sku);
  }
  return cart.map(line => {
    if (line.is_quick_add) return line;
    const sku = skuById.get(line.sku.id);
    if (!sku) return line;
    const uom = sku.uoms.find(candidate => candidate.id === line.uom.id)
      || sku.uoms.find(candidate => candidate.uom === line.uom.uom)
      || baseUom(sku);
    return {
      ...line,
      sku,
      uom,
      qty_base: roundMoney(line.quantity * (Number(uom.factor_to_base) || 1)),
      container_type_id: sku.container_type_id || null
    };
  });
}

export function checkHeldCartPrices(
  held: HeldCart,
  groups: PosProductGroup[],
  resellerEnabled = true
): PriceDiscrepancy[] {
  const skuById = new Map<string, PosSku>();
  for (const group of groups) {
    for (const sku of group.skus) skuById.set(sku.id, sku);
  }
  const discrepancies: PriceDiscrepancy[] = [];
  for (const line of held.items) {
    if (line.is_quick_add || line.overridden) continue;
    const sku = skuById.get(line.sku.id);
    if (!sku) continue;
    const uom = sku.uoms.find((candidate: PosUom) => candidate.id === line.uom.id)
      || sku.uoms.find((candidate: PosUom) => candidate.uom === line.uom.uom)
      || baseUom(sku);
    const current = resolveLinePrice(sku, uom, held.customer, resellerEnabled);
    if (Math.abs(roundMoney(current.unitPrice) - roundMoney(line.unit_price)) >= 0.001) {
      discrepancies.push({
        lineId: line.line_id,
        productName: line.sku.name || line.sku.product_name,
        oldPrice: roundMoney(line.unit_price),
        newPrice: roundMoney(current.unitPrice)
      });
    }
  }
  return discrepancies;
}
