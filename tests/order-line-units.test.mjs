import test from 'node:test';
import assert from 'node:assert/strict';
import { insertOrderLines } from '../apps/api/src/services/orderLineUnits.mjs';

function mockClient(unit) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM product_units')) return { rows: unit ? [unit] : [] };
      return { rows: [{ id: 'line-1', quantity: params[2], product_unit_id: params[4], entered_quantity: params[5], conversion_factor: params[6] }] };
    }
  };
}
const allowedUnit = { id: 'unit-box', conversion_to_base: '12', allow_purchase: true, allow_sale: true };

test('purchase line snapshots selected unit and server-calculated stock quantity', async () => {
  const client = mockClient(allowedUnit);
  const rows = await insertOrderLines(client, { kind: 'purchase', orderId: 'po-1', lines: [{ productId: 'p-1', productUnitId: 'unit-box', enteredQuantity: 2, unitCost: 30 }] });
  assert.equal(rows[0].quantity, 24);
  assert.equal(client.calls[1].params[2], 24);
  assert.equal(client.calls[1].params[6], 12);
  assert.match(client.calls[1].sql, /purchase_order_id/);
});

test('sale line uses base quantity but preserves entered quantity', async () => {
  const client = mockClient(allowedUnit);
  await insertOrderLines(client, { kind: 'sale', tenantId: '33333333-3333-4333-8333-333333333333', orderId: 'so-1', lines: [{ productId: 'p-1', enteredQuantity: 3, unitPrice: 100 }] });
  assert.equal(client.calls[1].params[2], 36);
  assert.equal(client.calls[1].params[5], 3);
  assert.match(client.calls[1].sql, /sales_order_lines/);
});

test('rejects a unit disabled for sale', async () => {
  const client = mockClient({ ...allowedUnit, allow_sale: false });
  await assert.rejects(() => insertOrderLines(client, { kind: 'sale', tenantId: '33333333-3333-4333-8333-333333333333', orderId: 'so-1', lines: [{ productId: 'p-1', quantity: 1, unitPrice: 5 }] }), { message: 'UNIT_NOT_ALLOWED_FOR_SALE' });
});

test('rejects missing unit configuration and invalid price', async () => {
  const client = mockClient(null);
  await assert.rejects(() => insertOrderLines(client, { kind: 'purchase', orderId: 'po-1', lines: [{ productId: 'p-1', quantity: 1, unitCost: 2 }] }), { message: 'PRODUCT_BASE_UNIT_NOT_CONFIGURED' });
  const client2 = mockClient(allowedUnit);
  await assert.rejects(() => insertOrderLines(client2, { kind: 'sale', tenantId: '33333333-3333-4333-8333-333333333333', orderId: 'so-1', lines: [{ productId: 'p-1', quantity: 1, unitPrice: -1 }] }), { message: 'LINE_PRICE_INVALID' });
});
