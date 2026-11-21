// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { getEnabledPaymentMethods } from './paymentMethods.js';
import { setCachedShopInfo } from './shopInfo.js';
import {
  DEFAULT_ENABLED_PAYMENT_METHODS,
  normalizePaymentMethods,
  parsePaymentMethodsInput
} from '../../shared/paymentMethods.js';

describe('payment-method policy', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to the existing all-on set when no setting is stored', () => {
    setCachedShopInfo({ enabled_payment_methods: '' });
    expect(getEnabledPaymentMethods()).toEqual([...DEFAULT_ENABLED_PAYMENT_METHODS]);
  });

  it('always keeps cash, even when a selection tries to omit it', () => {
    expect(normalizePaymentMethods(['CARD'])).toEqual(['CASH', 'CARD']);
    expect(normalizePaymentMethods([])).toEqual(['CASH']);
    expect(getEnabledPaymentMethods()).toContain('CASH');
  });

  it('fails closed to cash on corrupt stored JSON', () => {
    setCachedShopInfo({ enabled_payment_methods: '{bad' });
    expect(getEnabledPaymentMethods()).toEqual(['CASH']);
  });

  it('rejects unknown ids on settings writes', () => {
    const result = parsePaymentMethodsInput(['CASH', 'BITCOIN']);
    expect(result.ok).toBe(false);
  });
});
