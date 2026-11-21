import { getShopInfo } from './shopInfo.js';
import {
  normalizeStoredPaymentMethods,
  type PaymentMethod
} from '../../shared/paymentMethods.js';

/** Reads the install's tender policy from the shop-info cache. */
export function getEnabledPaymentMethods(): PaymentMethod[] {
  return normalizeStoredPaymentMethods(getShopInfo().enabled_payment_methods);
}

export function isPaymentMethodEnabled(method: PaymentMethod): boolean {
  return getEnabledPaymentMethods().includes(method);
}
