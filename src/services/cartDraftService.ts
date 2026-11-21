import type { CartItem, Customer } from '../types/index.js';

export type CartDraftView = 'DESKTOP_POS' | 'MOBILE_REGISTER';

export interface CartDraft {
  version: 1;
  view: CartDraftView;
  session_id: string | null;
  updated_at: string;
  items: CartItem[];
  customer: Customer | null;
  sale_discount: number;
}

export type CartDraftSnapshot = Omit<CartDraft, 'version' | 'updated_at'>;

const STORAGE_PREFIX = 'jazira_active_cart_v1';
const MAX_DRAFTS_PER_VIEW = 5;

export function cartDraftStorageKey(view: CartDraftView, sessionId: string | null): string {
  return `${STORAGE_PREFIX}:${view}:${sessionId || 'no-session'}`;
}

function hasLocalStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage);
}

/**
 * Active-cart drafts, keyed by view and register session.
 *
 * The draft is deliberately separate from `heldCartsService`: a held cart is an
 * explicit operator action ("put this aside"), while a draft is the cart that is
 * currently on the counter and must survive a reload or a view switch.
 *
 * Storage is `localStorage` because the payload is small and hydration must be
 * synchronous: an async restore can race with the first cashier keystroke and
 * overwrite the stored cart with an empty one.
 */
class CartDraftService {
  load(view: CartDraftView, sessionId: string | null): CartDraft | null {
    if (!hasLocalStorage()) return null;
    try {
      const raw = window.localStorage.getItem(cartDraftStorageKey(view, sessionId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1) return null;
      if (parsed.view !== view) return null;
      if (!Array.isArray(parsed.items)) return null;

      const items = parsed.items.filter(
        (item: any) => item && typeof item === 'object' && typeof item.cart_item_id === 'string'
      ) as CartItem[];
      const discount = Number(parsed.sale_discount);
      return {
        version: 1,
        view,
        session_id: typeof parsed.session_id === 'string' ? parsed.session_id : null,
        updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : '',
        items,
        customer: parsed.customer && typeof parsed.customer === 'object' ? parsed.customer : null,
        sale_discount: Number.isFinite(discount) && discount > 0 ? discount : 0
      };
    } catch (err) {
      console.warn('[cartDraft] Ignoring unreadable active-cart draft:', err);
      return null;
    }
  }

  save(snapshot: CartDraftSnapshot): void {
    if (!hasLocalStorage()) return;
    const key = cartDraftStorageKey(snapshot.view, snapshot.session_id);
    try {
      if (snapshot.items.length === 0) {
        window.localStorage.removeItem(key);
        return;
      }
      const draft: CartDraft = {
        ...snapshot,
        version: 1,
        updated_at: new Date().toISOString()
      };
      window.localStorage.setItem(key, JSON.stringify(draft));
      this.prune(snapshot.view, key);
    } catch (err) {
      // Quota or private-mode failures must never break checkout; the cart in
      // memory stays authoritative for the current page.
      console.warn('[cartDraft] Failed to persist active-cart draft:', err);
    }
  }

  clear(view: CartDraftView, sessionId: string | null): void {
    if (!hasLocalStorage()) return;
    try {
      window.localStorage.removeItem(cartDraftStorageKey(view, sessionId));
    } catch (err) {
      console.warn('[cartDraft] Failed to clear active-cart draft:', err);
    }
  }

  /**
   * Keep the newest drafts per view so closed sessions cannot slowly fill the
   * storage quota. Never removes the draft that was just written.
   */
  private prune(view: CartDraftView, keepKey: string): void {
    const prefix = `${STORAGE_PREFIX}:${view}:`;
    const drafts: Array<{ key: string; updated_at: string }> = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(prefix) || key === keepKey) continue;
      try {
        const parsed = JSON.parse(window.localStorage.getItem(key) || '');
        drafts.push({ key, updated_at: String(parsed?.updated_at || '') });
      } catch {
        drafts.push({ key, updated_at: '' });
      }
    }
    if (drafts.length < MAX_DRAFTS_PER_VIEW) return;
    drafts.sort((a, b) => a.updated_at.localeCompare(b.updated_at));
    const removeCount = drafts.length - (MAX_DRAFTS_PER_VIEW - 1);
    for (let i = 0; i < removeCount; i++) {
      window.localStorage.removeItem(drafts[i].key);
    }
  }
}

export const cartDraftService = new CartDraftService();
