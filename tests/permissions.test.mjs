import test from 'node:test';
import assert from 'node:assert/strict';
import {can, permissionsFor} from '../apps/web/src/security/permissions.mjs';

test('buyer cannot mutate inventory or financial records',()=>{
 assert.equal(can('buyer','submitBuyerOrder'),true);
 assert.equal(can('buyer','issueStock'),false);
 assert.equal(can('buyer','recordCustomerPayment'),false);
 assert.equal(can('buyer','manageProducts'),false);
});

test('warehouse can receive, issue and transfer stock but not manage finance',()=>{
 assert.equal(can('warehouse','receiveStock'),true);
 assert.equal(can('warehouse','issueStock'),true);
 assert.equal(can('warehouse','transferStock'),true);
 assert.equal(can('warehouse','createInvoice'),false);
 assert.equal(can('warehouse','recordSupplierPayment'),false);
});

test('accountant can invoice and collect but cannot issue stock',()=>{
 assert.equal(can('accountant','createInvoice'),true);
 assert.equal(can('accountant','recordCustomerPayment'),true);
 assert.equal(can('accountant','recordSupplierPayment'),true);
 assert.equal(can('accountant','issueStock'),false);
});

test('only admin can manage users and audit log',()=>{
 assert.equal(can('admin','manageUsers'),true);
 assert.equal(can('admin','viewAuditLog'),true);
 for(const role of ['accountant','warehouse','sales','buyer']){
  assert.equal(can(role,'manageUsers'),false);
  assert.equal(can(role,'viewAuditLog'),false);
 }
});

test('unknown role/action denied by default',()=>{
 assert.equal(can('unknown','dashboard'),false);
 assert.equal(can('admin','unknownAction'),false);
 assert.ok(permissionsFor('buyer').includes('viewOwnOrders'));
});
