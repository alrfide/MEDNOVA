import test from 'node:test';import assert from 'node:assert/strict';import {validateProduct,productSearch} from '../apps/web/src/domain/products.mjs';
const sample={name:'شاش طبي معقم',sku:'MD-2081',category:'مستلزمات طبية',unit:'علبة',price:3.2,stock:95,barcode:'123456789',genericName:'Gauze',manufacturer:'Demo'};
test('valid product normalized and numeric fields converted',()=>{const r=validateProduct({...sample,price:'3.2',stock:'95'});assert.equal(r.valid,true);assert.equal(r.product.price,3.2);assert.equal(r.product.active,true)});
test('required fields and invalid category rejected',()=>{const r=validateProduct({...sample,name:'',sku:'',category:'unknown',unit:''});assert.equal(r.valid,false);assert.ok(r.errors.length>=4)});
test('duplicate SKU and barcode rejected',()=>{const r=validateProduct(sample,[sample]);assert.ok(r.errors.includes('SKU مستخدم مسبقاً'));assert.ok(r.errors.includes('الباركود مستخدم مسبقاً'))});
test('search matches product name, SKU and category',()=>{assert.equal(productSearch([sample],'2081').length,1);assert.equal(productSearch([sample],'معدات').length,0);assert.equal(productSearch([sample],'شاش').length,1)});
test('negative price and stock rejected',()=>assert.equal(validateProduct({...sample,price:-1,stock:-5}).valid,false));
