import { describe, expect, it } from 'vitest';
import {
  checkHeldCartPrices,
  clearDraft,
  clearHeldCarts,
  deleteHeldCart,
  getHeldCarts,
  holdCart,
  loadDraft,
  refreshCartAgainstCatalogue,
  resumeHeldCart,
  isDiscoveredSessionTransition,
  shouldAdoptDraftForDiscoveredSession,
  saveDraft
} from './posDraft.js';
import { addSkuToCart, createCartLine } from './posCart.js';
import type { PosProductGroup, PosSku } from './posTypes.js';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
    dump: () => map
  };
}

function sku(price = 2.4): PosSku {
  return {
    id: 'sku-1',
    product_model_id: 'prod-1',
    product_name: 'Javel',
    category_name: 'Détergents',
    code: 'SKU-1',
    name: 'Javel 1L',
    base_uom: 'pc',
    retail_price: price,
    wholesale_price: 2,
    stock_quantity: 20,
    min_stock: 1,
    stock_policy: 'ALLOW_NEGATIVE',
    is_sellable: 1,
    track_stock: 1,
    tax_profile_id: null,
    container_type_id: null,
    item_type: 'SIMPLE',
    active: 1,
    uoms: [{
      id: 'uom-base',
      uom: 'pc',
      factor_to_base: 1,
      use_for_sale: 1,
      retail_price_override: null,
      wholesale_price_override: null,
      barcodes: []
    }],
    barcodes: []
  };
}

function group(product: PosSku): PosProductGroup {
  return {
    id: product.product_model_id,
    name: product.product_name,
    category: product.category_name,
    item_type: product.item_type,
    active: 1,
    skus: [product]
  };
}

describe('POS active-cart draft', () => {
  it('saves, reloads and clears a draft per device and session', () => {
    const store = memoryStorage();
    const line = createCartLine(sku(), sku().uoms[0], null);
    saveDraft({
      device_id: 'DEV1',
      session_id: 'sess-1',
      items: [line],
      customer: null,
      sale_discount: 1.5
    }, store);
    const draft = loadDraft('DEV1', 'sess-1', store);
    expect(draft?.items).toHaveLength(1);
    expect(draft?.sale_discount).toBe(1.5);
    expect(loadDraft('DEV1', 'sess-2', store)).toBeNull();
    clearDraft('DEV1', 'sess-1', store);
    expect(loadDraft('DEV1', 'sess-1', store)).toBeNull();
  });

  it('clears the stored draft when the cart becomes empty', () => {
    const store = memoryStorage();
    const line = createCartLine(sku(), sku().uoms[0], null);
    saveDraft({ device_id: 'DEV1', session_id: null, items: [line], customer: null, sale_discount: 0 }, store);
    saveDraft({ device_id: 'DEV1', session_id: null, items: [], customer: null, sale_discount: 0 }, store);
    expect(loadDraft('DEV1', null, store)).toBeNull();
  });

  it('holds, resumes and deletes carts with a persisted customer', () => {
    const store = memoryStorage();
    clearHeldCarts(store);
    const cart = addSkuToCart([], sku(), sku().uoms[0], null);
    const held = holdCart(cart, { ...{ id: 'c', name: 'Client', type: 'RETAIL' as const, wallet_balance: 0 } }, 2, {}, store);
    expect(getHeldCarts(store)).toHaveLength(1);
    expect(getHeldCarts(store)[0].label).toContain('Client');
    const resumed = resumeHeldCart(held.id, store);
    expect(resumed?.items).toHaveLength(1);
    expect(resumed?.sale_discount).toBe(2);
    expect(getHeldCarts(store)).toHaveLength(0);

    const again = holdCart(cart, null, 0, {}, store);
    expect(deleteHeldCart(again.id, store)).toBe(true);
    expect(getHeldCarts(store)).toHaveLength(0);
  });

  it('adopts a cart only from the temporary no-session key into a discovered session', () => {
    expect(isDiscoveredSessionTransition('DEV:no-session', 'DEV:SES-1')).toBe(true);
    expect(isDiscoveredSessionTransition('DEV:SES-1', 'DEV:SES-2')).toBe(false);
    expect(isDiscoveredSessionTransition('DEV:SES-1', 'DEV:no-session')).toBe(false);
    expect(isDiscoveredSessionTransition(null, 'DEV:SES-1')).toBe(false);
    expect(shouldAdoptDraftForDiscoveredSession('DEV:no-session', 'DEV:SES-1', 1)).toBe(true);
    expect(shouldAdoptDraftForDiscoveredSession('DEV:no-session', 'DEV:SES-1', 0)).toBe(false);
    expect(shouldAdoptDraftForDiscoveredSession('DEV:SES-1', 'DEV:SES-2', 1)).toBe(false);
    expect(shouldAdoptDraftForDiscoveredSession('DEV:SES-1', 'DEV:no-session', 1)).toBe(false);
    expect(shouldAdoptDraftForDiscoveredSession(null, 'DEV:SES-1', 1)).toBe(false);
    expect(shouldAdoptDraftForDiscoveredSession('DEV:no-session', 'DEV:no-session', 1)).toBe(false);
  });

  it('refreshes stale lines against the live catalogue and warns on price drift', () => {
    const oldProduct = sku(2.4);
    const cart = addSkuToCart([], oldProduct, oldProduct.uoms[0], null);
    const live = sku(3.1);
    const refreshed = refreshCartAgainstCatalogue(cart, [group(live)]);
    expect(refreshed[0].sku.retail_price).toBe(3.1);

    const held = holdCart(cart, null, 0, {}, memoryStorage());
    const discrepancies = checkHeldCartPrices(held, [group(live)]);
    expect(discrepancies).toHaveLength(1);
    expect(discrepancies[0].oldPrice).toBe(2.4);
    expect(discrepancies[0].newPrice).toBe(3.1);
  });
});
