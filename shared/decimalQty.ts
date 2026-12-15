/**
 * Fractional entered quantities (T7). Precedence: the selected UoM override
 * wins, then the SKU setting, then a default derived from the unit name —
 * weight/volume/length units allow fractions, pieces and packs do not.
 * A null flag everywhere means "derive from the unit".
 */

export type AllowDecimalQtyFlag = boolean | number | string | null | undefined;

function flagValue(value: AllowDecimalQtyFlag): 0 | 1 | null {
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return null;
}

export function defaultAllowDecimalQty(unit: string | null | undefined): boolean {
  const normalized = String(unit || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace('²', '2')
    .replace('³', '3');
  return [
    'kg', 'g', 'mg', 'l', 'ml', 'cl', 'dl', 'm', 'cm', 'mm', 'm2', 'm3',
    'litre', 'litres', 'liter', 'liters', 'kilogramme', 'kilogrammes',
    'gramme', 'grammes', 'metre', 'metres', 'meter', 'meters'
  ].includes(normalized);
}

export function resolveAllowDecimalQty(input: {
  skuAllowDecimalQty?: AllowDecimalQtyFlag;
  uomAllowDecimalQty?: AllowDecimalQtyFlag;
  uomName?: string | null;
  baseUom?: string | null;
}): boolean {
  const uomFlag = flagValue(input.uomAllowDecimalQty);
  if (uomFlag !== null) return uomFlag === 1;
  const skuFlag = flagValue(input.skuAllowDecimalQty);
  if (skuFlag !== null) return skuFlag === 1;
  return defaultAllowDecimalQty(input.uomName || input.baseUom);
}

export function isIntegerQuantity(quantity: number): boolean {
  return Number.isFinite(quantity) && Math.abs(quantity - Math.round(quantity)) < 1e-9;
}
