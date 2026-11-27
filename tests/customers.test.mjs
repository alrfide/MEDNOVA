import test from 'node:test';import assert from 'node:assert/strict';import {validateCustomer,customerBalanceSummary} from '../apps/web/src/domain/customers.mjs';
const base={name:'صيدلية الأمل',type:'صيدلية',contact:'مدير المنشأة',phone:'777123456',email:'buyer@example.com',registration:'CR-100',taxNumber:'TX-100',city:'صنعاء',address:'شارع تجريبي',deliveryAddress:'مخزن الاستلام',notes:''};
test('valid organization profile normalized',()=>{const r=validateCustomer(base);assert.equal(r.valid,true);assert.equal(r.customer.email,'buyer@example.com');assert.equal(r.customer.active,true)});
test('required name, type and phone are enforced',()=>{const r=validateCustomer({...base,name:'',phone:'',type:'invalid'});assert.equal(r.valid,false);assert.equal(r.errors.length,3)});
test('duplicate commercial registration and phone rejected',()=>{const r=validateCustomer(base,[base]);assert.equal(r.valid,false);assert.ok(r.errors.includes('رقم السجل التجاري مستخدم مسبقاً'));assert.ok(r.errors.includes('رقم الهاتف مستخدم مسبقاً'))});
test('optional email format validated',()=>assert.equal(validateCustomer({...base,email:'not-email'}).valid,false));
test('customer active/inactive summary counts',()=>assert.deepEqual(customerBalanceSummary([{active:true},{active:false},{active:true}]),{total:3,active:2,inactive:1}));
