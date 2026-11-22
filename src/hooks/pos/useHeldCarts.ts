import { useCallback, useEffect, useState } from 'react';
import { heldCartsService, type HeldCart } from '../../services/heldCartsService.js';
import type { CartItem, Customer } from '../../types/index.js';

/**
 * Reactive held-cart count plus the two operations the POS views share.
 */
export function useHeldCarts() {
  const [count, setCount] = useState<number>(() => heldCartsService.getHeldCartCount());

  useEffect(() => {
    const onChange = () => setCount(heldCartsService.getHeldCartCount());
    window.addEventListener('held-carts-changed', onChange);
    return () => window.removeEventListener('held-carts-changed', onChange);
  }, []);

  const holdCart = useCallback(
    (
      items: CartItem[],
      customer: Customer | null,
      saleDiscount: number,
      customLabel?: string,
      note?: string
    ): HeldCart => heldCartsService.holdCart(items, customer, saleDiscount, customLabel, note),
    []
  );

  const resumeCart = useCallback((id: string): HeldCart | null => heldCartsService.resumeCart(id), []);

  return { count, holdCart, resumeCart };
}
