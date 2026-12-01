export const SERVICE_KINDS = [
  'COPY_BW',
  'COPY_COLOR',
  'PRINT_BW',
  'PRINT_COLOR',
  'PLASTIF',
  'RELIURE'
] as const;

export type ServiceKind = (typeof SERVICE_KINDS)[number];

export const SERVICE_KIND_LABELS: Readonly<Record<ServiceKind, string>> = {
  COPY_BW: 'Photocopie N&B',
  COPY_COLOR: 'Photocopie couleur',
  PRINT_BW: 'Impression N&B',
  PRINT_COLOR: 'Impression couleur',
  PLASTIF: 'Plastification',
  RELIURE: 'Reliure'
};

/** Flat fallback price keys already used by the legacy service settings. */
export const SERVICE_FALLBACK_KEYS: Readonly<Record<ServiceKind, string>> = {
  COPY_BW: 'service_price_copy_bw',
  COPY_COLOR: 'service_price_copy_color',
  PRINT_BW: 'service_price_print_bw',
  PRINT_COLOR: 'service_price_print_color',
  PLASTIF: 'service_price_plastif',
  RELIURE: 'service_price_reliure'
};

export const DEFAULT_SERVICE_PRICES: Readonly<Record<ServiceKind, number>> = {
  COPY_BW: 0.1,
  COPY_COLOR: 0.5,
  PRINT_BW: 0.15,
  PRINT_COLOR: 0.6,
  PLASTIF: 1,
  RELIURE: 1.5
};

export interface ServiceTier {
  service: ServiceKind;
  min_qty: number;
  /** Inclusive upper bound; null means "and above". */
  max_qty: number | null;
  unit_price: number;
}

export type ServiceTiersParseResult =
  | { ok: true; tiers: ServiceTier[] }
  | { ok: false; error: string };

function isServiceKind(value: unknown): value is ServiceKind {
  return typeof value === 'string' && (SERVICE_KINDS as readonly string[]).includes(value);
}

function finiteNonNegative(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/**
 * Validates and canonicalizes the optional tier list stored as JSON in
 * `service_pricing_tiers`. Invalid input fails closed with a message; callers
 * must not store a partially valid list.
 */
export function parseServiceTiers(input: unknown): ServiceTiersParseResult {
  let raw = input;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') return { ok: true, tiers: [] };
    try {
      raw = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: 'Les paliers de prix doivent être un tableau JSON valide.' };
    }
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Les paliers de prix doivent être un tableau.' };
  }

  const tiers: ServiceTier[] = [];
  for (const [index, item] of raw.entries()) {
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Palier ${index + 1}: objet attendu.` };
    }
    const row: any = item;
    if (!isServiceKind(row.service)) {
      return { ok: false, error: `Palier ${index + 1}: service inconnu.` };
    }
    const min = Number(row.min_qty);
    if (!Number.isInteger(min) || min < 1) {
      return { ok: false, error: `Palier ${index + 1}: la quantité minimale doit être un entier ≥ 1.` };
    }
    const maxRaw = row.max_qty;
    let max: number | null = null;
    if (maxRaw !== null && maxRaw !== undefined && maxRaw !== '') {
      max = Number(maxRaw);
      if (!Number.isInteger(max) || max < min) {
        return { ok: false, error: `Palier ${index + 1}: la quantité maximale doit être un entier ≥ minimum.` };
      }
    }
    const price = finiteNonNegative(row.unit_price);
    if (price === null) {
      return { ok: false, error: `Palier ${index + 1}: prix unitaire invalide.` };
    }
    tiers.push({ service: row.service, min_qty: min, max_qty: max, unit_price: price });
  }

  tiers.sort((a, b) =>
    a.service.localeCompare(b.service) || a.min_qty - b.min_qty
  );

  const lastMax = new Map<ServiceKind, number | null>();
  for (const tier of tiers) {
    if (lastMax.has(tier.service)) {
      const previous = lastMax.get(tier.service);
      if (previous === undefined || previous === null || tier.min_qty <= previous) {
        return {
          ok: false,
          error: `Paliers qui se chevauchent pour ${SERVICE_KIND_LABELS[tier.service]}.`
        };
      }
    }
    lastMax.set(tier.service, tier.max_qty);
  }

  return { ok: true, tiers };
}

export function resolveServiceTierPrice(
  tiers: readonly ServiceTier[],
  service: ServiceKind,
  quantity: number
): number | null {
  const qty = Math.max(1, Math.floor(Number(quantity) || 1));
  const match = tiers
    .filter(tier => tier.service === service)
    .find(tier => qty >= tier.min_qty && (tier.max_qty === null || qty <= tier.max_qty));
  return match ? match.unit_price : null;
}

export function serviceFallbackPrice(
  settings: Readonly<Record<string, unknown>>,
  service: ServiceKind
): number {
  const raw = settings[SERVICE_FALLBACK_KEYS[service]];
  const price = Number(raw);
  return Number.isFinite(price) && price >= 0 ? price : DEFAULT_SERVICE_PRICES[service];
}
