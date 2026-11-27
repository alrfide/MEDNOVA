export const USER_ROLES: string[];
export function validatePassword(password: string): { valid: boolean; [key: string]: any };
export function hashPassword(password: string): Promise<string>;
export function verifyPassword(password: string, stored: string): Promise<boolean>;
export function hashSessionToken(token: string): string;
export function loginAllowed(user: any, now?: number): boolean;
export function safeUser(user: any): any;
