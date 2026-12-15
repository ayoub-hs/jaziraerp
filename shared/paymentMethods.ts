/**
 * POS tender policy. Cash is always enabled and cannot be removed from a
 * selection; every other tender can be switched off per install.
 */
export const PAYMENT_METHODS = [
  'CASH',
  'CARD',
  'CHECK',
  'TRAITE',
  'TRANSFER',
  'WALLET',
  'CREDIT'
] as const;

export type PaymentMethod = typeof PAYMENT_METHODS[number];

export const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
  CASH: 'Espèces',
  CARD: 'Carte bancaire',
  CHECK: 'Chèque',
  TRAITE: 'Traite',
  TRANSFER: 'Virement',
  WALLET: 'Portefeuille client',
  CREDIT: 'Crédit client'
};

/** Preserve the pre-toggle behaviour for existing installs. Cash is forced. */
export const DEFAULT_ENABLED_PAYMENT_METHODS: readonly PaymentMethod[] = PAYMENT_METHODS;

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && (PAYMENT_METHODS as readonly string[]).includes(value);
}

function toArray(input: unknown): unknown[] {
  if (Array.isArray(input)) return input;
  if (typeof input !== 'string') return [];
  const trimmed = input.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Canonical stored selection. Cash is always present and first. */
export function normalizePaymentMethods(input: unknown): PaymentMethod[] {
  const selected = new Set(toArray(input).filter(isPaymentMethod));
  selected.add('CASH');
  return PAYMENT_METHODS.filter(method => selected.has(method));
}

/**
 * A missing/empty value means "not configured" and keeps the existing all-on
 * default. Invalid JSON fails closed to cash only.
 */
export function normalizeStoredPaymentMethods(input: unknown): PaymentMethod[] {
  if (input === undefined || input === null) {
    return [...DEFAULT_ENABLED_PAYMENT_METHODS];
  }
  if (typeof input === 'string' && input.trim() === '') {
    return [...DEFAULT_ENABLED_PAYMENT_METHODS];
  }
  return normalizePaymentMethods(input);
}

export type PaymentMethodsParseResult =
  | { ok: true; methods: PaymentMethod[] }
  | { ok: false; error: string };

/** Strict parser for settings writes. Unknown ids are rejected. */
export function parsePaymentMethodsInput(input: unknown): PaymentMethodsParseResult {
  let raw: unknown[];
  if (Array.isArray(input)) {
    raw = input;
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed === '') {
      raw = [];
    } else {
      try {
        const parsed = JSON.parse(trimmed);
        if (!Array.isArray(parsed)) {
          return { ok: false, error: '"enabled_payment_methods" doit être un tableau JSON d’identifiants de modes de paiement' };
        }
        raw = parsed;
      } catch {
        return { ok: false, error: '"enabled_payment_methods" doit être un tableau JSON d’identifiants de modes de paiement' };
      }
    }
  } else {
    return { ok: false, error: '"enabled_payment_methods" doit être un tableau ou une chaîne JSON' };
  }

  const invalid = raw.filter(id => !isPaymentMethod(id));
  if (invalid.length > 0) {
    return {
      ok: false,
      error: `Mode(s) de paiement inconnu(s) : ${invalid.map(String).join(', ')}`
    };
  }

  return { ok: true, methods: normalizePaymentMethods(raw) };
}

export function paymentMethodLabel(method: PaymentMethod): string {
  return PAYMENT_METHOD_LABELS[method];
}

/**
 * Display label for a stored payment-method code, including legacy codes
 * found in older rows (ESPECES, CHEQUE, VIREMENT, COMPTANT). Unknown codes
 * are returned unchanged; a missing value reads as cash.
 */
const LEGACY_PAYMENT_METHOD_LABELS: Readonly<Record<string, string>> = {
  ESPECES: 'Espèces',
  CHEQUE: 'Chèque',
  VIREMENT: 'Virement',
  COMPTANT: 'Espèces',
  INSTRUMENT: 'Chèque / traite'
};

export function paymentMethodDisplayLabel(value: unknown): string {
  const code = String(value ?? '').trim().toUpperCase();
  if (!code) return PAYMENT_METHOD_LABELS.CASH;
  if (isPaymentMethod(code)) return PAYMENT_METHOD_LABELS[code];
  return LEGACY_PAYMENT_METHOD_LABELS[code] ?? String(value);
}
