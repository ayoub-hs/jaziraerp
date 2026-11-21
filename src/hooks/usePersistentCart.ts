import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react';
import type { CartItem, Customer } from '../types/index.js';
import {
  cartDraftService,
  cartDraftStorageKey,
  type CartDraft,
  type CartDraftView
} from '../services/cartDraftService.js';

/** Debounce writes so quantity typing does not hit storage on every keystroke. */
const PERSIST_DEBOUNCE_MS = 250;

export interface UsePersistentCartOptions {
  view: CartDraftView;
  /** Null until the app resolves the register session after a reload. */
  sessionId: string | null;
  /** Called when a stored draft is applied, e.g. to sync the discount input. */
  onRestore?: (draft: CartDraft) => void;
}

export interface PersistentCartState {
  cart: CartItem[];
  setCart: Dispatch<SetStateAction<CartItem[]>>;
  customer: Customer | null;
  setCustomer: Dispatch<SetStateAction<Customer | null>>;
  saleDiscount: number;
  setSaleDiscount: Dispatch<SetStateAction<number>>;
  /**
   * Clears both the in-memory cart and the stored draft synchronously. Use this
   * on a completed sale or when the cart is moved to the held-carts list: a
   * debounced write would leave sold items restorable for a moment.
   */
  clearCart: () => void;
}

/**
 * Cart state that survives a view switch (POS unmount) and a page reload,
 * scoped to the current POS view and register session.
 *
 * A draft is only restored for the same session it was captured under; a cart
 * is never silently carried across two register sessions.
 */
export function usePersistentCart({
  view,
  sessionId,
  onRestore
}: UsePersistentCartOptions): PersistentCartState {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [saleDiscount, setSaleDiscount] = useState(0);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);

  const latestRef = useRef({ cart, customer, saleDiscount });
  latestRef.current = { cart, customer, saleDiscount };

  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;

  // Which (view, session) the in-memory cart currently belongs to. Null means
  // this mount has not decided yet.
  const identityRef = useRef<{ view: CartDraftView; sessionId: string | null } | null>(null);

  // Restore / migrate when the view or the resolved session changes. The effect
  // is synchronous with localStorage, so the first paint already has the cart
  // for a known session (view switches) and a reload restores as soon as the
  // session id arrives.
  useEffect(() => {
    const targetKey = cartDraftStorageKey(view, sessionId);
    const previous = identityRef.current;

    if (previous && previous.view === view && previous.sessionId === sessionId) {
      setHydratedKey(targetKey);
      return;
    }

    if (previous) {
      // Park the current cart under the identity it belongs to before looking
      // at the next one, so an explicit session switch cannot lose it.
      const current = latestRef.current;
      cartDraftService.save({
        view: previous.view,
        session_id: previous.sessionId,
        items: current.cart,
        customer: current.customer,
        sale_discount: current.saleDiscount
      });
    }

    const draft = cartDraftService.load(view, sessionId);
    const firstIdentity = previous === null;
    const resolvedFromUnknownSession =
      previous !== null && previous.sessionId === null && sessionId !== null;

    if (draft) {
      setCart(draft.items);
      setCustomer(draft.customer);
      setSaleDiscount(draft.sale_discount);
      onRestoreRef.current?.(draft);
    } else if (!firstIdentity && !resolvedFromUnknownSession) {
      // A different, already-known session with no draft: start clean rather
      // than selling the previous counter's cart on this one.
      setCart([]);
      setCustomer(null);
      setSaleDiscount(0);
    }
    // On the first identity, or when the session id just resolved, an empty
    // in-memory cart is kept: it may hold items scanned before the fetch
    // finished, and the persistence effect adopts it into the resolved session.

    identityRef.current = { view, sessionId };
    setHydratedKey(targetKey);
  }, [view, sessionId]);

  // Persist the active cart after edits settle.
  useEffect(() => {
    const targetKey = cartDraftStorageKey(view, sessionId);
    if (hydratedKey !== targetKey) return;

    const timer = window.setTimeout(() => {
      cartDraftService.save({
        view,
        session_id: sessionId,
        items: cart,
        customer,
        sale_discount: saleDiscount
      });
    }, PERSIST_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [view, sessionId, hydratedKey, cart, customer, saleDiscount]);

  // Flush the pending debounce when the page is hidden or unloaded (refresh,
  // tab close, PWA background). This keeps the last edit without waiting.
  useEffect(() => {
    const flush = () => {
      if (identityRef.current?.view !== view) return;
      if (identityRef.current?.sessionId !== sessionId) return;
      const current = latestRef.current;
      cartDraftService.save({
        view,
        session_id: sessionId,
        items: current.cart,
        customer: current.customer,
        sale_discount: current.saleDiscount
      });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [view, sessionId]);

  // Flush on unmount as well: a view switch unmounts the POS immediately and
  // React cancels the debounce timer, so waiting for the timeout would lose the
  // last edit (the exact case that used to reset the active cart).
  useEffect(() => {
    return () => {
      const identity = identityRef.current;
      if (!identity) return;
      const current = latestRef.current;
      cartDraftService.save({
        view: identity.view,
        session_id: identity.sessionId,
        items: current.cart,
        customer: current.customer,
        sale_discount: current.saleDiscount
      });
    };
  }, []);

  const clearCart = useCallback(() => {
    cartDraftService.clear(view, sessionId);
    // Keep the ref in step with the synchronous storage clear: if the view is
    // unmounted before React commits the state update, the unmount flush must
    // not resurrect the sold cart.
    latestRef.current = { cart: [], customer: null, saleDiscount: 0 };
    setCart([]);
    setCustomer(null);
    setSaleDiscount(0);
  }, [view, sessionId]);

  return {
    cart,
    setCart,
    customer,
    setCustomer,
    saleDiscount,
    setSaleDiscount,
    clearCart
  };
}
