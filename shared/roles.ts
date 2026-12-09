/**
 * Session roles and their operational capabilities.
 *
 * `requireAdmin` remains the boundary for master/security/settings. Operational
 * actions move to explicit capabilities so a MANAGER can be added without
 * copying role comparisons across routes or components.
 *
 * This module is pure: the server resolves the session role and enforces it;
 * the client only renders the returned capability hints.
 */
export const SESSION_ROLES = ['ADMIN', 'MANAGER', 'CASHIER'] as const;
export type SessionRole = (typeof SESSION_ROLES)[number];

/** Roles that may issue an approval grant (never a CASHIER or device token). */
export const APPROVER_ROLES = ['ADMIN', 'MANAGER'] as const;
export type ApproverRole = (typeof APPROVER_ROLES)[number];

export function isSessionRole(value: unknown): value is SessionRole {
  return SESSION_ROLES.includes(String(value || '').toUpperCase() as SessionRole);
}

export function isApproverRole(value: unknown): value is ApproverRole {
  return APPROVER_ROLES.includes(String(value || '').toUpperCase() as ApproverRole);
}

export interface RoleCapabilities {
  /** Core POS selling, including cash/credit tenders. */
  pos_sell: boolean;
  /** Change a line price below the catalogue price. */
  price_override: boolean;
  /** Apply a line or global discount. */
  discount: boolean;
  /** Refund a cash sale up to the cash actually tendered. */
  refund_cash: boolean;
  /** Refund beyond the cash tendered, or route to wallet/credit. */
  refund_over_cash: boolean;
  view_all_sales: boolean;
  /** Void a sale/document or an offline review item. */
  void: boolean;
  /** Open the drawer without a sale. */
  no_sale: boolean;
  /** Override a customer credit limit. */
  credit_override: boolean;
  /** Post an inventory adjustment. */
  stock_adjust: boolean;
  /** Close a register session / Z. */
  register_close: boolean;
  view_reports: boolean;
  manage_catalog: boolean;
  manage_purchases: boolean;
  manage_settings: boolean;
  manage_cashiers: boolean;
  restore_backup: boolean;
  /** Issue a scoped, single-use approval grant for operational actions. */
  approve_operations: boolean;
}

const CASHIER_CAPABILITIES: RoleCapabilities = {
  pos_sell: true,
  price_override: false,
  discount: false,
  refund_cash: true,
  refund_over_cash: false,
  view_all_sales: true,
  void: false,
  no_sale: false,
  credit_override: false,
  stock_adjust: false,
  register_close: false,
  view_reports: false,
  manage_catalog: false,
  manage_purchases: false,
  manage_settings: false,
  manage_cashiers: false,
  restore_backup: false,
  approve_operations: false
};

/** Managers run the counter and the reports; they do not own the install. */
const MANAGER_CAPABILITIES: RoleCapabilities = {
  ...CASHIER_CAPABILITIES,
  price_override: true,
  discount: true,
  refund_over_cash: true,
  void: true,
  no_sale: true,
  credit_override: true,
  stock_adjust: true,
  register_close: true,
  view_reports: true,
  approve_operations: true
};

const ADMIN_CAPABILITIES: RoleCapabilities = {
  pos_sell: true,
  price_override: true,
  discount: true,
  refund_cash: true,
  refund_over_cash: true,
  view_all_sales: true,
  void: true,
  no_sale: true,
  credit_override: true,
  stock_adjust: true,
  register_close: true,
  view_reports: true,
  manage_catalog: true,
  manage_purchases: true,
  manage_settings: true,
  manage_cashiers: true,
  restore_backup: true,
  approve_operations: true
};

export function capabilitiesForRole(role: string | null | undefined): RoleCapabilities {
  if (role === 'ADMIN') return { ...ADMIN_CAPABILITIES };
  if (role === 'MANAGER') return { ...MANAGER_CAPABILITIES };
  return { ...CASHIER_CAPABILITIES };
}

export function roleHasCapability(
  role: string | null | undefined,
  capability: keyof RoleCapabilities
): boolean {
  return capabilitiesForRole(role)[capability];
}
