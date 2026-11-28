import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProductUnits, convertToStockBase } from '../apps/api/src/services/productUnits.mjs';

test('product units require exactly one base unit', () => {
  assert.throws(() => normalizeProductUnits([{unit_code:'box',unit_label:'علبة',conversion_to_base:10}]), /EXACTLY_ONE_BASE_UNIT_REQUIRED/);
});
test('product units reject duplicate codes and invalid base conversion', () => {
  const base={unit_code:'piece',unit_label:'حبة',conversion_to_base:1,is_base_unit:true};
  assert.throws(() => normalizeProductUnits([base,{...base,is_base_unit:false,unit_label:'قطعة'}]), /DUPLICATE_PRODUCT_UNIT/);
  assert.throws(() => normalizeProductUnits([{...base,conversion_to_base:2}]), /BASE_UNIT_FACTOR_MUST_BE_ONE/);
});
test('package conversion uses stock base quantity', () => {
  assert.equal(convertToStockBase(3,100),300);
  assert.equal(convertToStockBase(1.25,4),5);
  assert.throws(() => convertToStockBase(0,10), /QUANTITY_INVALID/);
});
test('unit normalization defaults purchase and sale permissions on', () => {
  const units=normalizeProductUnits([{unit_code:'piece',unit_label:'حبة',conversion_to_base:1,is_base_unit:true}]);
  assert.equal(units[0].allow_purchase,true);
  assert.equal(units[0].allow_sale,true);
});
