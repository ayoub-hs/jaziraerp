// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { usePersistentCart } from './usePersistentCart.js';
import { cartDraftService, cartDraftStorageKey } from '../services/cartDraftService.js';
import type { CartItem, Customer } from '../types/index.js';

const item = (id = 'cart-1', name = 'Javel 5L'): CartItem => ({
  cart_item_id: id,
  product_id: 'prod-1',
  name,
  unit_price: 5.0,
  quantity: 1,
  pack_multiplier: 1
});

const customer: Customer = {
  id: 'cust-1',
  name: 'Ste Sfax Distribution',
  type: 'WHOLESALE',
  reseller_discount_percent: 0,
  wallet_balance: 0
};

function Harness({
  sessionId,
  view = 'DESKTOP_POS',
  onRestore
}: {
  sessionId: string | null;
  view?: 'DESKTOP_POS' | 'MOBILE_REGISTER';
  onRestore?: (draft: any) => void;
}) {
  const {
    cart,
    setCart,
    customer: selectedCustomer,
    setCustomer,
    saleDiscount,
    setSaleDiscount,
    clearCart
  } = usePersistentCart({ view, sessionId, onRestore });

  return (
    <div>
      <span data-testid="count">{cart.length}</span>
      <span data-testid="name">{cart[0]?.name ?? ''}</span>
      <span data-testid="customer">{selectedCustomer?.name ?? ''}</span>
      <span data-testid="discount">{saleDiscount}</span>
      <button type="button" onClick={() => setCart(prev => [...prev, item(`cart-${prev.length + 2}`, 'Savon')])}>
        add
      </button>
      <button type="button" onClick={() => setCustomer(customer)}>
        select-customer
      </button>
      <button type="button" onClick={() => setSaleDiscount(2.5)}>
        discount
      </button>
      <button type="button" onClick={clearCart}>
        clear
      </button>
    </div>
  );
}

describe('usePersistentCart', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('restores the draft for the current view and session on mount', () => {
    cartDraftService.save({
      view: 'DESKTOP_POS',
      session_id: 's1',
      items: [item()],
      customer,
      sale_discount: 1.25
    });

    const { getByTestId } = render(<Harness sessionId="s1" />);
    expect(getByTestId('count').textContent).toBe('1');
    expect(getByTestId('name').textContent).toBe('Javel 5L');
    expect(getByTestId('customer').textContent).toBe('Ste Sfax Distribution');
    expect(getByTestId('discount').textContent).toBe('1.25');
  });

  it('reports the restored draft once so the UI can sync its discount input', () => {
    cartDraftService.save({
      view: 'DESKTOP_POS',
      session_id: 's1',
      items: [item()],
      customer: null,
      sale_discount: 3
    });
    const onRestore = vi.fn();

    render(<Harness sessionId="s1" onRestore={onRestore} />);
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(onRestore.mock.calls[0][0].sale_discount).toBe(3);
  });

  it('persists edits after the debounce', async () => {
    const { getByText } = render(<Harness sessionId="s1" />);
    fireEvent.click(getByText('add'));
    fireEvent.click(getByText('select-customer'));
    fireEvent.click(getByText('discount'));

    await waitFor(() => {
      const draft = cartDraftService.load('DESKTOP_POS', 's1');
      expect(draft?.items).toHaveLength(1);
      expect(draft?.customer?.id).toBe('cust-1');
      expect(draft?.sale_discount).toBe(2.5);
    });
  });

  it('restores as soon as the register session resolves after a reload', () => {
    cartDraftService.save({
      view: 'DESKTOP_POS',
      session_id: 's1',
      items: [item('resolved', 'Restored after session load')],
      customer: null,
      sale_discount: 0
    });

    const { getByTestId, rerender } = render(<Harness sessionId={null} />);
    expect(getByTestId('count').textContent).toBe('0');

    rerender(<Harness sessionId="s1" />);
    expect(getByTestId('count').textContent).toBe('1');
    expect(getByTestId('name').textContent).toBe('Restored after session load');
  });

  it('keeps items scanned before the session id was known', () => {
    const { getByText, getByTestId, rerender } = render(<Harness sessionId={null} />);
    fireEvent.click(getByText('add'));
    expect(getByTestId('count').textContent).toBe('1');

    rerender(<Harness sessionId="s1" />);
    expect(getByTestId('count').textContent).toBe('1');
  });

  it('never carries a cart into a different register session', () => {
    const { getByText, getByTestId, rerender } = render(<Harness sessionId="s1" />);
    fireEvent.click(getByText('add'));
    expect(getByTestId('count').textContent).toBe('1');

    rerender(<Harness sessionId="s2" />);
    expect(getByTestId('count').textContent).toBe('0');

    // Switching back to the original session finds the parked draft.
    rerender(<Harness sessionId="s1" />);
    expect(getByTestId('count').textContent).toBe('1');
  });

  it('loads the target session draft without overwriting it with the old cart', () => {
    cartDraftService.save({
      view: 'DESKTOP_POS',
      session_id: 's2',
      items: [item('s2-item', 'Mobile counter draft')],
      customer: null,
      sale_discount: 0
    });

    const { getByText, getByTestId, rerender } = render(<Harness sessionId="s1" />);
    fireEvent.click(getByText('add'));
    rerender(<Harness sessionId="s2" />);

    expect(getByTestId('name').textContent).toBe('Mobile counter draft');
    expect(cartDraftService.load('DESKTOP_POS', 's2')!.items[0].name).toBe('Mobile counter draft');
    expect(cartDraftService.load('DESKTOP_POS', 's1')!.items[0].name).toBe('Savon');
  });

  it('clears the stored draft synchronously on clearCart', () => {
    cartDraftService.save({
      view: 'DESKTOP_POS',
      session_id: 's1',
      items: [item()],
      customer,
      sale_discount: 1
    });

    const { getByText, getByTestId } = render(<Harness sessionId="s1" />);
    fireEvent.click(getByText('clear'));

    expect(getByTestId('count').textContent).toBe('0');
    expect(cartDraftService.load('DESKTOP_POS', 's1')).toBeNull();
    expect(localStorage.getItem(cartDraftStorageKey('DESKTOP_POS', 's1'))).toBeNull();
  });

  it('flushes the pending debounce when the POS unmounts (view switch)', () => {
    const { getByText, unmount } = render(<Harness sessionId="s1" />);
    fireEvent.click(getByText('add'));

    // Switch views immediately: React cancels the debounce timer on unmount.
    unmount();

    const draft = cartDraftService.load('DESKTOP_POS', 's1');
    expect(draft).not.toBeNull();
    expect(draft!.items).toHaveLength(1);
    expect(draft!.items[0].name).toBe('Savon');
  });

  it('does not write a draft for an empty cart', async () => {
    const { getByText } = render(<Harness sessionId="s1" />);
    fireEvent.click(getByText('add'));
    await waitFor(() => expect(cartDraftService.load('DESKTOP_POS', 's1')).not.toBeNull());

    fireEvent.click(getByText('clear'));
    await waitFor(() => expect(cartDraftService.load('DESKTOP_POS', 's1')).toBeNull());
  });
});
