import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRateLimiter,normalizeAllowedOrigins,isOriginAllowed,demoAuthEnabled,validateJwtClaims} from '../apps/api/src/security/hardening.mjs';

test('rate limiter allows configured quota and blocks excess until window reset',()=>{
 let time=100;const check=createRateLimiter({windowMs:1000,max:2,now:()=>time});
 assert.equal(check('ip').allowed,true);assert.equal(check('ip').allowed,true);assert.equal(check('ip').allowed,false);time=1100;assert.equal(check('ip').allowed,true);
});
test('rate limiter keeps separate buckets by key',()=>{const check=createRateLimiter({max:1});assert.equal(check('a').allowed,true);assert.equal(check('a').allowed,false);assert.equal(check('b').allowed,true);});
test('origin allowlist normalization and production deny-by-default',()=>{const list=normalizeAllowedOrigins(' https://one.test,https://two.test ,,');assert.deepEqual(list,['https://one.test','https://two.test']);assert.equal(isOriginAllowed('https://one.test',list,true),true);assert.equal(isOriginAllowed('https://bad.test',list,true),false);assert.equal(isOriginAllowed(undefined,list,true),false);});
test('demo authentication is opt-in and never available in production',()=>{assert.equal(demoAuthEnabled({NODE_ENV:'development',ENABLE_DEMO_AUTH:'true'}),true);assert.equal(demoAuthEnabled({NODE_ENV:'development'}),false);assert.equal(demoAuthEnabled({NODE_ENV:'production',ENABLE_DEMO_AUTH:'true'}),false);});
test('JWT claim validator requires subject and an allowlisted role',()=>{const roles=['admin','buyer'];assert.equal(validateJwtClaims({sub:'u1',role:'admin'},roles),true);assert.equal(validateJwtClaims({sub:'',role:'admin'},roles),false);assert.equal(validateJwtClaims({sub:'u1',role:'root'},roles),false);assert.equal(validateJwtClaims(null,roles),false);});
test('API wires production hardening controls',()=>{const src=fs.readFileSync(new URL('../apps/api/src/index.ts',import.meta.url),'utf8');assert.match(src,/Strict-Transport-Security/);assert.match(src,/AUTH_RATE_LIMIT/);assert.match(src,/algorithms:\['HS256'\]/);assert.match(src,/issuer:'mednova-api'/);assert.match(src,/audience:'mednova'/);assert.match(src,/JWT_SECRET must be at least 32 characters/);});
