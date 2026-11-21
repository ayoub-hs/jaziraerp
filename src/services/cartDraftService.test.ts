// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  cartDraftService,
  cartDraftStorageKey,
  type CartDraftSnapshot
} from './cartDraftService.js';
import type { CartItem, Customer } from '../types/index.js';

const item = (id = 'cart-1', name = 'Javel 5L'): CartItem => ({
  cart_item_id: id,
  product_id: 'prod-1',
  name,
  unit_price: 5.0,
  quantity: 2,
  pack_multiplier: 1
});

const customer: Customer = {
  id: 'cust-1',
  name: 'Ste Sfax Distribution',
  type: 'WHOLESALE',
  reseller_discount_percent: 0,
  wallet_balance: 0
};

function snapshot(overrides: Partial<CartDraftSnapshot> = {}): CartDraftSnapshot {
  return {
    view: 'DESKTOP_POS',
    session_id: 'session-1',
    items: [item()],
    customer,
    sale_discount: 1.5,
    ...overrides
  };
}

describe('cartDraftService', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('round-trips the active cart for one view and session', () => {
    cartDraftService.save(snapshot());

    const draft = cartDraftService.load('DESKTOP_POS', 'session-1');
    expect(draft).not.toBeNull();
    expect(draft!.items).toHaveLength(1);
    expect(draft!.items[0].name).toBe('Javel 5L');
    expect(draft!.customer?.id).toBe('cust-1');
    expect(draft!.sale_discount).toBe(1.5);
    expect(draft!.version).toBe(1);
    expect(draft!.updated_at).toBeTruthy();
  });

  it('keeps drafts isolated by view and by session', () => {
    cartDraftService.save(snapshot({ items: [item('d', 'Desktop')] }));
    cartDraftService.save(snapshot({ view: 'MOBILE_REGISTER', items: [item('m', 'Mobile')] }));
    cartDraftService.save(snapshot({ session_id: 'session-2', items: [item('s2', 'Other session')] }));

    expect(cartDraftService.load('DESKTOP_POS', 'session-1')!.items[0].name).toBe('Desktop');
    expect(cartDraftService.load('MOBILE_REGISTER', 'session-1')!.items[0].name).toBe('Mobile');
    expect(cartDraftService.load('DESKTOP_POS', 'session-2')!.items[0].name).toBe('Other session');
    expect(cartDraftService.load('DESKTOP_POS', 'session-3')).toBeNull();
  });

  it('removes the stored draft when the cart becomes empty', () => {
    cartDraftService.save(snapshot());
    expect(localStorage.getItem(cartDraftStorageKey('DESKTOP_POS', 'session-1'))).toBeTruthy();

    cartDraftService.save(snapshot({ items: [] }));
    expect(cartDraftService.load('DESKTOP_POS', 'session-1')).toBeNull();
    expect(localStorage.getItem(cartDraftStorageKey('DESKTOP_POS', 'session-1'))).toBeNull();
  });

  it('ignores corrupt or foreign drafts instead of crashing the POS', () => {
    localStorage.setItem(cartDraftStorageKey('DESKTOP_POS', 'corrupt'), '{not json');
    expect(cartDraftService.load('DESKTOP_POS', 'corrupt')).toBeNull();

    localStorage.setItem(
      cartDraftStorageKey('DESKTOP_POS', 'wrong-view'),
      JSON.stringify({ version: 1, view: 'MOBILE_REGISTER', items: [] })
    );
    expect(cartDraftService.load('DESKTOP_POS', 'wrong-view')).toBeNull();

    localStorage.setItem(
      cartDraftStorageKey('DESKTOP_POS', 'bad-items'),
      JSON.stringify({ version: 1, view: 'DESKTOP_POS', items: 'nope', sale_discount: -3 })
    );
    expect(cartDraftService.load('DESKTOP_POS', 'bad-items')).toBeNull();
  });

  it('drops malformed item rows but keeps the valid ones', () => {
    localStorage.setItem(
      cartDraftStorageKey('DESKTOP_POS', 'mixed'),
      JSON.stringify({
        version: 1,
        view: 'DESKTOP_POS',
        session_id: 'mixed',
        updated_at: new Date().toISOString(),
        items: [item(), { name: 'no id' }, null, { cart_item_id: 'ok-2', name: 'Savon', unit_price: 2, quantity: 1 }],
        customer: null,
        sale_discount: 0
      })
    );

    const draft = cartDraftService.load('DESKTOP_POS', 'mixed');
    expect(draft!.items.map(i => i.cart_item_id)).toEqual(['cart-1', 'ok-2']);
    expect(draft!.sale_discount).toBe(0);
    expect(draft!.customer).toBeNull();
  });

  it('prunes old drafts per view so closed sessions cannot grow without bound', () => {
    for (let i = 0; i < 8; i++) {
      cartDraftService.save(snapshot({ session_id: `old-${i}` }));
    }
    cartDraftService.save(snapshot({ session_id: 'newest' }));

    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith('jazira_active_cart_v1:DESKTOP_POS:')) keys.push(key);
    }
    expect(keys.length).toBeLessThanOrEqual(5);
    expect(cartDraftService.load('DESKTOP_POS', 'newest')).not.toBeNull();
  });
});
