import test from 'node:test'
import assert from 'node:assert/strict'
import {validateOffer,calculateOffer,offerTypes} from '../apps/web/src/domain/offers.mjs'
const product={sku:'MD-1',price:10}
const base={name:'عرض تجريبي',sku:'MD-1',type:'نسبة خصم',minQty:2,value:10,active:true}
test('offer validates and normalizes fields',()=>{const r=validateOffer({...base,minQty:'2',value:'10'});assert.equal(r.valid,true);assert.equal(r.offer.minQty,2)})
test('reject invalid offer fields',()=>{const r=validateOffer({...base,sku:'',minQty:0,value:120,type:'نسبة خصم'});assert.equal(r.valid,false);assert.ok(r.errors.length>=3)})
test('duplicate offer name and SKU is rejected',()=>{assert.ok(validateOffer(base,[base]).errors.includes('عرض مماثل موجود مسبقًا'))})
test('percent offer applies after minimum quantity',()=>{const offer=validateOffer(base).offer;const r=calculateOffer(product,[offer],{quantity:3,date:'2026-11-22'});assert.equal(r.applied,true);assert.equal(r.total,27);assert.equal(r.savings,3)})
test('offer does not apply below threshold',()=>{const r=calculateOffer(product,[validateOffer(base).offer],{quantity:1,date:'2026-11-22'});assert.equal(r.applied,false);assert.equal(r.total,10)})
test('fixed discount is applied per unit',()=>{const o=validateOffer({...base,type:'خصم ثابت للوحدة',value:2,unitPrice:10}).offer;const r=calculateOffer(product,[o],{quantity:3,date:'2026-11-22'});assert.equal(r.total,24)})
test('buy quantity get quantity calculates free units',()=>{const o=validateOffer({...base,type:'اشترِ كمية واحصل على كمية',minQty:3,value:3,getQty:1}).offer;const r=calculateOffer(product,[o],{quantity:6,date:'2026-11-22'});assert.equal(r.freeQty,2);assert.equal(r.total,40)})
test('customer and tier restrictions respected',()=>{const o=validateOffer({...base,customerId:'C1',tier:'جملة'}).offer;assert.equal(calculateOffer(product,[o],{quantity:2,customerId:'C2',tier:'جملة',date:'2026-11-22'}).applied,false);assert.equal(calculateOffer(product,[o],{quantity:2,customerId:'C1',tier:'عام',date:'2026-11-22'}).applied,false)})
test('start and end dates respected',()=>{const o=validateOffer({...base,startDate:'2026-11-25',endDate:'2026-11-30'}).offer;assert.equal(calculateOffer(product,[o],{quantity:2,date:'2026-11-22'}).applied,false);assert.equal(calculateOffer(product,[o],{quantity:2,date:'2026-11-27'}).applied,true)})
test('no stacking and best savings selected',()=>{const a=validateOffer({...base,id:'a',value:5}).offer,b=validateOffer({...base,id:'b',name:'عرض أفضل',value:20}).offer;const r=calculateOffer(product,[a,b],{quantity:2,date:'2026-11-22'});assert.equal(r.offerId,'b');assert.equal(r.stacking,false);assert.equal(r.total,16)})
test('invalid quantity and price fail safely',()=>{assert.equal(calculateOffer(product,[],{quantity:0}).valid,false);assert.equal(calculateOffer({...product,price:-1},[],{quantity:1}).valid,false)})
test('end date remains eligible throughout that calendar day',()=>{const o=validateOffer({...base,endDate:'2026-11-30'}).offer;assert.equal(calculateOffer(product,[o],{quantity:2,date:'2026-11-30T21:00:00'}).applied,true)})
test('fixed discount requires unit price greater than discount',()=>{const r=validateOffer({...base,type:'خصم ثابت للوحدة',value:3});assert.equal(r.valid,false);assert.ok(r.errors.includes('الخصم الثابت يجب أن يكون أقل من سعر الوحدة'))})
