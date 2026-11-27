export interface Capabilities {
  pos_sell: boolean;
  price_override: boolean;
  refund_cash: boolean;
  refund_over_cash: boolean;
  view_all_sales: boolean;
  manage_catalog: boolean;
  manage_purchases: boolean;
  view_reports: boolean;
  manage_settings: boolean;
  manage_cashiers: boolean;
  restore_backup: boolean;
}

/** Admin fallback used only before `/api/auth/me` answers. */
export function capabilitiesForAdmin(isAdmin: boolean): Capabilities {
  return {
    pos_sell: true,
    price_override: isAdmin,
    refund_cash: true,
    refund_over_cash: isAdmin,
    view_all_sales: true,
    manage_catalog: isAdmin,
    manage_purchases: isAdmin,
    view_reports: isAdmin,
    manage_settings: isAdmin,
    manage_cashiers: isAdmin,
    restore_backup: isAdmin
  };
}

export async function fetchCapabilities(): Promise<Capabilities | null> {
  try {
    const res = await fetch('/api/auth/me');
    if (!res.ok) return null;
    const data = await res.json();
    return data?.capabilities || null;
  } catch {
    return null;
  }
}
