import test from 'node:test';
import assert from 'node:assert/strict';
import { insertOrderLines } from '../apps/api/src/services/orderLineUnits.mjs';

function clientFor(unit, capture = []) {
  return { query: async (sql, params) => {
    if (sql.includes('FROM product_units')) return { rows: unit ? [unit] : [] };
    if (sql.includes('INSERT INTO purchase_order_lines')) { capture.push({ kind: 'purchase', params }); return { rows: [{ quantity: params[2], entered_quantity: params[5], conversion_factor: params[6], unit_cost: params[3] }] }; }
    if (sql.includes('INSERT INTO sales_order_lines')) { capture.push({ kind: 'sale', params }); return { rows: [{ quantity: params[2], entered_quantity: params[5], conversion_factor: params[6], unit_price: params[3] }] }; }
    throw new Error('UNEXPECTED_QUERY');
  } };
}
const unit = { id: '11111111-1111-4111-8111-111111111111', conversion_to_base: '12', is_base_unit: false, allow_purchase: true, allow_sale: true };
const productId = '22222222-2222-4222-8222-222222222222';

test('purchase lines convert commercial quantity to stock base and preserve snapshot', async () => {
  const captured = [];
  const [line] = await insertOrderLines(clientFor(unit, captured), { kind: 'purchase', orderId: 'po-1', lines: [{ productId, enteredQuantity: 3, productUnitId: unit.id, unitCost: 25 }] });
  assert.equal(line.quantity, 36);
  assert.equal(line.entered_quantity, 3);
  assert.equal(line.conversion_factor, 12);
  assert.equal(captured[0].params[3], 25);
});

test('sales lines convert quantity using server-loaded factor', async () => {
  const [line] = await insertOrderLines(clientFor(unit), { kind: 'sale', tenantId: '33333333-3333-4333-8333-333333333333', orderId: 'so-1', lines: [{ productId, enteredQuantity: 2, productUnitId: unit.id, unitPrice: 40 }] });
  assert.equal(line.quantity, 24);
  assert.equal(line.unit_price, 40);
});

test('rejects a unit that is not permitted for the transaction kind', async () => {
  await assert.rejects(() => insertOrderLines(clientFor({ ...unit, allow_sale: false }), { kind: 'sale', tenantId: '33333333-3333-4333-8333-333333333333', orderId: 'so-1', lines: [{ productId, enteredQuantity: 1, productUnitId: unit.id, unitPrice: 1 }] }), /UNIT_NOT_ALLOWED_FOR_SALE/);
});

test('rejects client-supplied conversion factors by never accepting them as authoritative', async () => {
  const captured = [];
  await insertOrderLines(clientFor(unit, captured), { kind: 'sale', tenantId: '33333333-3333-4333-8333-333333333333', orderId: 'so-1', lines: [{ productId, enteredQuantity: 1, productUnitId: unit.id, conversionFactor: 999, unitPrice: 1 }] });
  assert.equal(captured[0].params[6], 12);
});
