import { getDb } from '../db/index.js';
import {
  normalizeStoredPaymentMethods,
  paymentMethodLabel,
  type PaymentMethod
} from '../../shared/paymentMethods.js';

export function getEnabledPaymentMethodsFromDb(db = getDb()): PaymentMethod[] {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'enabled_payment_methods'").get() as
    | { value?: string }
    | undefined;
  return normalizeStoredPaymentMethods(row?.value);
}

/**
 * Returns a user-facing error when the payment breakdown uses a disabled
 * tender. Cash is always accepted. Used by online sales and offline sync.
 */
export function disabledPaymentMethodError(
  db: any,
  amounts: Partial<Record<PaymentMethod, number>>
): string | null {
  const enabled = new Set(getEnabledPaymentMethodsFromDb(db));
  for (const method of Object.keys(amounts) as PaymentMethod[]) {
    const amount = Number(amounts[method]) || 0;
    if (amount > 0 && !enabled.has(method)) {
      return `Moyen de paiement désactivé : ${paymentMethodLabel(method)}. Activez-le dans Paramètres > Moyens de paiement.`;
    }
  }
  return null;
}
