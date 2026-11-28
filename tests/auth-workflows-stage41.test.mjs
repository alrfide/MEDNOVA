import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {validatePassword,hashPassword,verifyPassword,hashSessionToken,loginAllowed,safeUser} from '../apps/api/src/security/userAuth.mjs';

test('stage41 password policy accepts strong password and rejects weak inputs',()=>{assert.equal(validatePassword('StrongPass123!').valid,true);assert.equal(validatePassword('short').valid,false);assert.equal(validatePassword('alllowercase123!').valid,false);assert.equal(validatePassword('NoDigitsHere!!').valid,false);});
test('stage41 password hashes are salted and verify safely',async()=>{const a=await hashPassword('StrongPass123!'),b=await hashPassword('StrongPass123!');assert.notEqual(a,b);assert.equal(await verifyPassword('StrongPass123!',a),true);assert.equal(await verifyPassword('WrongPass123!',a),false);});
test('stage41 session token hashes do not reveal raw token and are stable',()=>{const token='random-session-token';assert.notEqual(hashSessionToken(token),token);assert.equal(hashSessionToken(token),hashSessionToken(token));});
test('stage41 login gate rejects inactive or locked users',()=>{assert.equal(loginAllowed({status:'disabled'}),false);assert.equal(loginAllowed({status:'active',locked_until:new Date(Date.now()+10000)}),false);assert.equal(loginAllowed({status:'active',locked_until:new Date(Date.now()-10000)}),true);});
test('stage41 safe user excludes password and lock metadata',()=>{const result=safeUser({id:'1',username:'x',password_hash:'secret',failed_login_count:5,locked_until:'now',role:'admin'});assert.equal(result.password_hash,undefined);assert.equal(result.failed_login_count,undefined);assert.equal(result.locked_until,undefined);assert.equal(result.role,'admin');});
test('stage41 API exposes database login, logout and admin user management routes',()=>{const source=fs.readFileSync(new URL('../apps/api/src/index.ts',import.meta.url),'utf8');for(const route of ["'/auth/login'","'/auth/logout'","'/api/db/users'"])assert.ok(source.includes(route));});
