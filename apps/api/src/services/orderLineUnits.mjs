import { convertToStockBase } from './productUnits.mjs';

const positive = (value, code) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(code);
  return number;
};
const nonNegative = (value, code) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error(code);
  return number;
};

/**
 * Insert order lines using the database's current product-unit definition.
 * The conversion factor and stock-base quantity are always calculated server-side.
 * unitPrice/unitCost are prices per entered commercial unit (not per stock base unit).
 */
export async function insertOrderLines(client, { kind, orderId, lines, tenantId = null }) {
  if (!['purchase', 'sale'].includes(kind)) throw new Error('ORDER_KIND_INVALID');
  if (!orderId) throw new Error('ORDER_ID_REQUIRED');
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 500) throw new Error('ORDER_LINES_INVALID');
  if (kind === 'sale' && !tenantId) throw new Error('ORDER_TENANT_REQUIRED');
  const inserted = [];
  for (const line of lines) {
    if (!line?.productId) throw new Error('PRODUCT_REQUIRED');
    const enteredQuantity = positive(line.enteredQuantity ?? line.quantity, 'QUANTITY_INVALID');
    const price = nonNegative(kind === 'purchase' ? line.unitCost : line.unitPrice, 'LINE_PRICE_INVALID');
    const requestedUnitId = line.productUnitId || null;
    const unitResult = await client.query(
      `SELECT id, conversion_to_base, is_base_unit, allow_purchase, allow_sale
       FROM product_units
       WHERE product_id=$1 AND ($2::uuid IS NULL OR id=$2::uuid)
       ORDER BY is_base_unit DESC LIMIT 1`,
      [line.productId, requestedUnitId]
    );
    const unit = unitResult.rows[0];
    if (!unit) throw new Error(requestedUnitId ? 'PRODUCT_UNIT_NOT_FOUND' : 'PRODUCT_BASE_UNIT_NOT_CONFIGURED');
    if (kind === 'purchase' && !unit.allow_purchase) throw new Error('UNIT_NOT_ALLOWED_FOR_PURCHASE');
    if (kind === 'sale' && !unit.allow_sale) throw new Error('UNIT_NOT_ALLOWED_FOR_SALE');

    const factor = Number(unit.conversion_to_base);
    const stockQuantity = convertToStockBase(enteredQuantity, factor);
    const result = kind === 'purchase'
      ? await client.query(
          `INSERT INTO purchase_order_lines
           (purchase_order_id, product_id, quantity, received_quantity, unit_cost, product_unit_id, entered_quantity, conversion_factor)
           VALUES ($1,$2,$3,0,$4,$5,$6,$7)
           RETURNING id, product_id, quantity, product_unit_id, entered_quantity, conversion_factor, unit_cost`,
          [orderId, line.productId, stockQuantity, price, unit.id, enteredQuantity, factor]
        )
      : await client.query(
          `INSERT INTO sales_order_lines
           (order_id, tenant_id, product_id, quantity, unit_price, product_unit_id, entered_quantity, conversion_factor, discount, price_note)
           VALUES ($1,$10,$2,$3,$4,$5,$6,$7,$8,$9)
           RETURNING id, product_id, quantity, product_unit_id, entered_quantity, conversion_factor, unit_price, discount, price_note`,
          [orderId, line.productId, stockQuantity, price, unit.id, enteredQuantity, factor, Number(line.discount || 0), line.priceNote || null, tenantId]
        );
    inserted.push(result.rows[0]);
  }
  return inserted;
}
