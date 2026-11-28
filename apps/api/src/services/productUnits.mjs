const positive = (value, code) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(code);
  return number;
};

/** Validate a product's sellable/purchasable units and return a normalized snapshot. */
export function normalizeProductUnits(units = []) {
  if (!Array.isArray(units) || units.length < 1 || units.length > 30) throw new Error('PRODUCT_UNITS_REQUIRED');
  const codes = new Set();
  const base = units.filter((unit) => unit.is_base_unit === true);
  if (base.length !== 1) throw new Error('EXACTLY_ONE_BASE_UNIT_REQUIRED');
  return units.map((unit) => {
    const code = String(unit.unit_code || '').trim().toLowerCase();
    const label = String(unit.unit_label || '').trim();
    if (!code || !label) throw new Error('PRODUCT_UNIT_LABEL_REQUIRED');
    if (codes.has(code)) throw new Error('DUPLICATE_PRODUCT_UNIT');
    codes.add(code);
    const factor = positive(unit.conversion_to_base, 'INVALID_UNIT_CONVERSION');
    if (unit.is_base_unit && factor !== 1) throw new Error('BASE_UNIT_FACTOR_MUST_BE_ONE');
    return { unit_code: code, unit_label: label, conversion_to_base: factor,
      is_base_unit: Boolean(unit.is_base_unit), allow_purchase: unit.allow_purchase !== false,
      allow_sale: unit.allow_sale !== false };
  });
}

/** Converts the selected unit quantity into the canonical stock unit quantity. */
export function convertToStockBase(enteredQuantity, conversionFactor) {
  const quantity = positive(enteredQuantity, 'QUANTITY_INVALID');
  const factor = positive(conversionFactor, 'INVALID_UNIT_CONVERSION');
  const converted = quantity * factor;
  if (!Number.isFinite(converted) || converted > 99999999999) throw new Error('CONVERTED_QUANTITY_OUT_OF_RANGE');
  return Number(converted.toFixed(3));
}
