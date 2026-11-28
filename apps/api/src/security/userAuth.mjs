import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt=promisify(scryptCallback);
export const USER_ROLES=['admin','accountant','warehouse','sales','buyer'];
export function validatePassword(password){
 if(typeof password!=='string'||password.length<12||password.length>128)return {valid:false,reason:'length'};
 if(!/[a-z]/.test(password)||!/[A-Z]/.test(password)||!/[0-9]/.test(password)||!/[!@#$%^&*(),.?":{}|<>_\-\[\]\\/+=~`]/.test(password))return {valid:false,reason:'complexity'};
 return {valid:true};
}
export async function hashPassword(password){const policy=validatePassword(password);if(!policy.valid)throw new Error('PASSWORD_POLICY');const salt=randomBytes(16);const key=await scrypt(password,salt,64);return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;}
export async function verifyPassword(password,stored){try{const [scheme,saltHex,keyHex]=String(stored).split('$');if(scheme!=='scrypt'||!saltHex||!keyHex)return false;const salt=Buffer.from(saltHex,'hex'),expected=Buffer.from(keyHex,'hex');if(expected.length!==64)return false;const actual=await scrypt(password,salt,64);return timingSafeEqual(actual,expected);}catch{return false;}}
export function hashSessionToken(token){return createHash('sha256').update(String(token)).digest('hex');}
export function loginAllowed(user,now=Date.now()){if(!user||user.status!=='active')return false;const lockUntil=user.locked_until?new Date(user.locked_until).getTime():0;return !lockUntil||lockUntil<=now;}
export function safeUser(user){if(!user)return null;const {password_hash,passwordHash,locked_until,failed_login_count,...safe}=user;return safe;}
