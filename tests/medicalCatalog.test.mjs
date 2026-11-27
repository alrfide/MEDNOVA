import test from 'node:test';
import assert from 'node:assert/strict';
import { productTypes, productCategories, validateProduct, toBaseQuantity, resolveSellingPrice, productSearch } from '../apps/web/src/domain/products.mjs';

test('catalog supports medicine, consumable and medical device product families', () => {
  assert.deepEqual(productTypes.map(x => x.value), ['medicine', 'consumable', 'device']);
  assert.ok(productCategories.includes('أجهزة تشخيص'));
  assert.ok(productCategories.includes('مستهلكات مختبرية'));
});

test('validates a medical device and normalizes separate wholesale and retail prices', () => {
  const result = validateProduct({ name:'جهاز ضغط', sku:' bp-01 ', category:'أجهزة تشخيص', productType:'device', unit:'جهاز', price:'50', wholesalePrice:'45', retailPrice:'55', stock:'2', trackSerial:true, warrantyMonths:'24' });
  assert.equal(result.valid, true);
  assert.equal(result.product.sku, 'BP-01');
  assert.equal(result.product.wholesalePrice, 45);
  assert.equal(result.product.retailPrice, 55);
  assert.equal(result.product.warrantyMonths, 24);
});

test('rejects invalid warranty and invalid negative prices', () => {
  const result = validateProduct({ name:'قفازات', sku:'GL-1', category:'مستلزمات طبية', productType:'consumable', unit:'علبة', price:'-1', wholesalePrice:'-1', retailPrice:'2', stock:'0' });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(x => x.includes('سعر')));
});

test('converts retail package quantity into the base stock unit', () => {
  assert.equal(toBaseQuantity(3, 10), 30);
  assert.throws(() => toBaseQuantity(0, 10));
});

test('resolves wholesale and retail price tiers', () => {
  const p = { price: 60, wholesalePrice: 50, retailPrice: 60 };
  assert.equal(resolveSellingPrice(p, 'wholesale'), 50);
  assert.equal(resolveSellingPrice(p, 'retail'), 60);
});

test('searches product model, brand, size and color', () => {
  const rows = [{ name:'جهاز', sku:'D1', model:'M-100', brand:'MedCo', color:'أبيض', size:'Large' }];
  assert.equal(productSearch(rows, 'M-100').length, 1);
  assert.equal(productSearch(rows, 'أبيض').length, 1);
});
